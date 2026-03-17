# OAuth Lambda — Specs

## Overview

The OAuth Lambda handles the HubSpot public app install lifecycle. It is exposed via AWS API Gateway (HTTP API) and manages two flows: the initial OAuth authorization and the token exchange callback. It is also responsible for app uninstall cleanup.

---

## Trigger

AWS API Gateway (HTTP API) — routes:

| Method | Path | Handler |
|---|---|---|
| `GET` | `/oauth/install` | Redirect user to HubSpot OAuth authorization URL |
| `GET` | `/oauth/callback` | Exchange auth code for tokens; register portal |
| `POST` | `/oauth/uninstall` | Deactivate portal on app uninstall (HubSpot webhook) |

The API Gateway URL for `/oauth/callback` is the value set in `app-hsmeta.json` → `auth.redirectUrls`.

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
    ├─ Write HubSpot tokens to Secrets Manager:
    │     /integrations/{name}/{portalId}/hubspot
    │
    ├─ (Integration-specific) Prompt user for external API credentials
    │     OR redirect to an external OAuth flow for the third-party system
    │
    ├─ Write external credentials to Secrets Manager:
    │     /integrations/{name}/{portalId}/external
    │
    ├─ Determine which object types this portal will sync
    │     (from integration config or user selection during onboarding)
    │
    ├─ Create per-portal DynamoDB tables for each object type:
    │     {name}-{portalId}-{objectType}-sync-state
    │     {name}-{portalId}-{objectType}-id-map
    │     {name}-{portalId}-{objectType}-field-map
    │     Wait for all tables to reach ACTIVE status before proceeding
    │
    ├─ Seed each field-map table with the integration's default field mappings
    │
    └─ Register portal in global PortalRegistry table:
          { portalId, installedAt, active: true, externalAccountId, syncedObjectTypes }
```

After the callback completes, the poller will automatically include this portal on its next run. Table creation is the last blocking step — the registry row is written only after all tables are confirmed active.

---

## Flow: Uninstall

HubSpot sends a signed POST to `/oauth/uninstall` when a user removes the app.

```
POST /oauth/uninstall
Headers: X-HubSpot-Signature-v3: {signature}
Body: { portalId, appId, userId }
    │
    ├─ Verify HubSpot request signature (HMAC using client secret)
    ├─ Set portal active = false in PortalRegistry (stops the poller from processing this portal)
    ├─ Delete HubSpot tokens from Secrets Manager
    ├─ Delete external credentials from Secrets Manager
    ├─ Delete all per-portal DynamoDB tables:
    │     {name}-{portalId}-{objectType}-sync-state  (for each object type)
    │     {name}-{portalId}-{objectType}-id-map
    │     {name}-{portalId}-{objectType}-field-map
    │     (object types read from the PortalRegistry row before deactivating)
    └─ Log uninstall event
```

Credentials are deleted before tables. The `PortalRegistry` row itself is NOT deleted — it is kept as an audit record of the installation history with `active = false`. Because tables are fully deleted on uninstall, if a portal reinstalls the integration it starts with a clean slate and the poller will perform a full initial sync.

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
├── index.js          # Lambda handler — routes to install/callback/uninstall
├── install.js        # Builds and returns the HubSpot authorization redirect
├── callback.js       # Token exchange, secret storage, portal registration
├── uninstall.js      # Portal deactivation and credential cleanup
└── package.json
```
