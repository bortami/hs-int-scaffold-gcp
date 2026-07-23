# Poller Lambda — Specs

## Overview

The poller is the core of the integration. It runs on a fixed schedule (every 3 minutes via EventBridge Scheduler), iterates over all active HubSpot portal installations, fetches changes from the external system, and syncs them into HubSpot CRM.

---

## Entry Point

`poller/index.js` — exports a `handler(event, context)` function. The `event` payload from EventBridge Scheduler is ignored; the poller fetches its own state from DynamoDB on every invocation.

---

## Execution Flow

```
handler()
  │
  ├─ 1. Load active portals from global PortalRegistry table
  │       Each portal row includes its syncedObjectTypes list
  │
  └─ 2. For each portal (sequential):
         │
         └─ 3. For each objectType in portal.syncedObjectTypes:
                │
                ├─ a. Read portal's {portalId}-{objectType}-sync-state → lastCursor
                ├─ b. Read portal's {portalId}-{objectType}-field-map → field mappings
                ├─ c. Fetch external credentials from Secrets Manager
                ├─ d. Call external API: getChangesSince(objectType, lastCursor)
                │       Returns: { created[], updated[], deleted[], nextCursor }
                │
                ├─ e. For each created/updated record:
                │       ├─ Look up existing HubSpot ID in {portalId}-{objectType}-id-map
                │       ├─ Apply field mappings from field-map (not hardcoded in mapper.js)
                │       ├─ Upsert in HubSpot CRM (create if no mapping, update if found)
                │       └─ Write/update id-map entry
                │
                ├─ f. For each deleted record:
                │       ├─ Look up HubSpot ID in id-map
                │       ├─ Archive or delete in HubSpot (integration-specific policy)
                │       └─ Remove id-map entry
                │
                ├─ g. Write updated sync-state:
                │       { lastCursor: nextCursor, lastPolledAt: now(), consecutiveErrors: 0 }
                │
                └─ h. Emit CloudWatch metrics for this portal + objectType
```

---

## Error Handling

- All per-portal logic is wrapped in a `try/catch`. A failure for one portal logs the error, increments `consecutiveErrors` in SyncState, emits an `ExternalApiErrors` or `HubSpotApiErrors` metric, and continues to the next portal.
- The cursor is only advanced (`lastCursor = nextCursor`) after a fully successful portal sync. If any step fails, the cursor stays at the previous value so no changes are skipped on the next run.
- HubSpot 429 (rate limit): log, emit metric, break out of record processing for that portal — do not advance the cursor.
- External API 429: log, emit metric, break and preserve cursor.
- On 3 consecutive errors for the same portal, the CloudWatch alarm fires (configured in infra).

---

## Field Mapping

Field mappings are stored per portal in the `{portalId}-{objectType}-field-map` DynamoDB table, not hardcoded. This means:
- Each portal can have a customized mapping without a code deployment
- A portal admin can update mappings via the settings UI and the next poll picks them up automatically
- The `mapper.js` file in this directory only contains transform logic (e.g., date format conversion, string normalization), not the field-to-property mapping itself

`mapper.js` exports:

```
applyTransform(value, transformType) → transformedValue
```

The poller reads the field map from DynamoDB, looks up each external field's `hubspotProperty` and `transformType`, applies the transform via `mapper.js`, and builds the HubSpot property payload. Default field mappings are seeded into the `field-map` table at install time by the OAuth Lambda.

---

## What the Poller Does NOT Do

- Does not store any external record fields in DynamoDB — only IDs and cursors
- Does not log PII — field values are never written to CloudWatch logs
- Does not run more than one invocation at a time (enforced by Lambda reserved concurrency = 1)

---

## Files

```
poller/
├── specs.md        # This file
├── index.js        # Lambda handler — orchestrates the poll loop
├── mapper.js       # Field mapping: external record → HubSpot properties
└── package.json    # Dependencies (AWS SDK v3, node-fetch or axios)
```

---

## Dependencies

- `@aws-sdk/client-dynamodb` + `@aws-sdk/lib-dynamodb`
- `@aws-sdk/client-secrets-manager`
- `@aws-sdk/client-cloudwatch`
- HTTP client for external API calls (integration-specific choice)
- No HubSpot SDK — use raw HTTPS calls to keep the bundle small and avoid SDK version churn
