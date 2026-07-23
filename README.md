# Integration Scaffold — Project Specs

## Overview

This repository is a reusable scaffold for rapidly bootstrapping HubSpot public app integrations. It provides a pre-configured HubSpot developer project (platform version `2025.2`) with all core component types stubbed out, and a consistent pattern for standing up new integrations against external third-party APIs.

The goal is to eliminate the repetitive setup work each time a new HubSpot integration is built — auth flow, component directory structure, hsmeta configurations, UI extension boilerplate, webhook subscriptions, and workflow action schemas are all ready to clone and configure.

---

## Repository Layout

```
Integrations/
├── hubspot.config.yml              # HubSpot CLI authentication config (shared across all integrations)
├── specs.md                        # This file — top-level project specs
│
├── integration Scaffold/           # Reusable template — copy this to start a new integration
│   ├── specs.md → (this file)
│   │
│   ├── hubspot/                    # HubSpot developer project
│   │   ├── hsproject.json          # Project config (name, srcDir, platformVersion)
│   │   ├── CLAUDE.md               # AI agent guidance for HubSpot development
│   │   ├── AGENTS.md               # Agent rules (mirrors CLAUDE.md)
│   │   ├── HUBSPOT_PROJECTS.md     # HubSpot projects reference
│   │   └── src/app/
│   │       ├── app-hsmeta.json             # App config: OAuth, scopes, permittedUrls
│   │       ├── cards/                      # CRM UI extension cards
│   │       ├── settings/                   # App settings page
│   │       ├── pages/                      # Full-page app UI
│   │       ├── webhooks/                   # HubSpot webhook subscriptions
│   │       ├── workflow-actions/           # Custom workflow actions
│   │       ├── app-objects/                # Custom CRM object definitions
│   │       └── app-object-associations/    # Object association definitions
│   │
│   └── gcp/                        # Google Cloud backend
│       ├── infra/                  # Terraform infrastructure-as-code
│       │   └── specs.md            # Infra specs (resources, modules, variables)
│       └── src/                    # Cloud Run function source code
│           ├── specs.md            # Source overview (shared utilities, build, env vars)
│           ├── shared/             # Shared modules (HubSpot client, Firestore, Secrets, logger)
│           ├── poller/             # Scheduled polling function
│           │   └── specs.md        # Poller specs (flow, error handling, field mapping)
│           ├── oauth/              # OAuth install/callback/uninstall function
│           │   └── specs.md        # OAuth specs (flows, security, routes)
│           └── webhooks/           # HubSpot + external webhook receiver function
│               └── specs.md        # Webhook specs (flows, idempotency, security)
│
└── <IntegrationName>/              # One directory per live integration (e.g., RunSignUp/)
    ├── hubspot/                    # Copied + configured from scaffold/hubspot/
    └── gcp/                        # Copied + configured from scaffold/gcp/
```

---

## Scaffold Components

### App (`app-hsmeta.json`)
- Distribution: `marketplace` (public app, requires OAuth)
- Auth type: `oauth` with configurable redirect URLs and scopes
- `permittedUrls.fetch`: list of external API base URLs the app is allowed to call via `hubspot.fetch`
- Placeholder support contact info to be replaced per integration

### Card (`cards/`)
- CRM record tab extension using `@hubspot/ui-extensions`
- Renders on contact records by default; `objectTypes` is configurable
- Entry point: `NewCard.tsx` — stub component using `hubspot.extend<'crm.record.tab'>`
- Uses `hubspot.fetch` (not `window.fetch`) for all HTTP calls

### Settings Page (`settings/`)
- App settings UI rendered via `hubspot.extend<'settings'>`
- Used for per-installation configuration (API keys, preferences, etc.)
- Stub component in `SettingsPage.tsx`

### Pages (`pages/`)
- Full-page app UI via `hubspot.extend` for home/dashboard views
- Stub in `Home.tsx`

