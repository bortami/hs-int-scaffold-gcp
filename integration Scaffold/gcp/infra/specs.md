# GCP Infrastructure Specs — Terraform

## Overview

This directory contains Terraform configuration that provisions all Google Cloud resources required for the polling integration. One set of infrastructure serves all HubSpot portal installations for a given integration — multi-tenancy is handled at the application layer, not the infrastructure layer.

---

## Module Structure

```
infra/
├── specs.md              # This file
├── main.tf               # Root module — wires together all child modules
├── variables.tf          # Input variables (integration name, environment, etc.)
├── outputs.tf            # Output values (load balancer IP, function URLs, secret ids, service account email)
├── terraform.tfvars      # Environment-specific variable values (gitignored)
├── backend.tf            # Remote state config (GCS bucket — native locking)
└── modules/
    ├── functions/        # Poller, OAuth, and webhook Cloud Run functions + Cloud Scheduler
    ├── edge/             # External HTTPS load balancer + Cloud Armor (routing, rate limiting, size caps)
    ├── firestore/        # Firestore database + composite indexes
    ├── secrets/          # Secret Manager base secrets + app-level secret
    └── monitoring/       # Log-based metrics, alert policies, dashboard, notification channel
```

---

## Input Variables (`variables.tf`)

| Variable | Type | Description |
|---|---|---|
| `integration_name` | string | Slug used in resource names and secret ids (e.g., `runsignup`) |
| `environment` | string | `dev`, `staging`, or `prod` |
| `project_id` | string | GCP project ID to deploy into |
| `region` | string | GCP region to deploy into (e.g., `us-central1`) |
| `poll_interval_minutes` | number | How often the poller runs; default `3` |
| `function_timeout_seconds` | number | Function timeout; default `300` (5 min) |
| `function_memory` | string | Function memory allocation; default `256Mi` |
| `notification_channel_ids` | list(string) | Monitoring notification channel IDs for alerts |
| `log_retention_days` | number | Log bucket retention; default `30` |
| `api_domain` | string | Public API domain fronted by the load balancer (e.g., `api.yourintegration.example.com`); must match `INTEGRATION_API_BASE_URL` and `permittedUrls.fetch` |
| `rate_limit_per_minute` | number | Cloud Armor per-IP request cap on public paths; default `600` |
| `oauth_rate_limit_per_minute` | number | Tighter per-IP cap for `/oauth/*` paths; default `60` |
| `max_request_bytes` | number | Edge body-size limit; default `1048576` (1 MB) |
| `webhook_dedup_ttl_hours` | number | TTL for webhook dedup markers; default `24` |

---

## Modules

### `modules/functions/`

Provisions:
- **Poller function** — 2nd-gen Cloud Run function (`google_cloudfunctions2_function`) with a placeholder source object in a GCS source bucket. Runtime `nodejs22`.
  - **`max_instance_count = 1`** and **container concurrency `1`** — ensures at most one poll run executes at a time, preventing overlapping executions.
- **OAuth function** — 2nd-gen HTTP function exposing the install/callback/uninstall routes (see `gcp/src/oauth/specs.md`).
- **Webhooks function** — 2nd-gen HTTP function exposing the HubSpot/external webhook routes (see `gcp/src/webhooks/specs.md`). Optional per integration.
- **Runtime service account** — one dedicated service account per integration (`{integration_name}-{environment}-run@{project}.iam.gserviceaccount.com`) attached to all three functions, granted least-privilege roles:
  - `roles/datastore.user` on the project (Firestore read/write)
  - `roles/secretmanager.secretAccessor` on secrets matching `{integration_name}-*` (granted per-secret in `modules/secrets`)
  - `roles/monitoring.metricWriter` (emit custom metrics)
  - `roles/logging.logWriter` (structured logs)
