# OAuth Function — Specs

## Overview

The OAuth function handles the HubSpot public app install lifecycle and serves as the portal-management API for the settings UI. It is a 2nd-gen Cloud Run function with an HTTP trigger and manages: the initial OAuth authorization, the token exchange callback, app uninstall cleanup, and the connection/config endpoints called by the settings page via `hubspot.fetch`.

---

## Trigger

HTTP-triggered Cloud Run function. A small router in `index.js` dispatches on method + path:

| Method | Path | Handler | Authentication |
|---|---|---|---|
| `GET` | `/oauth/install` | Redirect user to HubSpot OAuth authorization URL | none (issues signed `state`) |
| `GET` | `/oauth/callback` | Exchange auth code for tokens; register portal | `state` JWT |
| `POST` | `/oauth/uninstall` | Deactivate portal on app uninstall (HubSpot webhook) | HubSpot v3 signature |
| `GET` | `/connection/status` | Report connection state; return a fresh external-auth URL if disconnected | `hubspot.fetch` v3 signature |
| `POST` | `/connection/disconnect` | Delete this portal's external credentials (destructive) | `hubspot.fetch` v3 signature |
| `GET` | `/config` | Return this portal's sync configuration | `hubspot.fetch` v3 signature |
| `POST` | `/config` | Update this portal's sync configuration | `hubspot.fetch` v3 signature |

The function's HTTPS URL for `/oauth/callback` is the value set in `app-hsmeta.json` → `auth.redirectUrls`. The settings-UI routes (`/connection/*`, `/config`) are the `hubspot.fetch` targets referenced in `hubspot/src/app/settings/config.ts` (`INTEGRATION_API_BASE_URL`) — they must be listed under `permittedUrls.fetch` in `app-hsmeta.json`.

The function is deployed with unauthenticated invocation allowed (`allUsers` granted `roles/run.invoker`) because HubSpot and end users call it directly; request authenticity is enforced in application code. **Every route except `/oauth/install` and `/oauth/callback` calls `verifyHubSpotRequest(req)` from `shared/auth.js` as its first line and derives `portalId` only from the verified result** (see `gcp/src/specs.md` → `auth.js`). Reading a client-supplied `portalId` before verification is prohibited — that is the cross-tenant (BOLA) failure mode this design exists to prevent.

---

## Flow: Install

```
User clicks "Connect" in HubSpot marketplace
    │
    ▼
GET /oauth/install?portalId={id}
    │
    └─ Build HubSpot OAuth authorization URL:
         https://app.hubspot.com/oauth/authorize
           ?client_id={hubspotClientId}
           &redirect_uri={callbackUrl}
           &scope={requiredScopes}
           &state={signed JWT containing portalId}
    │
    └─ 302 redirect → HubSpot authorization page
```

The `state` parameter is a short-lived signed JWT containing the `portalId` and a random nonce. This prevents CSRF and carries the portal context through to the callback.

- **Signing key:** use a dedicated `state`-signing secret (a separate key in the app-level secret, e.g. `stateSigningKey`), **not** the OAuth `hubspotClientSecret`. Reusing the client secret couples two trust domains — a JWT-verification flaw would then implicate the OAuth credential itself.
- **Algorithm pinning:** the verifier must pin `alg: HS256` and reject `none` and any asymmetric algorithm (algorithm-confusion defense). Reject tokens whose `alg` header differs from the expected value before verifying the signature.
- **Binding:** the callback re-checks that the decoded `portalId` matches the flow and that the token has not expired (10-minute TTL, below).

---

## Flow: Callback

```
HubSpot redirects to GET /oauth/callback?code={authCode}&state={jwt}
    │
    ├─ Verify and decode state JWT → extract portalId
    ├─ Exchange auth code for tokens:
    │     POST https://api.hubapi.com/oauth/v1/token
    │     Body: grant_type=authorization_code, code, redirect_uri, client_id, client_secret
    │     Response: { access_token, refresh_token, expires_in }
    │
    ├─ Write HubSpot tokens to Secret Manager:
    │     {name}-{portalId}-hubspot   (creates the secret + first version)
    │
    ├─ (Integration-specific) Prompt user for external API credentials
    │     OR redirect to an external OAuth flow for the third-party system
    │
    ├─ Write external credentials to Secret Manager:
    │     {name}-{portalId}-external
    │
    ├─ Determine which object types this portal will sync
    │     (from integration config or user selection during onboarding)
    │
    ├─ Initialize per-portal Firestore documents for each object type:
    │     portals/{portalId}/objectTypes/{objectType}/syncState/current
    │     (Firestore is schemaless — no table creation, just initial writes)
    │
    ├─ Seed each objectType's fieldMap subcollection with the integration's default field mappings
    │
    └─ Register portal in the `portals` collection:
          portals/{portalId} = { portalId, installedAt, active: true, externalAccountId, syncedObjectTypes }
```

After the callback completes, the poller will automatically include this portal on its next run. The registry document is written last, after the per-portal documents and field-map seeds are in place.

---

## Flow: Uninstall

HubSpot sends a signed POST to `/oauth/uninstall` when a user removes the app.