### Webhooks (`webhooks/webhooks-hsmeta.json`)
- Pre-configured with example CRM object subscriptions (contact creation, property changes, deletion, privacy deletion)
- All subscriptions default to `active: false` — enable per integration need
- `targetUrl` must be updated to the integration's backend endpoint

### Workflow Actions (`workflow-actions/workflow-actions-hsmeta.json`)
- Custom action stub with example input fields (string textarea, enumeration select)
- `actionUrl` must be updated to the integration's backend endpoint
- `objectTypes` defaults to `CONTACT`

### App Objects & Associations (`app-objects/`, `app-object-associations/`)
- Stubs for defining custom CRM object schemas and their associations
- Only needed if the integration requires proprietary data objects in HubSpot CRM

---

## Creating a New Integration

### Step 1 — Copy the scaffold

Duplicate `integration Scaffold/` and rename it to the integration name (e.g., `RunSignUp/`). Both `hubspot/` and `gcp/` subdirectories come along — configure each independently.

### Step 2 — Configure the HubSpot project (`hubspot/`)

1. Update `hsproject.json` — set `name` to the integration name
2. In `src/app/app-hsmeta.json`:
   - Update `uid` (e.g., `app-runSignUp`)
   - Set `config.name`
   - Add required OAuth scopes for the HubSpot APIs needed
   - Add the external API's base URL(s) to `config.permittedUrls.fetch`
   - Update support contact info
3. In `webhooks/webhooks-hsmeta.json` — set `targetUrl` to the webhooks Cloud Run function URL; enable relevant subscriptions
4. In `workflow-actions/workflow-actions-hsmeta.json` — set `actionUrl`; define input fields for this integration
5. Remove component directories not needed (e.g., delete `app-objects/` if no custom CRM objects)
6. Implement `cards/NewCard.tsx` and `settings/SettingsPage.tsx`
7. Deploy: `hs project upload && hs project deploy`

### Step 3 — Provision GCP infrastructure (`gcp/infra/`)

1. Copy `terraform.tfvars.example` → `terraform.tfvars`; fill in `integration_name`, `environment`, `project_id`, region, notification channel IDs
2. `terraform init && terraform apply`
3. Manually populate the app-level secret in Secret Manager (`{integration_name}-app`) by adding a secret version

### Step 4 — Deploy Cloud Run functions (`gcp/src/`)

1. Implement `poller/mapper.js` — the integration-specific field mapping from external record → HubSpot properties
2. Implement `oauth/callback.js` additions — any integration-specific steps during install (e.g., external OAuth flow)
3. Implement `webhooks/external.js` if the external system supports outbound webhooks
4. Build and deploy each function (`gcloud functions deploy --gen2 ...`) or upload each source archive to the GCS source bucket
5. `terraform apply` to roll the functions to the new source revision

### Step 5 — Wire up OAuth redirect URL

- Set the OAuth function callback URL in `hubspot/src/app/app-hsmeta.json` → `auth.redirectUrls`
- Set the webhook receiver URL in `webhooks/webhooks-hsmeta.json` → `config.settings.targetUrl`
- Redeploy the HubSpot project

---

## OAuth / Auth Flow

- All integrations use HubSpot OAuth (`auth.type: "oauth"`) since they are public/marketplace apps
- `redirectUrls` must include the integration backend's OAuth callback endpoint
- `requiredScopes` should be the minimum set needed — follow least-privilege
- The backend is responsible for handling the OAuth token exchange and storing tokens per HubSpot portal

---

## Local Development

- Run `hs project dev` to start a local dev server with hot reload for cards and settings
- Use `local.json` to proxy `hubspot.fetch` calls to a local backend:
  ```json
  {
    "proxy": {
      "https://your-api.example.com": "http://localhost:3000"
    }
  }
  ```
- Inject `CLIENT_SECRET` for testing request signing:
  ```
  CLIENT_SECRET="your-secret" hs project dev
  ```

