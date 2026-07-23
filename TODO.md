# Integration Scaffold — To-Do

Track progress toward a fully reusable scaffold for public OAuth, GCP-hosted HubSpot integrations.

Each section represents a discrete area of work. Items within a section should generally be done in order — later items depend on earlier ones.

---

## 1. Planning & Specs
- [x] Write top-level project specs (`specs.md`)
- [x] Define polling architecture and GCP infrastructure design
- [x] Define Firestore schema — per-portal-installation isolation model (document subtrees)
- [x] Write Terraform infrastructure specs (`gcp/infra/specs.md`)
- [x] Write shared function source specs (`gcp/src/specs.md`)
- [x] Write poller function specs (`gcp/src/poller/specs.md`)
- [x] Write OAuth function specs (`gcp/src/oauth/specs.md`)
- [x] Write webhook function specs (`gcp/src/webhooks/specs.md`)

---

## 2. HubSpot Project — Configuration
- [x] Configure `app-hsmeta.json` — OAuth, scopes, permittedUrls, redirect URL
- [x] Configure `webhooks/webhooks-hsmeta.json` — subscription stubs
- [x] Configure `workflow-actions/workflow-actions-hsmeta.json` — action stub
- [x] Configure `card-hsmeta.json` — card location and object type
- [ ] Configure `settings-page-hsmeta.json` — verify entrypoint path is correct after file additions

---

## 3. HubSpot Project — Settings Page
- [x] `settings/config.ts` — API base URL and integration name constants
- [x] `settings/types.ts` — discriminated union types for connection and sync config state
- [x] `settings/ConnectionPanel.tsx` — connection status, OAuth connect link, disconnect flow
- [x] `settings/SyncConfigPanel.tsx` — sync direction and object type configuration form
- [x] `settings/SettingsPage.tsx` — main entry point composing the panels
- [ ] Test settings page end-to-end against the OAuth function once backend is running

---

## 4. HubSpot Project — CRM Card
- [ ] `cards/types.ts` — types for card data and state
- [ ] `cards/RecordSyncStatus.tsx` — shows sync status for the current CRM record (synced / not synced / error)
- [ ] `cards/RecordDetail.tsx` — displays key fields from the external system for the linked record
- [ ] `cards/NewCard.tsx` — rewrite stub: compose RecordSyncStatus + RecordDetail, handle loading/error/unconnected states
- [ ] Update `card-hsmeta.json` `objectTypes` to match integration's target objects

---

## 5. GCP — Terraform Infrastructure
- [ ] `gcp/infra/backend.tf` — GCS remote state config (native locking; no lock table)
- [ ] `gcp/infra/variables.tf` — all input variables with descriptions and defaults
- [ ] `gcp/infra/outputs.tf` — function URLs, runtime service account email, secret ids
- [ ] `gcp/infra/terraform.tfvars.example` — template for required variable values
- [ ] `gcp/infra/modules/firestore/` — Native-mode database + composite indexes
- [ ] `gcp/infra/modules/secrets/` — app-level secret placeholder + IAM accessor bindings for per-portal secret ids
- [ ] `gcp/infra/modules/functions/` — poller/oauth/webhooks Cloud Run functions, Cloud Scheduler job, runtime + invoker service accounts
- [ ] `gcp/infra/modules/monitoring/` — custom/log-based metrics, alert policies, dashboard, notification channels
- [ ] `gcp/infra/main.tf` — root module: enable required APIs + wire all child modules together
- [ ] Run `terraform validate` and `terraform plan` against a dev GCP project

---

## 6. GCP — Shared Function Utilities (`gcp/src/shared/`)
- [ ] `shared/logger.js` — structured JSON logger (severity, integrationName, portalId, event, timestamp)
- [ ] `shared/secrets.js` — Secret Manager read/write (app secrets, per-portal HubSpot tokens, per-portal external credentials)
- [ ] `shared/firestore.js` — full Firestore access layer: portal registry, per-portal doc lifecycle, sync state, ID map, field map
- [ ] `shared/hubspot.js` — HubSpot CRM API client with automatic token refresh
- [ ] `shared/external.js` — external API client stub (pagination, rate-limit back-off, normalized change set)

---

## 7. GCP — OAuth Function (`gcp/src/oauth/`)
- [ ] `oauth/package.json`
- [ ] `oauth/install.js` — build HubSpot OAuth authorization redirect URL with signed CSRF state JWT
- [ ] `oauth/callback.js` — token exchange, Secret Manager write, per-portal Firestore doc init, field-map seeding, registry write
- [ ] `oauth/uninstall.js` — verify HubSpot signature, credential deletion, recursive per-portal subtree delete, portal deactivation
- [ ] `oauth/index.js` — HTTP router (GET /oauth/install, GET /oauth/callback, POST /oauth/uninstall)
- [ ] Deploy the OAuth function (unauthenticated invocation) in Terraform (`modules/functions/`)

---

## 8. GCP — Poller Function (`gcp/src/poller/`)
- [ ] `poller/package.json`
- [ ] `poller/mapper.js` — transform logic (`applyTransform(value, transformType) → value`)
- [ ] `poller/index.js` — full poll loop: load portals → per portal/objectType → fetch changes → upsert HubSpot → update sync state → emit metrics
- [ ] End-to-end test: install app on test portal, confirm poller picks it up and syncs on schedule

---

## 9. GCP — Webhooks Function (`gcp/src/webhooks/`)
- [ ] `webhooks/package.json`
- [ ] `webhooks/hubspot.js` — signature verification, batch event processing, idempotent record handler
- [ ] `webhooks/external.js` — external webhook receiver stub (auth method is integration-specific)
- [ ] `webhooks/index.js` — HTTP router (POST /webhooks/hubspot, POST /webhooks/external)
- [ ] Deploy the Webhooks function (unauthenticated invocation) in Terraform and wire the Cloud Scheduler poller job

---

## 10. Developer Tooling
- [ ] `deploy.sh` — build script: npm install + package each function source + upload to GCS source bucket (or `gcloud functions deploy --gen2`) + trigger `terraform apply`
- [ ] Update `.gitignore` — add `terraform.tfvars`, `*.zip`, `node_modules/`, `.terraform/`, `local.json`
- [ ] `gcp/infra/terraform.tfvars.example` — safe-to-commit template showing all required variables
- [ ] `hubspot/local.json.example` — proxy config template for local development against local backend

---

## 11. End-to-End Validation
- [ ] Install scaffold app on a test HubSpot portal via OAuth
- [ ] Confirm per-portal Firestore documents are created at install
- [ ] Confirm poller function runs on schedule and processes the test portal
- [ ] Confirm settings page loads, shows disconnected state, connect link, and connected state after OAuth
- [ ] Confirm CRM card loads on a contact record and displays sync status
- [ ] Uninstall app and confirm the portal's Firestore subtree and secrets are cleaned up
- [ ] Run `hs project validate` on the HubSpot project

---

## 12. Scaffold Documentation
- [ ] Add a `GETTING_STARTED.md` at repo root — step-by-step from cloning the scaffold to first successful sync
- [ ] Document the two values every new integration must change: `config.ts` API URL and `app-hsmeta.json` scopes/URLs
- [ ] Document the `deploy.sh` workflow and required GCP IAM roles
- [ ] Document local development setup (`local.json` proxy + `CLIENT_SECRET` injection)
