# Webhooks Function — Specs

## Overview

The webhooks function receives real-time event notifications from HubSpot and optionally from the external system. It supplements the polling architecture — the poller is the source of truth for syncing state, but webhooks allow the integration to react immediately to specific events without waiting up to 3 minutes.

This function is optional. Not every integration will need it.

---

## Trigger

HTTP-triggered Cloud Run function. A small router in `index.js` dispatches on path:

| Method | Path | Description |
|---|---|---|
| `POST` | `/webhooks/hubspot` | Receive CRM event notifications from HubSpot |
| `POST` | `/webhooks/external` | Receive event notifications from the external system (if supported) |

The function's HTTPS URL for `/webhooks/hubspot` is set in `app-hsmeta.json` → `webhooks.settings.targetUrl`. The function allows unauthenticated invocation (`allUsers` `roles/run.invoker`); authenticity is enforced in application code via signature verification.

---

## HubSpot Webhook Flow

```
HubSpot sends POST /webhooks/hubspot
Headers: X-HubSpot-Signature-v3: {signature}
Body: [ { subscriptionType, objectId, portalId, occurredAt, ... } ]
    │
    ├─ Verify signature (HMAC-SHA256 of request body + timestamp using client secret)
    ├─ Return 200 immediately (HubSpot expects < 5 second response)
    │
    └─ Process each event:
         ├─ Route by subscriptionType (contact.creation, contact.propertyChange, etc.)
         ├─ Fetch the affected HubSpot record if needed (e.g., to get current field values)
         ├─ Determine corresponding external record via idMap reverse lookup
         └─ Push change to external system (if the integration supports outbound sync)
```

**Important**: HubSpot delivers webhook events as batches. The payload is an array. Always process all events in the batch.

**Important**: HubSpot may deliver the same event more than once. All handlers must be idempotent.

> Because a Cloud Run function must finish request handling before the container can be frozen, return `200` first and then do post-response processing inline within the same invocation, or hand the batch to a Pub/Sub topic and process it in a separate consumer function. Do not rely on work continuing after the HTTP response if the function may scale to zero between requests.

---

## External System Webhook Flow

```
External system sends POST /webhooks/external
    │
    ├─ Verify request authenticity (method is external-system-specific:
    │    HMAC signature, shared secret header, IP allowlist, etc.)
    ├─ Return 200 immediately
    │
    └─ Process event:
         ├─ Identify the affected external record
         ├─ Look up corresponding HubSpot portal + object ID via idMap
         └─ Upsert the record in HubSpot using the portal's stored OAuth tokens
```

---

## Relationship to the Poller

Webhooks and the poller are complementary:

| | Poller | Webhooks |
|---|---|---|
| Latency | Up to 3 minutes | Near real-time |
| Reliability | High (scheduled, cursor-based) | Medium (delivery not guaranteed) |
| Coverage | All changes | Only subscribed event types |
| Direction | External → HubSpot | Bidirectional (if needed) |

The poller is always authoritative. If a webhook fails or is missed, the next poll will catch the change. Do not build logic that only works if a webhook is received.

---

## Security

- All HubSpot webhook requests must be verified via `X-HubSpot-Signature-v3` before processing
- Requests failing signature verification return `401` immediately — no processing
- External webhook verification method is integration-specific and documented in `mapper.js`
- No credentials, tokens, or PII are logged

---

## Files

```
webhooks/
├── specs.md            # This file
├── index.js            # Function handler — routes to hubspot/external handlers
├── hubspot.js          # HubSpot event processor (signature verify + event routing)
├── external.js         # External event processor (integration-specific)
└── package.json
```