---

## Technical Constraints

- Platform version: `2025.2`
- UI components: only `@hubspot/ui-extensions` exports are valid in cards and settings
- `hubspot.fetch` requires fully-qualified HTTPS URLs — no relative paths, no localhost
- All external URLs called via `hubspot.fetch` must be listed in `app-hsmeta.json` under `permittedUrls.fetch`
- Component UIDs must be unique within the project
- Components must live in their designated directories (no nested subdirectories)
- The `app` component's `distribution: "marketplace"` means `auth.type` must be `oauth`

---

## Conventions

- One integration = one HubSpot project directory at the repo root
- All integration projects share the same `hubspot.config.yml` portal config
- Each integration backend is external to this repo; this repo contains only the HubSpot project (frontend + config)
- Name UIDs with the pattern: `<componentType>-<integrationName>` (e.g., `card-runSignUp`, `webhooks-runSignUp`)
- Keep unused scaffold components deleted — don't leave stubs in production projects

---

## Polling Architecture

The standard integration pattern is a **polling loop**: the backend periodically queries the external system for changes and syncs them into HubSpot. This is preferable to full data replication — only IDs, references, and sync state are stored, not a copy of the source database.

### How It Works

```
Cloud Scheduler (every 3 min)
        │
        ▼
  Cloud Run Poller function
        │
        ├─► For each active portal installation:
        │       │
        │       ├─► Read last cursor/timestamp from Firestore (sync state)
        │       ├─► Fetch changes from External API (since last cursor)
        │       ├─► Map external records → HubSpot properties
        │       ├─► Upsert records via HubSpot CRM API
        │       └─► Write new cursor/timestamp back to Firestore
        │
        └─► Emit metrics & logs to Cloud Monitoring / Cloud Logging
```

### Key Design Decisions

- **Pull, don't copy**: The poller fetches only what changed since the last run using a cursor, timestamp, or changelog endpoint. No full data dumps.
- **Least data principle**: Only the external record's ID, its corresponding HubSpot record ID, and sync metadata are persisted. PII and source record content are never stored.
- **Per-portal isolation**: Each installed HubSpot portal is processed independently. A failure or rate limit on one portal does not block others.
- **Idempotent upserts**: Records are upserted by external ID, so re-running the poller on the same data is safe.
- **Cursor-based pagination**: If the external API supports cursors or `since` parameters, use them. Fallback: store a `lastPolledAt` timestamp and filter on the external side.

---

## GCP Infrastructure

### Architecture Diagram

```
┌──────────────────────────────────────────────────────────────────┐
│                          GCP Project                             │
│                                                                  │
│  ┌─────────────────┐    ┌──────────────────────────────────┐    │
│  │ Cloud Scheduler │    │  Cloud Run function — Poller      │    │
│  │ */3 * * * *     │───►│  Runtime: Node.js 22 (gen2)       │    │
│  │ (OIDC → HTTP)   │    │  Timeout: 5 min                   │    │
│  └─────────────────┘    │  Memory: 256Mi, max instances: 1  │    │
│                         └──────────┬─────────────────────────    │
│                                    │                             │
│              ┌─────────────────────┼──────────────────┐         │
│              │                     │                   │         │
│              ▼                     ▼                   ▼         │
│  ┌─────────────────────┐  ┌──────────────────┐  ┌───────────┐  │
│  │ Firestore (Native)  │  │ Secret Manager   │  │ Cloud     │  │
│  │                     │  │ {name}-app       │  │ Logging + │  │
│  │ portals/{portalId}  │  │                  │  │ Monitoring│  │
│  │   objectTypes/{obj}/│  │ {name}-{portal}- │  │ Metrics   │  │
│  │     syncState       │  │   hubspot        │  │ Alerts    │  │
│  │     idMap           │  │ {name}-{portal}- │  └───────────┘  │
│  │     fieldMap        │  │   external       │                  │
│  └─────────────────────┘  └──────────────────┘                  │
└──────────────────────────────────────────────────────────────────┘
```