- **Cloud Scheduler job** — `{integration_name}-{environment}-poller` firing on cron `*/{poll_interval_minutes} * * * *`, HTTP target set to the poller function URL, authenticated with an **OIDC token** from an invoker service account. `retry_count = 0` to prevent duplicate poll runs.
- **Invoker IAM** — Cloud Scheduler's invoker service account is granted `roles/run.invoker` on the poller function only; the OAuth and webhook functions allow unauthenticated invocation (`allUsers` `run.invoker`) because they are called by HubSpot and end users. Authenticity is enforced in application code via HubSpot v3 signatures (`shared/auth.js`); the edge module (`modules/edge/`) adds the network-layer controls (rate limiting, size caps) and can restrict function ingress to load-balancer traffic. See `gcp/src/oauth/specs.md` and `gcp/src/webhooks/specs.md` for the per-route authentication contract.

Key naming convention: `{integration_name}-{environment}-{poller|oauth|webhooks}`

### `modules/edge/`

Fronts the public functions with a single stable domain and the network-layer controls that the application-code signature checks cannot provide. The OAuth and webhook functions serve the settings UI (`hubspot.fetch`) and HubSpot callbacks under one host (`INTEGRATION_API_BASE_URL`, e.g. `api.yourintegration.example.com`), which requires path-based routing in front of them.

Provisions:
- **External HTTPS load balancer** — a global external Application Load Balancer with a managed TLS certificate for the integration's API domain. **URL map (path-based routing):**
  - `/oauth/*`, `/connection/*`, `/config` → OAuth function (serverless NEG)
  - `/webhooks/*` → Webhooks function (serverless NEG)
  - The **poller function is not published through the load balancer** — it is invoked only by Cloud Scheduler over OIDC and keeps IAM-restricted invocation.
- **Cloud Armor security policy** attached to the backend services:
  - **Rate-based rules** — per-source-IP throttling on all public paths (default e.g. 600 req/min/IP), returning `429` when exceeded. Prevents the direct-to-URL abuse that HubSpot's own `hubspot.fetch` concurrency cap does not cover (`owasp-audit` API4). Thresholds are variables so auth-sensitive paths (`/oauth/*`) can be tightened.
  - **Request size limit** — reject bodies larger than the HubSpot payload ceiling (1 MB) at the edge before they reach a function.
  - Optional **preconfigured WAF rules** and a deny-by-default posture for unmapped paths.
- **Direct-invocation hardening** — the functions still enforce signatures in code (defense in depth), but where the platform allows, restrict function ingress so traffic must arrive via the load balancer rather than the raw `*.run.app` URL.

Rate-limit thresholds, the API domain, and the body-size cap are exposed as `variables.tf` inputs (see additions below).

### `modules/firestore/`

Firestore is the datastore for all integration state. There are **no per-portal tables** — Firestore is a single database and per-portal isolation is achieved through the document path hierarchy (see `gcp/src/specs.md` and the README data model). There is no account-wide table ceiling to plan around.

Terraform provisions:
- **Firestore database** — one Native-mode database per project (`google_firestore_database`, `location_id = var.region`, `type = "FIRESTORE_NATIVE"`). Point-in-time recovery enabled; delete protection enabled in `prod`.
- **Composite indexes** — `google_firestore_index` for any query the poller/settings UI needs (e.g., a collection-group query over `syncState` documents, or `portals` filtered by `active`).
- **Webhook dedup collection + TTL policy** — a `webhookEvents/{eventKey}` collection used by the webhooks function's idempotency gate (see `gcp/src/webhooks/specs.md`), with a `google_firestore_field` TTL policy on its `expiresAt` field so processed-event markers self-expire (e.g., 24h). This provides the durable, cross-invocation dedup the "return 200 first" pattern requires.

Collection/document layout (created at runtime by application code, not Terraform):
```
portals/{portalId}                                  # registry document (active, syncedObjectTypes, ...)
portals/{portalId}/objectTypes/{objectType}         # per-object-type parent doc
portals/{portalId}/objectTypes/{objectType}/syncState/current
portals/{portalId}/objectTypes/{objectType}/idMap/{externalId}
portals/{portalId}/objectTypes/{objectType}/fieldMap/{externalField}
```

