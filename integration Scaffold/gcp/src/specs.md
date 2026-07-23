# AWS Source Code Specs

## Overview

This directory contains all Lambda function source code for the integration backend. Each subdirectory is a standalone Lambda function with its own `package.json` and deployment configuration.

The backend has three responsibilities:
1. **OAuth** — handle HubSpot app installation, token exchange, and token refresh
2. **Poller** — run on a schedule, fetch changes from the external system, sync to HubSpot
3. **Webhooks** — receive real-time event notifications from HubSpot (optional, supplements polling)

---

## Directory Structure

```
src/
├── specs.md              # This file
├── shared/               # Code shared across all Lambda functions
│   ├── hubspot.js        # HubSpot API client wrapper + token refresh logic
│   ├── external.js       # External API client wrapper
│   ├── dynamodb.js       # DynamoDB access layer (PortalRegistry, SyncState, IdMap)
│   ├── secrets.js        # Secrets Manager read/write helpers
│   └── logger.js         # Structured JSON logger (writes to CloudWatch)
├── poller/               # Scheduled polling Lambda
│   └── specs.md
├── oauth/                # OAuth install + callback Lambda (HTTP API Gateway)
│   └── specs.md
└── webhooks/             # HubSpot webhook receiver Lambda (HTTP API Gateway)
    └── specs.md
```

---

## Shared Utilities (`shared/`)

All Lambda functions import from `shared/`. This directory is bundled into each Lambda deployment artifact — it is not a separate Lambda layer.

### `hubspot.js`
- Wraps the HubSpot CRM API (contacts, companies, objects)
- Reads the portal's OAuth tokens from Secrets Manager via `secrets.js`
- Automatically refreshes expired access tokens and writes the new tokens back to Secrets Manager
- Throws structured errors with HTTP status code for upstream handling

### `external.js`
- Wraps the external third-party API
- Reads per-portal external credentials from Secrets Manager
- Handles pagination, rate limit back-off, and cursor management
- Returns a normalized change set: `{ created: [], updated: [], deleted: [] }`

### `dynamodb.js`

All table names are derived from the naming convention `{integrationName}-{portalId}-{objectType}-{tableType}` and built internally from the `INTEGRATION_NAME` environment variable plus the runtime arguments. Callers never construct table name strings themselves.

**Portal Registry (global table):**
- `getActivePortals()` — scans the registry and returns all portals where `active = true`, including their `syncedObjectTypes`
- `registerPortal(portalId, { externalAccountId, syncedObjectTypes })` — writes a new registry row at install time
- `deactivatePortal(portalId)` — sets `active = false` at uninstall; does not delete the row

**Per-portal table lifecycle (called by OAuth Lambda only):**
- `createPortalTables(portalId, objectTypes[])` — creates `sync-state`, `id-map`, and `field-map` tables for each object type; waits for `ACTIVE` status before returning
- `deletePortalTables(portalId, objectTypes[])` — deletes all three table types for each object type; called at uninstall after credentials are removed
- `seedFieldMap(portalId, objectType, defaultMappings[])` — writes the default field mapping rows into a newly created `field-map` table

**Sync State (per portal, per object type):**
- `getSyncState(portalId, objectType)` — returns `{ lastCursor, lastPolledAt, lastSuccessAt, consecutiveErrors }`
- `putSyncState(portalId, objectType, state)` — writes updated sync state after a poll run

**ID Map (per portal, per object type):**
- `getHubSpotId(portalId, objectType, externalId)` — returns `hubspotObjectId` or `null`
- `putIdMapping(portalId, objectType, externalId, hubspotObjectId)` — writes or updates an ID mapping entry
- `deleteIdMapping(portalId, objectType, externalId)` — removes an entry when an external record is deleted

**Field Map (per portal, per object type):**
- `getFieldMap(portalId, objectType)` — returns all enabled field mapping rows as `{ externalField → { hubspotProperty, transformType } }`
- `putFieldMapping(portalId, objectType, externalField, config)` — writes or updates a single field mapping row (used by the settings UI)

### `secrets.js`
- `getAppSecrets()` — returns `hubspotClientId`, `hubspotClientSecret`, and app-level external credentials
- `getPortalHubSpotTokens(portalId)` — returns `{ accessToken, refreshToken, expiresAt }`
- `putPortalHubSpotTokens(portalId, tokens)` — stores refreshed tokens
- `getPortalExternalCredentials(portalId)` — returns external API credentials for this portal
- `putPortalExternalCredentials(portalId, credentials)` — stores credentials set during install

### `logger.js`
- Wraps `console.log` with structured JSON output
- Always includes: `level`, `integrationName`, `portalId` (when in portal context), `event`, `timestamp`
- Levels: `INFO`, `WARN`, `ERROR`

---

## Build & Deployment

Each Lambda function is built and deployed independently:

1. `npm install` in the function directory
2. Bundle: function directory + `shared/` → zip artifact
3. Upload artifact to S3: `s3://{org}-lambda-artifacts/{integration_name}/{function}/{version}.zip`
4. Terraform references the S3 artifact path — run `terraform apply` after uploading to update the Lambda

A deployment script (`deploy.sh`) in the repo root will automate steps 1–3 per function.

---

## Environment Variables (injected by Lambda/Terraform)

| Variable | Description |
|---|---|
| `INTEGRATION_NAME` | Slug for this integration (e.g., `runsignup`) |
| `ENVIRONMENT` | `dev`, `staging`, or `prod` |
| `AWS_REGION` | Injected automatically by Lambda runtime |
| `PORTAL_REGISTRY_TABLE` | DynamoDB table name for portal registry |
| `SYNC_STATE_TABLE` | DynamoDB table name for sync state |
| `ID_MAP_TABLE` | DynamoDB table name for ID mappings |
| `METRICS_NAMESPACE` | CloudWatch metrics namespace |
