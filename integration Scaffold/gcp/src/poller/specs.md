# Poller Function — Specs

## Overview

The poller is the core of the integration. It runs on a fixed schedule (every 3 minutes via Cloud Scheduler), iterates over all active HubSpot portal installations, fetches changes from the external system, and syncs them into HubSpot CRM.

---

## Entry Point

`poller/index.js` — exports an HTTP handler (`functions.http('poller', handler)` using the Functions Framework). Cloud Scheduler invokes the function's URL on schedule with an OIDC-authenticated request. The request body is ignored; the poller fetches its own state from Firestore on every invocation and returns `200` when the run completes.

---

## Execution Flow

```
handler(req, res)
  │
  ├─ 1. Load active portals from the `portals` collection (active = true)
  │       Each portal document includes its syncedObjectTypes list
  │
  └─ 2. For each portal (sequential):
         │
         └─ 3. For each objectType in portal.syncedObjectTypes:
                │
                ├─ a. Read portals/{portalId}/objectTypes/{objectType}/syncState/current → lastCursor
                ├─ b. Read the objectType's fieldMap subcollection → field mappings
                ├─ c. Fetch external credentials from Secret Manager
                ├─ d. Call external API: getChangesSince(objectType, lastCursor)
                │       Returns: { created[], updated[], deleted[], nextCursor }
                │
                ├─ e. For each created/updated record:
                │       ├─ Look up existing HubSpot ID in the idMap subcollection
                │       ├─ Apply field mappings from fieldMap (not hardcoded in mapper.js)
                │       ├─ Upsert in HubSpot CRM (create if no mapping, update if found)
                │       └─ Write/update idMap document
                │
                ├─ f. For each deleted record:
                │       ├─ Look up HubSpot ID in idMap
                │       ├─ Archive or delete in HubSpot (integration-specific policy)
                │       └─ Remove idMap document
                │
                ├─ g. Write updated syncState/current:
                │       { lastCursor: nextCursor, lastPolledAt: now(), consecutiveErrors: 0 }
                │
                └─ h. Emit Cloud Monitoring metrics for this portal + objectType
```

---

## Error Handling

- All per-portal logic is wrapped in a `try/catch`. A failure for one portal logs the error, increments `consecutiveErrors` in the sync-state document, emits an `ExternalApiErrors` or `HubSpotApiErrors` metric, and continues to the next portal.
- The cursor is only advanced (`lastCursor = nextCursor`) after a fully successful portal sync. If any step fails, the cursor stays at the previous value so no changes are skipped on the next run.
- HubSpot 429 (rate limit): log, emit metric, break out of record processing for that portal — do not advance the cursor.
- External API 429: log, emit metric, break and preserve cursor.
- On 3 consecutive errors for the same portal, the Cloud Monitoring alert policy fires (configured in infra).
- The handler always returns `200` after attempting all portals — a non-2xx would cause no retry (Cloud Scheduler `retry_count = 0`), and per-portal failures are already isolated and surfaced via metrics/alerts rather than by failing the whole invocation.

---

## Field Mapping

Field mappings are stored per portal in the `fieldMap` subcollection, not hardcoded. This means:
- Each portal can have a customized mapping without a code deployment
- A portal admin can update mappings via the settings UI and the next poll picks them up automatically
- The `mapper.js` file in this directory only contains transform logic (e.g., date format conversion, string normalization), not the field-to-property mapping itself

`mapper.js` exports:

```
applyTransform(value, transformType) → transformedValue
```

The poller reads the field map from Firestore, looks up each external field's `hubspotProperty` and `transformType`, applies the transform via `mapper.js`, and builds the HubSpot property payload. Default field mappings are seeded into the `fieldMap` subcollection at install time by the OAuth function.

---

## What the Poller Does NOT Do

- Does not store any external record fields in Firestore — only IDs and cursors
- Does not log PII — field values are never written to Cloud Logging
- Does not run more than one invocation at a time (enforced by the function's `max_instance_count = 1` and container concurrency `1`)

---

## Files

```
poller/
├── specs.md        # This file
├── index.js        # Function handler — orchestrates the poll loop
├── mapper.js       # Field mapping: external record → HubSpot properties
└── package.json    # Dependencies (Functions Framework, Google Cloud client libs, HTTP client)
```

---

## Dependencies

- `@google-cloud/functions-framework`
- `@google-cloud/firestore`
- `@google-cloud/secret-manager`
- `@google-cloud/monitoring`
- HTTP client for external API calls (integration-specific choice)
- No HubSpot SDK — use raw HTTPS calls to keep the bundle small and avoid SDK version churn
