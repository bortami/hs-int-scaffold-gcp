# Integration Scaffold — To-Do

Track progress toward a fully reusable scaffold for public OAuth, AWS-hosted HubSpot integrations.

Each section represents a discrete area of work. Items within a section should generally be done in order — later items depend on earlier ones.

---

## 1. Planning & Specs
- [x] Write top-level project specs (`specs.md`)
- [x] Define polling architecture and AWS infrastructure design
- [x] Define DynamoDB schema — per-portal-installation isolation model
- [x] Write Terraform infrastructure specs (`aws/infra/specs.md`)
- [x] Write shared Lambda source specs (`aws/src/specs.md`)
- [x] Write poller Lambda specs (`aws/src/poller/specs.md`)
- [x] Write OAuth Lambda specs (`aws/src/oauth/specs.md`)
- [x] Write webhook Lambda specs (`aws/src/webhooks/specs.md`)

---

## 2. HubSpot Project — Configuration
- [x] Configure `app-hsmeta.json` — OAuth, scopes, permittedUrls, redirect URL
- [x] Configure `webhooks/webhooks-hsmeta.json` — subscription stubs
- [x] Configure `workflow-actions/workflow-actions-hsmeta.json` — action stub
- [x] Configure `card-hsmeta.json` — card location and object type
- [ ] Configure `settings-page-hsmeta.json` — verify entrypoint path is correct after file additions

---

## 3. HubSpot Project — Settings Page
- [x] `settings/config.ts` — API base URL and integration name constants
- [x] `settings/types.ts` — discriminated union types for connection and sync config state
- [x] `settings/ConnectionPanel.tsx` — connection status, OAuth connect link, disconnect flow
- [x] `settings/SyncConfigPanel.tsx` — sync direction and object type configuration form
- [x] `settings/SettingsPage.tsx` — main entry point composing the panels
- [ ] Test settings page end-to-end against the OAuth Lambda once backend is running

---

## 4. HubSpot Project — CRM Card
- [ ] `cards/types.ts` — types for card data and state
- [ ] `cards/RecordSyncStatus.tsx` — shows sync status for the current CRM record (synced / not synced / error)
- [ ] `cards/RecordDetail.tsx` — displays key fields from the external system for the linked record
- [ ] `cards/NewCard.tsx` — rewrite stub: compose RecordSyncStatus + RecordDetail, handle loading/error/unconnected states
- [ ] Update `card-hsmeta.json` `objectTypes` to match integration's target objects

---

## 5. AWS — Terraform Infrastructure
- [ ] `aws/infra/backend.tf` — S3 remote state and DynamoDB lock table config
- [ ] `aws/infra/variables.tf` — all input variables with descriptions and defaults
- [ ] `aws/infra/outputs.tf` — Lambda ARN, table names, API Gateway URL
- [ ] `aws/infra/terraform.tfvars.example` — template for required variable values
- [ ] `aws/infra/modules/dynamodb/` — global PortalRegistry table + IAM wildcard policy for per-portal tables
- [ ] `aws/infra/modules/secrets/` — app-level secret placeholder + IAM policy for per-portal secret paths
- [ ] `aws/infra/modules/lambda/` — poller Lambda, EventBridge scheduler, IAM execution role
- [ ] `aws/infra/modules/cloudwatch/` — log group, custom metric alarms, dashboard
- [ ] `aws/infra/main.tf` — root module wiring all child modules together
- [ ] Run `terraform validate` and `terraform plan` against a dev AWS account

---

## 6. AWS — Shared Lambda Utilities (`aws/src/shared/`)
- [ ] `shared/logger.js` — structured JSON logger (level, integrationName, portalId, event, timestamp)
- [ ] `shared/secrets.js` — Secrets Manager read/write (app secrets, per-portal HubSpot tokens, per-portal external credentials)
- [ ] `shared/dynamodb.js` — full DynamoDB access layer: portal registry, table lifecycle, sync state, ID map, field map
- [ ] `shared/hubspot.js` — HubSpot CRM API client with automatic token refresh
- [ ] `shared/external.js` — external API client stub (pagination, rate-limit back-off, normalized change set)

---

## 7. AWS — OAuth Lambda (`aws/src/oauth/`)
- [ ] `oauth/package.json`
- [ ] `oauth/install.js` — build HubSpot OAuth authorization redirect URL with signed CSRF state JWT
- [ ] `oauth/callback.js` — token exchange, Secrets Manager write, per-portal DynamoDB table creation, field-map seeding, PortalRegistry write
- [ ] `oauth/uninstall.js` — verify HubSpot signature, credential deletion, per-portal table deletion, portal deactivation
- [ ] `oauth/index.js` — API Gateway route handler (GET /oauth/install, GET /oauth/callback, POST /oauth/uninstall)
- [ ] Configure API Gateway HTTP API in Terraform (`modules/lambda/`) and wire to OAuth Lambda

---

## 8. AWS — Poller Lambda (`aws/src/poller/`)
- [ ] `poller/package.json`
- [ ] `poller/mapper.js` — transform logic (`applyTransform(value, transformType) → value`)
- [ ] `poller/index.js` — full poll loop: load portals → per portal/objectType → fetch changes → upsert HubSpot → update sync state → emit metrics
- [ ] End-to-end test: install app on test portal, confirm poller picks it up and syncs on schedule

---

## 9. AWS — Webhooks Lambda (`aws/src/webhooks/`)
- [ ] `webhooks/package.json`
- [ ] `webhooks/hubspot.js` — signature verification, batch event processing, idempotent record handler
- [ ] `webhooks/external.js` — external webhook receiver stub (auth method is integration-specific)
- [ ] `webhooks/index.js` — API Gateway route handler (POST /webhooks/hubspot, POST /webhooks/external)
- [ ] Configure API Gateway HTTP API in Terraform and wire to Webhooks Lambda

---

## 10. Developer Tooling
- [ ] `deploy.sh` — build script: npm install + zip each Lambda + upload artifact to S3 + trigger `terraform apply`
- [ ] Update `.gitignore` — add `terraform.tfvars`, `*.zip`, `node_modules/`, `.terraform/`, `local.json`
- [ ] `aws/infra/terraform.tfvars.example` — safe-to-commit template showing all required variables
- [ ] `hubspot/local.json.example` — proxy config template for local development against local backend

---

## 11. End-to-End Validation
- [ ] Install scaffold app on a test HubSpot portal via OAuth
- [ ] Confirm per-portal DynamoDB tables are created at install
- [ ] Confirm poller Lambda runs on schedule and processes the test portal
- [ ] Confirm settings page loads, shows disconnected state, connect link, and connected state after OAuth
- [ ] Confirm CRM card loads on a contact record and displays sync status
- [ ] Uninstall app and confirm tables and secrets are cleaned up
- [ ] Run `hs project validate` on the HubSpot project

---

## 12. Scaffold Documentation
- [ ] Add a `GETTING_STARTED.md` at repo root — step-by-step from cloning the scaffold to first successful sync
- [ ] Document the two values every new integration must change: `config.ts` API URL and `app-hsmeta.json` scopes/URLs
- [ ] Document the `deploy.sh` workflow and required AWS permissions
- [ ] Document local development setup (`local.json` proxy + `CLIENT_SECRET` injection)
