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

The function's HTTPS URL for `/webhooks/hubspot` is set in `app-hsmeta.json` → `webhooks.settings.targetUrl`. The function allows unauthenticated invocation (`allUsers` `roles/run.invoker`); authenticity is enforced in application code. `/webhooks/hubspot` calls `verifyHubSpotRequest(req)` from `shared/auth.js` (v3 signature over method+URL+rawBody+timestamp, constant-time compare, 5-minute replay window) as its first line. `/webhooks/external` uses an integration-supplied verifier and **fails closed** until one is registered (see below). `portalId` is taken from the verified webhook body, never trusted before verification.

---

## HubSpot Webhook Flow

```
HubSpot sends POST /webhooks/hubspot
Headers: X-HubSpot-Signature-v3: {signature}, X-HubSpot-Request-Timestamp: {ts}
Body: [ { eventId, subscriptionType, objectId, portalId, occurredAt, ... } ]
    │
    ├─ verifyHubSpotRequest(req)  (shared/auth.js): v3 signature over method+URL+rawBody+ts,
    │     constant-time compare, reject ts older than 5 min. Failure → 401, no processing.
    ├─ Reject batches over the configured max length (see Resource limits) → 413
    ├─ Return 200 immediately (HubSpot expects < 5 second response)
    │
    └─ Process each event:
         ├─ Idempotency gate: skip if this eventId was already processed (see below)
         ├─ Route by subscriptionType (contact.creation, contact.propertyChange, etc.)
         ├─ Fetch the affected HubSpot record if needed (e.g., to get current field values)
         ├─ Determine corresponding external record via idMap reverse lookup
         └─ Push change to external system (if the integration supports outbound sync)
```

**Important**: HubSpot delivers webhook events as batches. The payload is an array. Always process all events in the batch, up to the batch-size cap.

**Idempotency (required, with a concrete mechanism)**: HubSpot may deliver the same event more than once, and may retry a batch. Before processing an event, atomically claim it by writing a dedup marker keyed on the event's identity — `eventId` when present, otherwise the tuple `(portalId, subscriptionType, objectId, occurredAt)`. Use a short-TTL store (a Firestore document with a TTL policy, or Memorystore) and a create-if-absent write; if the marker already exists, skip the event. This makes re-delivery a no-op even across separate invocations, which the "return 200 first" pattern requires.

**Resource limits**: cap the accepted batch length (default 100; HubSpot's `maxConcurrentRequests` in `webhooks-hsmeta.json` is 10) and reject oversized bodies. Because processing happens inline after the 200 within the 300s timeout, an unbounded or forged batch is a compute-exhaustion vector — see `owasp-audit` API4.

> Because a Cloud Run function must finish request handling before the container can be frozen, return `200` first and then do post-response processing inline within the same invocation, or hand the batch to a Pub/Sub topic and process it in a separate consumer function. Do not rely on work continuing after the HTTP response if the function may scale to zero between requests.

---

## External System Webhook Flow

```
External system sends POST /webhooks/external
    │
    ├─ Verify request authenticity via the integration's registered verifier
    │    (external-system-specific: HMAC signature, shared secret header, IP allowlist, etc.)
    ├─ Return 200 immediately
    │
    └─ Process event:
         ├─ Identify the affected external record
         ├─ Look up corresponding HubSpot portal + object ID via idMap
         └─ Upsert the record in HubSpot using the portal's stored OAuth tokens
```

**Fail closed by default.** `/webhooks/external` writes into HubSpot CRM using stored portal tokens, so an unverified request is an unauthenticated write path. The scaffold ships with **no** verifier registered, and in that state the route returns `403` for every request. An integration must explicitly implement and register a verifier in `external.js` before the route accepts traffic — there is no "allow all" fallback. Treat all upstream field values as untrusted: validate/normalize them before writing to HubSpot (see `owasp-audit` API10).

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

- All HubSpot webhook requests are verified via `verifyHubSpotRequest` (`shared/auth.js`): `X-HubSpot-Signature-v3`, constant-time compare, 5-minute replay window. `portalId` is read only from the verified body.
- Requests failing signature verification return `401` immediately — no processing.
- `/webhooks/external` fails closed: `403` until an integration registers a verifier in `external.js`. No allow-all fallback.
- Idempotency is enforced with a durable dedup marker (short-TTL Firestore/Memorystore), not merely assumed — re-delivered events are no-ops.
- Batch length and body size are capped; oversized payloads return `413`.
- No credentials, tokens, or PII are logged; error responses are generic (no stack traces or internal identifiers).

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