---

### Compute — Cloud Run functions (2nd gen)

| Property | Value |
|---|---|
| Runtime | Node.js 22 (2nd-gen Cloud Run function) |
| Trigger | Cloud Scheduler — cron `*/3 * * * *` → HTTP with OIDC auth |
| Timeout | 5 minutes (Cloud Run functions allow up to 60 min; keep headroom) |
| Memory | 256Mi (increase if processing large page sizes) |
| Concurrency | `max_instance_count = 1` + container concurrency `1` per integration (prevent overlapping runs) |
| Service account | Least-privilege: Firestore user, Secret Manager accessor, Monitoring metric writer, Logging writer |

**Poller function responsibilities:**
1. Load the portal registry from Firestore (`portals` where `active = true`)
2. For each portal, read its sync state (last cursor/timestamp)
3. Fetch credentials from Secret Manager for that portal
4. Call the external API for changes since last cursor
5. Upsert records in HubSpot via the CRM API using the portal's stored OAuth token
6. Refresh the HubSpot OAuth token if expired (write new token back to Secret Manager)
7. Write the updated cursor/timestamp to Firestore sync state
8. Emit success/failure metrics to Cloud Monitoring

**Error handling:**
- Catch and log per-portal errors without failing the entire invocation
- On HubSpot 429 (rate limit): back off and skip remaining records for that portal in this run; they will be caught on the next poll
- On external API errors: log and skip; preserve the previous cursor so records aren't lost
- Cloud Scheduler is configured with `retry_count = 0` so a slow or failed run is never retried into an overlapping invocation; the next scheduled tick recovers instead

---

### Storage — Firestore (Native mode)

#### Design: One Document Subtree Per Portal Installation

Each HubSpot portal installation gets its own isolated document subtree rooted at `portals/{portalId}`. One portal's data is namespaced away from every other portal's, and a full uninstall is a clean recursive delete of that subtree with no residual data risk.

Firestore is a single schemaless database, so there is **no per-portal table provisioning** and **no account-wide table ceiling** to plan around. Isolation is enforced by document path, not by physically separate tables. A single Firestore database serves all portals.

#### Document Path Convention

```
Registry (top-level collection, one document per installation):
  portals/{portalId}

Per installation, per object type:
  portals/{portalId}/objectTypes/{objectType}/syncState/current
  portals/{portalId}/objectTypes/{objectType}/idMap/{externalId}
  portals/{portalId}/objectTypes/{objectType}/fieldMap/{externalField}

Example (portal 23786096, syncing contacts):
  portals/23786096
  portals/23786096/objectTypes/contacts/syncState/current
  portals/23786096/objectTypes/contacts/idMap/{externalId}
  portals/23786096/objectTypes/contacts/fieldMap/{externalField}
```

#### Provisioning Responsibility

- **Firestore database** — created by Terraform at infra setup time (one Native-mode database per project). Never deleted by application code.
- **Per-portal documents** — created by the OAuth function at install time and recursively deleted by the OAuth function at uninstall. Terraform is not involved in their lifecycle; the runtime `roles/datastore.user` role already permits document create/delete, so no per-portal IAM grants are needed.

#### Scaling Notes

Firestore scales to millions of documents per collection with no table-count planning required. Keep an eye instead on Firestore's per-document write rate (~1 write/sec sustained per document) — the single `syncState/current` document per object type is written once per poll cycle (every 3 min), well within limits. Use collection-group indexes if you need to query across all portals (e.g., every `syncState` document at once).

---

#### Registry Document: `portals/{portalId}`

Tracks every HubSpot portal that has installed the app. One document per installation.