```
POST /oauth/uninstall
Headers: X-HubSpot-Signature-v3: {signature}, X-HubSpot-Request-Timestamp: {ts}
Body: { portalId, appId, userId }
    │
    ├─ verifyHubSpotRequest(req)  (shared/auth.js): v3 signature over method+URL+rawBody+timestamp,
    │     constant-time compare, reject timestamp older than 5 minutes (replay protection).
    │     Failure → 401, no processing. portalId is taken from the now-verified body.
    ├─ Set portal active = false in the portals/{portalId} document (stops the poller from processing this portal)
    ├─ Delete HubSpot tokens secret from Secret Manager:  {name}-{portalId}-hubspot
    ├─ Delete external credentials secret from Secret Manager:  {name}-{portalId}-external
    ├─ Recursively delete the portal's Firestore subtree:
    │     portals/{portalId} and all objectTypes/{objectType}/{syncState,idMap,fieldMap} documents beneath it
    └─ Log uninstall event
```

Credentials are deleted before the Firestore subtree. The recursive delete removes the `portals/{portalId}` document along with everything beneath it. If you want to keep an audit record of installation history instead, deactivate-only (leave `portals/{portalId}` with `active = false`) and delete just the `objectTypes` subcollections. Either way, because per-portal data is fully removed, a reinstall starts with a clean slate and the poller performs a full initial sync.

---

## Settings API (called by the settings UI via `hubspot.fetch`)

These routes back `hubspot/src/app/settings/ConnectionPanel.tsx` and `SyncConfigPanel.tsx`. HubSpot appends `portalId`, `userId`, `userEmail`, and `appId` as query parameters and signs the full URL; the frontend sends **no** portal identifier of its own. Every one of these routes therefore begins with `verifyHubSpotRequest(req)` and uses the returned `portalId`.

```
GET /connection/status
    ├─ verifyHubSpotRequest(req) → portalId          (401 on failure)
    ├─ Look up portals/{portalId} + external credentials presence
    └─ 200 →
         connected:   { connected: true,  accountName, connectedAt }
         disconnected:{ connected: false, authUrl }
```

`authUrl` is generated server-side for the external OAuth flow: a signed, time-limited URL carrying a CSRF `state` token bound to `portalId` (same signing key and `alg` pinning rules as the install `state` JWT above). It is minted per request so each settings-page load gets a fresh one. The matching external-OAuth callback handler validates that `state` before storing external credentials.

```
POST /connection/disconnect        (destructive)
    ├─ verifyHubSpotRequest(req) → portalId          (401 on failure)
    ├─ Delete {name}-{portalId}-external secret
    ├─ Mark the portal disconnected (clear externalAccountId; keep portals/{portalId})
    └─ 200
```

Because this deletes credentials, an unauthenticated call is an account-takeover-adjacent denial of service — the signature check is the only thing standing between the public URL and every tenant's credentials. It must never be reachable without a valid, non-stale signature.

```
GET /config
    ├─ verifyHubSpotRequest(req) → portalId          (401 on failure)
    └─ 200 → { syncDirection, enabledObjectTypes }   (curated DTO, not the raw Firestore doc)

POST /config
    ├─ verifyHubSpotRequest(req) → portalId          (401 on failure)
    ├─ validate.js: strict allow-list of the body (anti mass-assignment)
    │     - reject unknown keys (never persist req.body directly)
    │     - syncDirection ∈ {external_to_hs, hs_to_external, bidirectional}
    │     - enabledObjectTypes[] ⊆ integration's known object-type slugs
    ├─ Persist only the sanitized object under portals/{portalId}
    └─ 200 → sanitized { syncDirection, enabledObjectTypes }
```

`enabledObjectTypes` values flow into Firestore document paths and external-API arguments, so unvalidated strings here are both a mass-assignment and a path-injection vector. `POST /config` must build the persisted document field-by-field from the validated result — no `set(req.body)` / `Object.assign`.

---

## Security

- **`portalId` is never trusted from client input.** Every route except `/oauth/install` and `/oauth/callback` derives it from `verifyHubSpotRequest(req)` (`shared/auth.js`); the browser-redirect routes derive it from the signed `state` JWT. This is the core control against cross-tenant (BOLA) access.
- All HubSpot-originated and `hubspot.fetch`-originated requests are verified via `X-HubSpot-Signature-v3` (constant-time compare) with a **5-minute timestamp/replay window** before any processing. Failures return `401` with no side effects.
- The `state` JWT (install + external-OAuth) has a 10-minute expiry, is signed with a **dedicated key** (not the client secret), and is verified with `alg` pinned to `HS256`.
- `POST /config` is validated against a strict allow-list before persistence (no mass assignment; no raw-body writes).
- Client secret, `state` signing key, and tokens are never logged or returned in any response. After token exchange, the auth code is discarded — it is single-use.
- Error responses are generic (`400`/`401`/`500` with a short message) — no stack traces, query echoes, or internal identifiers.

---

## Files

```
oauth/
├── specs.md          # This file
├── index.js          # Function handler — routes install/callback/uninstall + connection/config
├── install.js        # Builds and returns the HubSpot authorization redirect
├── callback.js       # Token exchange, secret storage, portal registration
├── uninstall.js      # Portal deactivation and credential cleanup
├── connection.js     # GET /connection/status, POST /connection/disconnect (external-OAuth authUrl)
├── config.js         # GET/POST /config (validated via shared/validate.js)
└── package.json
```

All handlers import `verifyHubSpotRequest` from `shared/auth.js`; `config.js` and `connection.js` additionally use `shared/validate.js`. The router must preserve `req.rawBody` so signatures hash the exact bytes HubSpot signed.
