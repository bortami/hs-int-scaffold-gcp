# OAuth Function — Specs

## Overview

The OAuth function handles the HubSpot public app install lifecycle. It is a 2nd-gen Cloud Run function with an HTTP trigger and manages two flows: the initial OAuth authorization and the token exchange callback. It is also responsible for app uninstall cleanup.

---

## Trigger

HTTP-triggered Cloud Run function. A small router in `index.js` dispatches on method + path:

| Method | Path | Handler |
|---|---|---|
| `GET` | `/oauth/install` | Redirect user to HubSpot OAuth authorization URL |
| `GET` | `/oauth/callback` | Exchange auth code for tokens; register portal |
| `POST` | `/oauth/uninstall` | Deactivate portal on app uninstall (HubSpot webhook) |

The function's HTTPS URL for `/oauth/callback` is the value set in `app-hsmeta.json` → `auth.redirectUrls`. The function is deployed with unauthenticated invocation allowed (`allUsers` granted `roles/run.invoker`) because HubSpot and end users call it directly; request authenticity is enforced in application code (state JWT + HubSpot signature).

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

The `state` parameter is a short-lived signed JWT (signed with `hubspotClientSecret`) containing the `portalId`. This prevents CSRF and carries the portal context through to the callback.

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
Headers: X-HubSpot-Signature-v3: {signature}
Body: { portalId, appId, userId }
    │
    ├─ Verify HubSpot request signature (HMAC using client secret)
    ├─ Set portal active = false in the portals/{portalId} document (stops the poller from processing this portal)
    ├─ Delete HubSpot tokens secret from Secret Manager:  {name}-{portalId}-hubspot
    ├─ Delete external credentials secret from Secret Manager:  {name}-{portalId}-external
    ├─ Recursively delete the portal's Firestore subtree:
    │     portals/{portalId} and all objectTypes/{objectType}/{syncState,idMap,fieldMap} documents beneath it
    └─ Log uninstall event
```

Credentials are deleted before the Firestore subtree. The recursive delete removes the `portals/{portalId}` document along with everything beneath it. If you want to keep an audit record of installation history instead, deactivate-only (leave `portals/{portalId}` with `active = false`) and delete just the `objectTypes` subcollections. Either way, because per-portal data is fully removed, a reinstall starts with a clean slate and the poller performs a full initial sync.

---

## Security

- All HubSpot-originated requests (callback, uninstall) are verified via signature before any processing
- The `state` JWT on the callback has a 10-minute expiry
- Client secret is never logged or returned in any response
- After token exchange, the auth code is discarded — it is single-use

---

## Files

```
oauth/
├── specs.md          # This file
├── index.js          # Function handler — routes to install/callback/uninstall
├── install.js        # Builds and returns the HubSpot authorization redirect
├── callback.js       # Token exchange, secret storage, portal registration
├── uninstall.js      # Portal deactivation and credential cleanup
└── package.json
```