Because all of a portal's data lives under `portals/{portalId}`, an uninstall is a **recursive delete of that document subtree** — a clean-slate teardown with no residual data and no tables to manage. Firestore's runtime IAM (`roles/datastore.user`) already permits create/delete of documents, so no per-portal IAM grants are needed.

### `modules/secrets/`

Provisions:
- **App-level secret** — `{integration_name}-app` — empty placeholder, populated manually after provisioning by adding a secret version. Secret Manager ids must match `[a-zA-Z0-9_-]+`, so secrets use a hyphen id scheme (see README).
- **IAM bindings** — grants the runtime service account `roles/secretmanager.secretAccessor` on secrets matching `{integration_name}-*` (bound per-secret; for per-portal secrets created at runtime the OAuth function adds the same binding at creation time).

Per-portal secrets (`{integration_name}-{portalId}-hubspot` and `{integration_name}-{portalId}-external`) are **not** created by Terraform — they are created at runtime during the OAuth install flow. Terraform only establishes the app-level secret and the IAM permission model.

### `modules/monitoring/`

Provisions:
- **Log bucket / retention** — configurable retention on the `_Default` bucket or a dedicated log bucket for the functions' structured logs.
- **Custom & log-based metrics** — the poller emits custom metrics under `custom.googleapis.com/integrations/{name}/*` (see `gcp/src/specs.md`); log-based metrics can supplement these for error counts.
- **Alert policies** (all pointing to `var.notification_channel_ids`):
  - `PollerErrors` — function error log entries > 0 over 5 minutes
  - `PollerNotRunning` — absence of the `PollDuration` metric for > 10 minutes
  - `RecordsFailed` — `RecordsFailed` metric > 0 over 5 minutes
  - `HubSpotApiErrors` — > 10 errors over 15 minutes
- **Monitoring dashboard** — one tile per key metric, filterable by the `portalId` metric label.

---

## Remote State (`backend.tf`)

- State stored in GCS: `gs://{org}-terraform-state/{integration_name}/{environment}/default.tfstate`
- **State locking is native to the GCS backend** — no separate lock table or resource is required.
- The GCS state bucket is a pre-existing shared resource, not managed here. Enable object versioning on it for state history.

---

## Deployment Instructions

1. Authenticate for the target project: `gcloud auth application-default login` and `gcloud config set project {project_id}`
2. Copy `terraform.tfvars.example` → `terraform.tfvars` and fill in values
3. `terraform init` — initializes the GCS backend and downloads the `google` provider
4. `terraform plan` — review the resource plan
5. `terraform apply` — provision resources
6. Manually populate the app-level secret in Secret Manager:
   `{integration_name}-app` with `hubspotClientId`, `hubspotClientSecret`, and any app-level external API credentials (add a new secret version)
7. Deploy the function source (see `gcp/src/specs.md`)

Required GCP APIs (enable via `google_project_service` in `main.tf`): `run.googleapis.com`, `cloudfunctions.googleapis.com`, `cloudbuild.googleapis.com`, `cloudscheduler.googleapis.com`, `firestore.googleapis.com`, `secretmanager.googleapis.com`, `monitoring.googleapis.com`, `logging.googleapis.com`, `eventarc.googleapis.com`, `compute.googleapis.com` (load balancer + Cloud Armor), `certificatemanager.googleapis.com` (managed TLS for `api_domain`).

After apply, point a DNS record for `api_domain` at the load balancer's IP and confirm the managed certificate has provisioned before configuring `redirectUrls` / `permittedUrls` against it.

---

## Environment Promotion

- `dev` and `staging` share the same GCP project, separated by resource name prefix
- `prod` is a separate GCP project
- Terraform workspaces are NOT used — separate `tfvars` files per environment with the same module code
