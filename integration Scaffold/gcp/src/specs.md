# GCP Source Code Specs

## Overview

This directory contains all Cloud Run function source code for the integration backend. Each subdirectory is a standalone 2nd-gen Cloud Run function with its own `package.json` and deployment configuration.

The backend has three responsibilities:
1. **OAuth** — handle HubSpot app installation, token exchange, and token refresh
2. **Poller** — run on a schedule, fetch changes from the external system, sync to HubSpot
3. **Webhooks** — receive real-time event notifications from HubSpot (optional, supplements polling)

---

## Directory Structure

```
src/
├── specs.md              # This file
├── shared/               # Code shared across all functions
│   ├── hubspot.js        # HubSpot API client wrapper + token refresh logic
│   ├── external.js       # External API client wrapper
│   ├── firestore.js      # Firestore access layer (portal registry, sync state, id map, field map)
│   ├── secrets.js        # Secret Manager read/write helpers
│   └── logger.js         # Structured JSON logger (writes to Cloud Logging)
├── poller/               # Scheduled polling function
│   └── specs.md
├── oauth/                # OAuth install + callback function (HTTP trigger)
│   └── specs.md
└── webhooks/             # HubSpot webhook receiver function (HTTP trigger)
    └── specs.md
```

---

## Shared Utilities (`shared/`)

All functions import from `shared/`. This directory is bundled into each function's deployment source.

### `hubspot.js`
- Wraps the HubSpot CRM API (contacts, companies, objects)
- Reads the portal's OAuth tokens from Secret Manager via `secrets.js`
- Automatically refreshes expired access tokens and writes the new tokens back to Secret Manager
- Throws structured errors with HTTP status code for upstream handling

### `external.js`
- Wraps the external third-party API
- Reads per-portal external credentials from Secret Manager
- Handles pagination, rate limit back-off, and cursor management
- Returns a normalized change set: `{ created: [], updated: [], deleted: [] }`

### `firestore.js`

All document paths are derived from the portal id and object type and built internally from the `INTEGRATION_NAME` environment variable plus the runtime arguments. Callers never construct document path strings themselves. The path hierarchy is:

```
portals/{portalId}
portals/{portalId}/objectTypes/{objectType}/syncState/current
portals/{portalId}/objectTypes/{objectType}/idMap/{externalId}
portals/{portalId}/objectTypes/{objectType}/fieldMap/{externalField}
```

**Portal Registry (`portals` collection):**
- `getActivePortals()` — queries the `portals` collection and returns all portals where `active = true`, including their `syncedObjectTypes`
- `registerPortal(portalId, { externalAccountId, syncedObjectTypes })` — writes a new registry document at install time
- `deactivatePortal(portalId)` — sets `active = false` at uninstall; does not delete the document

**Per-portal data lifecycle (called by OAuth function only):**
- `initPortalData(portalId, objectTypes[])` — creates the `objectTypes/{objectType}` parent documents and the initial `syncState/current` document for each object type. Firestore is schemaless, so no table provisioning is required; this just writes the initial documents.
- `deletePortalData(portalId)` — **recursively deletes the entire `portals/{portalId}` document subtree** (registry doc, all object-type subcollections, sync state, id map, field map). Called at uninstall after credentials are removed.
- `seedFieldMap(portalId, objectType, defaultMappings[])` — writes the default field mapping documents into the `fieldMap` subcollection using a batched write

**Sync State (`.../syncState/current` — single document per object type):**
- `getSyncState(portalId, objectType)` — returns `{ lastCursor, lastPolledAt, lastSuccessAt, consecutiveErrors }`
- `putSyncState(portalId, objectType, state)` — writes updated sync state after a poll run

**ID Map (`.../idMap/{externalId}` documents):**
- `getHubSpotId(portalId, objectType, externalId)` — returns `hubspotObjectId` or `null`
- `putIdMapping(portalId, objectType, externalId, hubspotObjectId)` — writes or updates an ID mapping document
- `deleteIdMapping(portalId, objectType, externalId)` — removes a document when an external record is deleted

**Field Map (`.../fieldMap/{externalField}` documents):**
- `getFieldMap(portalId, objectType)` — returns all enabled field mapping documents as `{ externalField → { hubspotProperty, transformType } }`
- `putFieldMapping(portalId, objectType, externalField, config)` — writes or updates a single field mapping document (used by the settings UI)

### `secrets.js`
- `getAppSecrets()` — returns `hubspotClientId`, `hubspotClientSecret`, and app-level external credentials
- `getPortalHubSpotTokens(portalId)` — returns `{ accessToken, refreshToken, expiresAt }`
- `putPortalHubSpotTokens(portalId, tokens)` — stores refreshed tokens (adds a new secret version)
- `getPortalExternalCredentials(portalId)` — returns external API credentials for this portal
- `putPortalExternalCredentials(portalId, credentials)` — stores credentials set during install

Secret ids follow the hyphen scheme `{integrationName}-{portalId}-hubspot` / `-external` / `{integrationName}-app` (Secret Manager ids cannot contain `/`). The secret **payload** is a JSON string; helpers parse and stringify it. `secrets.js` also creates the secret (with automatic replication) on first write if it does not yet exist.

### `logger.js`
- Wraps `console.log` with structured JSON output; Cloud Logging automatically parses JSON lines into structured entries
- Always includes: `severity`, `integrationName`, `portalId` (when in portal context), `event`, `timestamp`
- Levels use Cloud Logging severities: `INFO`, `WARNING`, `ERROR`

---

## Build & Deployment

Each function is built and deployed independently:

1. `npm install` in the function directory
2. Bundle: function directory + `shared/` into a source archive
3. Deploy with `gcloud functions deploy {integration_name}-{env}-{function} --gen2 --runtime nodejs22 --source . --entry-point {handler} --region {region}` (or upload the source archive to the GCS source bucket and let Terraform's `google_cloudfunctions2_function` reference it)
4. Terraform references the GCS source object path — run `terraform apply` after uploading to roll the function to the new revision

A deployment script (`deploy.sh`) in the repo root will automate steps 1–3 per function.

---

## Environment Variables (injected by Terraform / the function runtime)

| Variable | Description |
|---|---|
| `INTEGRATION_NAME` | Slug for this integration (e.g., `runsignup`) |
| `ENVIRONMENT` | `dev`, `staging`, or `prod` |
| `GOOGLE_CLOUD_PROJECT` | Injected automatically by the function runtime; used by client libraries |
| `FIRESTORE_DATABASE` | Firestore database id (default `(default)`) |
| `METRICS_PREFIX` | Cloud Monitoring custom metric prefix (`custom.googleapis.com/integrations/{name}`) |

> Application-default credentials are provided automatically by the attached runtime service account — no access keys are injected. The Google Cloud client libraries (`@google-cloud/firestore`, `@google-cloud/secret-manager`, `@google-cloud/monitoring`) pick them up from the metadata server.