| Field | Type | Description |
|---|---|---|
| `portalId` | String | HubSpot portal/hub ID (also the document ID) |
| `installedAt` | Timestamp | Time of OAuth install |
| `active` | Boolean | Whether this portal should be polled |
| `externalAccountId` | String | ID of the account in the external system — not credentials |
| `syncedObjectTypes` | Array\<String\> | Object type slugs being synced (e.g., `["contacts"]`) — determines which object-type subtrees exist |

---

#### Sync State Document: `.../objectTypes/{objectType}/syncState/current`

One document per synced object type per portal. Tracks polling progress so the poller can resume from where it left off without re-processing records.

| Field | Type | Description |
|---|---|---|
| `lastCursor` | String | Cursor or ISO timestamp from the last successful poll |
| `lastPolledAt` | Timestamp | Time of last poll attempt |
| `lastSuccessAt` | Timestamp | Time of last fully successful poll |
| `consecutiveErrors` | Number | Count of consecutive failed polls (used for alerting) |

#### ID Map Documents: `.../objectTypes/{objectType}/idMap/{externalId}`

One document per external record per synced object type per portal. Maps external system record IDs to HubSpot object IDs. This is the core of the least-data principle — IDs only, no record content.

| Field | Type | Description |
|---|---|---|
| `externalId` | String | Record ID from the external system (also the document ID) |
| `hubspotObjectId` | String | Corresponding HubSpot CRM object ID |
| `syncedAt` | Timestamp | Time of last sync for this record |

#### Field Map Documents: `.../objectTypes/{objectType}/fieldMap/{externalField}`

One document per mapped field per synced object type per portal. Stores the field mapping configuration for this installation — which external fields map to which HubSpot properties. Allows per-portal customization of the mapping without code changes.

| Field | Type | Description |
|---|---|---|
| `externalField` | String | Field name from the external system (also the document ID) |
| `hubspotProperty` | String | Target HubSpot property internal name |
| `transformType` | String | Optional transform to apply (`none`, `uppercase`, `dateToTimestamp`, etc.) |
| `enabled` | Boolean | Whether this mapping is active |
| `updatedAt` | Timestamp | Time of last configuration change |

Default documents are written at install time from the integration's default mapping config. A portal admin can update them via the settings UI without redeploying code.

**What is NOT stored in Firestore:**
- Source record field values or content from the external system
- Copies of HubSpot record properties
- PII (names, emails, phone numbers) — always fetched live from the authoritative system at query time

---

### Key Storage — Secret Manager

All credentials are stored in Secret Manager using a consistent id scheme. No credentials ever touch Firestore or Cloud Logging. Secret Manager ids must match `[a-zA-Z0-9_-]+`, so secrets use a hyphen id scheme; the secret **payload** is a JSON string.

#### Secret ID Convention

```
{integrationName}-{portalId}-hubspot
{integrationName}-{portalId}-external
{integrationName}-app
```

#### Secret: HubSpot OAuth Tokens (per portal)

ID: `{integrationName}-{portalId}-hubspot`

```json
{
  "accessToken": "...",
  "refreshToken": "...",
  "expiresAt": "2026-03-16T21:00:00.000Z"
}
```

- Updated by the poller whenever a token refresh occurs — Secret Manager is versioned, so each refresh adds a new secret version and reads use `latest`
- Access is scoped to the runtime service account (`roles/secretmanager.secretAccessor`); no other service or human should have read access in production

#### Secret: External API Credentials (per portal)

ID: `{integrationName}-{portalId}-external`

```json
{
  "apiKey": "...",
  "accountId": "..."
}
```

- Populated during the OAuth/onboarding flow when the user connects their external account
- If the external system uses OAuth, stores access + refresh tokens in the same shape as HubSpot tokens above

#### Secret: App-Level Secrets

ID: `{integrationName}-app`

```json
{
  "hubspotClientId": "...",
  "hubspotClientSecret": "...",
  "externalApiKey": "..."
}
```

