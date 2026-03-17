# AWS Infrastructure Specs — Terraform

## Overview

This directory contains Terraform configuration that provisions all AWS resources required for the polling integration. One set of infrastructure serves all HubSpot portal installations for a given integration — multi-tenancy is handled at the application layer, not the infrastructure layer.

---

## Module Structure

```
infra/
├── specs.md              # This file
├── main.tf               # Root module — wires together all child modules
├── variables.tf          # Input variables (integration name, environment, etc.)
├── outputs.tf            # Output values (table names, secret ARNs, Lambda ARN)
├── terraform.tfvars      # Environment-specific variable values (gitignored)
├── backend.tf            # Remote state config (S3 + DynamoDB lock)
└── modules/
    ├── lambda/           # Poller Lambda function + EventBridge schedule
    ├── dynamodb/         # PortalRegistry, SyncState, IdMap tables
    ├── secrets/          # Secrets Manager base paths + app-level secret
    └── cloudwatch/       # Log groups, metric alarms, dashboard
```

---

## Input Variables (`variables.tf`)

| Variable | Type | Description |
|---|---|---|
| `integration_name` | string | Slug used in resource names and secret paths (e.g., `runsignup`) |
| `environment` | string | `dev`, `staging`, or `prod` |
| `aws_region` | string | AWS region to deploy into (e.g., `us-east-1`) |
| `poll_interval_minutes` | number | How often the poller runs; default `3` |
| `lambda_timeout_seconds` | number | Lambda timeout; default `300` (5 min) |
| `lambda_memory_mb` | number | Lambda memory allocation; default `256` |
| `alarm_sns_topic_arn` | string | SNS topic ARN for alarm notifications |
| `log_retention_days` | number | CloudWatch log group retention; default `30` |

---

## Modules

### `modules/lambda/`

Provisions:
- **Lambda function** — placeholder handler pointing to a zipped deployment artifact in S3
- **IAM execution role** — least-privilege policy granting:
  - `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `Scan` on the three integration tables
  - `secretsmanager:GetSecretValue`, `PutSecretValue` on `/integrations/{name}/*`
  - `cloudwatch:PutMetricData` on namespace `Integrations/{Name}`
  - `logs:CreateLogStream`, `logs:PutLogEvents` on the function's log group
- **EventBridge Scheduler** — `rate({poll_interval_minutes} minutes)` targeting the Lambda, with retry count set to `0` to prevent duplicate poll runs
- **Lambda reserved concurrency** — set to `1` to prevent overlapping executions

Key naming convention: `{integration_name}-{environment}-poller`

### `modules/dynamodb/`

Terraform provisions **only the global `PortalRegistry` table**. Per-portal tables are created and deleted at runtime by the OAuth Lambda — Terraform is not involved in their lifecycle.

**Global table provisioned by Terraform:**
- `{integration_name}-portal-registry`
  - PK: `portalId` (String)
  - Billing mode: `PAY_PER_REQUEST`
  - Point-in-time recovery: enabled
  - Deletion protection: enabled in `prod`
  - Tags: `integration`, `environment`

**Per-portal tables (created at install, deleted at uninstall by OAuth Lambda):**

For each `{objectType}` in the portal's `syncedObjectTypes`:
- `{integration_name}-{portalId}-{objectType}-sync-state`
- `{integration_name}-{portalId}-{objectType}-id-map`
- `{integration_name}-{portalId}-{objectType}-field-map`

All per-portal tables use `PAY_PER_REQUEST` billing and have point-in-time recovery enabled.

**IAM permissions granted to Lambda by this module:**
- `dynamodb:Scan` on the `PortalRegistry` table
- `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem` on `PortalRegistry`
- `dynamodb:CreateTable`, `DeleteTable` on tables matching `{integration_name}-*`
- `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Scan` on tables matching `{integration_name}-*`

This gives the Lambda the ability to provision and destroy per-portal tables without granting broad account-wide table access.

### `modules/secrets/`

Provisions:
- **App-level secret** — `/integrations/{name}/app` — empty placeholder, populated manually after provisioning
- **IAM policy document** — reusable policy that grants `GetSecretValue` on `/integrations/{name}/*`, attached to the Lambda role

Per-portal secrets (`/integrations/{name}/{portalId}/hubspot` and `/integrations/{name}/{portalId}/external`) are **not** created by Terraform — they are written at runtime during the OAuth install flow. Terraform only establishes the path namespace and IAM permissions.

### `modules/cloudwatch/`

Provisions:
- **Log group** — `/aws/lambda/{integration_name}-{environment}-poller` with configurable retention
- **Metric alarms** (all pointing to the SNS topic in `var.alarm_sns_topic_arn`):
  - `PollerErrors` — Lambda errors > 0 over 5 minutes
  - `PollerNotRunning` — missing `PollDuration` metric for > 10 minutes
  - `RecordsFailed` — `RecordsFailed` metric > 0 over 5 minutes
  - `HubSpotApiErrors` — > 10 errors over 15 minutes
- **CloudWatch dashboard** — one widget per key metric, filterable by `PortalId` dimension

---

## Remote State (`backend.tf`)

- State stored in S3: `s3://{org}-terraform-state/{integration_name}/{environment}/terraform.tfstate`
- State lock via DynamoDB table: `{org}-terraform-locks`
- Both the S3 bucket and lock table are pre-existing shared resources, not managed here

---

## Deployment Instructions

1. Set AWS credentials for the target account
2. Copy `terraform.tfvars.example` → `terraform.tfvars` and fill in values
3. `terraform init` — initializes backend and downloads providers
4. `terraform plan` — review the resource plan
5. `terraform apply` — provision resources
6. Manually populate the app-level secret in Secrets Manager:
   `/integrations/{name}/app` with `hubspotClientId`, `hubspotClientSecret`, and any app-level external API credentials
7. Deploy the Lambda artifact (see `aws/src/specs.md`)

---

## Environment Promotion

- `dev` and `staging` share the same AWS account, separated by resource name prefix
- `prod` is a separate AWS account
- Terraform workspaces are NOT used — separate `tfvars` files per environment with the same module code