- Shared across all portals — contains the app's own credentials, not per-installation credentials
- Rotated manually or via a scheduled rotation function (Secret Manager rotation is triggered through Pub/Sub, not built in)

---

### Observability — Cloud Logging & Cloud Monitoring

#### Logs

Cloud Run functions write to Cloud Logging automatically under the `cloud_run_revision` resource, filterable by function name (`{integrationName}-{environment}-poller`). JSON lines emitted by the logger are parsed into structured `jsonPayload` fields.

**Structured log format (per poll run):**
```json
{
  "severity": "INFO",
  "portalId": "12345678",
  "event": "sync_complete",
  "recordsProcessed": 42,
  "recordsFailed": 0,
  "durationMs": 8200,
  "newCursor": "2026-03-16T21:03:00.000Z"
}
```

#### Custom Metrics (written via the Monitoring API `createTimeSeries`)

Metric prefix: `custom.googleapis.com/integrations/{integrationName}`

| Metric | Unit | Description |
|---|---|---|
| `RecordsSynced` | Count | Records successfully upserted to HubSpot per run |
| `RecordsFailed` | Count | Records that failed to sync per run |
| `PollDuration` | Milliseconds | Total time for a full poll cycle |
| `PortalsPolled` | Count | Number of portals processed in a run |
| `TokenRefreshes` | Count | Number of OAuth token refreshes performed |
| `ExternalApiErrors` | Count | Errors calling the external system |
| `HubSpotApiErrors` | Count | Errors calling the HubSpot API |

All metrics include a `portalId` metric label where applicable to allow per-portal filtering.

#### Alert Policies

Alert policies route to Monitoring notification channels (email, PagerDuty, Slack, Pub/Sub).

| Alert Policy | Condition | Action |
|---|---|---|
| `PollerErrors` | Error-severity log entries > 0 in any 5-min window | Notification channel → email/PagerDuty |
| `SyncLag` | `consecutiveErrors` > 3 for any portal | Notification channel |
| `RecordsFailed` | > 0 records failed in a run | Notification channel |
| `PollerNotRunning` | No `PollDuration` metric for > 10 minutes | Notification channel (scheduler failure) |
| `HubSpotApiErrors` | > 10 errors in 15 minutes | Notification channel (rate limit or outage) |

---

### Multi-Portal Support

A single poller function deployment serves all installed portals. Each portal's data is namespaced under its own `portals/{portalId}` document subtree in Firestore. The poller:

1. Queries the `portals` collection for all portals where `active = true`
2. For each portal, reads `syncedObjectTypes` to know which object-type subtrees exist
3. For each object type, reads the portal's `objectTypes/{objectType}/syncState/current` document for the cursor
4. Fetches credentials from Secret Manager using the portal's ID
5. Processes records and writes results back to the portal's document subtree
6. Emits metrics and logs tagged with `portalId` and `objectType`

Adding a new portal requires no infrastructure changes — the OAuth function writes the portal's documents at install time and the poller picks up the new `portals/{portalId}` document on its next run.

---

## Future Considerations

- Shared component library: common UI patterns (auth status banner, settings form fields, data table) extracted as shared utilities
- CLI scaffolding script: automate the copy-and-configure flow (rename UIDs, update URLs, set scopes) based on a config input
- Backend scaffold: a companion template for the Node.js/Functions-Framework OAuth handler and webhook receiver that pairs with this HubSpot project scaffold
- IaC: Terraform module (or Google Cloud Deployment Manager) that provisions the full Cloud Run functions + Firestore + Secret Manager + Cloud Monitoring stack from a single config file per integration
- Dead-letter handling: a Pub/Sub dead-letter topic on the poller's Pub/Sub trigger (if you switch Cloud Scheduler to fire via Pub/Sub) to catch and inspect failed invocations
- Secrets rotation: a scheduled rotation function (Cloud Scheduler → Pub/Sub → function) for external API keys that support rotation
