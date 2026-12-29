# Rytmel Terraform (`us-east4`, Personal GCP Account, `$0/mo` Start)

Flat Terraform stack for deploying Rytmel (`Rytmel: Bulk Price & Sale Sync`) to Google Cloud Run (`us-east4`, Tier 1 free tier) in personal GCP project `shopify-rytmel` (service `rytmel`) with **Google Cloud Firestore (`(default)`, Native mode, `us-east4`)** as the default `$0/mo` datastore, Secret Manager, Artifact Registry (retention capped at 1 latest version), and Cloud Scheduler (`*/5 * * * *`).

## Credential Isolation (Fail-Closed)
All commands go through `./tf-personal.sh` (and `./set-shopify-keys.sh` for Shopify credentials), which pin `CLOUDSDK_CONFIG="$HOME/.config/gcloud-personal-pricepulse"`, default to `GCP_ACCOUNT="05.hanch.it@gmail.com"` and `GCP_PROJECT="shopify-rytmel"`, and fail closed on `~/.config/gcloud`, non-personal accounts, non-`shopify-rytmel` projects, or owner-handle project IDs. Additionally, `variables.tf` validations and `terraform_data.personal_account_guard` in `main.tf` verify the project ID and `google_client_openid_userinfo.me.email == var.personal_gcp_account` before any resource change.

## Prerequisites
- Terraform `>= 1.6.0`
- Google Cloud CLI (`gcloud`)
- Personal GCP project with billing enabled (Cloud Run, Firestore free tier: 1 GiB storage / 50K reads / 20K writes / 20K deletes per day, Secret Manager, and Cloud Scheduler stay at `$0/mo` for low-traffic usage)
- Optional: External PostgreSQL connection string (`database_url`) only if you want PostgreSQL instead of Firestore

## Step-by-Step Deployment

### 1. Isolated Login (never touches `~/.config/gcloud`)
```sh
cd infra/terraform
export GCP_ACCOUNT="05.hanch.it@gmail.com"
export GCP_PROJECT="shopify-rytmel"

./tf-personal.sh login
```

### 2. Configure `terraform.tfvars`
```sh
cp terraform.tfvars.example terraform.tfvars
```
Fill in only `shopify_api_key`, `shopify_api_secret`, and `cron_secret` (`openssl rand -hex 32`). Leave `database_url` unset to run on the provisioned Firestore `(default)` database (`STORE_BACKEND=firestore` + TTL policy on `job_snapshots.expiresAt`). `container_image` defaults to `:latest`; keep `public_host = ""` so the server resolves its origin dynamically from incoming `Host` headers.

You can run `./set-shopify-keys.sh` to safely prompt for `shopify_api_key` and `shopify_api_secret` (hidden input, `chmod 600`).

### 3. Provision the Artifact Registry Repository First
```sh
./tf-personal.sh init && ./tf-personal.sh apply -target=google_artifact_registry_repository.docker
```

### 4. Build and Push the Container Image (`:latest`)
```sh
./tf-personal.sh build-image
```

### 5. Plan and Apply the Full Stack
```sh
./tf-personal.sh plan && ./tf-personal.sh apply
```

### 6. Configure Shopify Partners & Guardrails
Use the `service_url` Terraform output:
- **App URL:** `<service_url>`
- **Allowed redirection URL(s):** `<service_url>/api/auth/callback`
- **Shopify 2026 Expiring Offline Tokens:** Rytmel requests `expiring=1` on OAuth / token exchange and rotates `refresh_token` automatically before expiry.
- **Shopify 2026 IP Allowlist:** If you enable API IP allowlisting in Shopify Partners, allow Google Cloud's egress ASN (`AS15169` / `AS396982`) or route Cloud Run through a static Cloud NAT IP.
- **GCP Budget Alert Guardrail:** Create a `$5/mo` (or `$10/mo`) GCP Billing Budget alert on your personal project (`50%`, `90%`, `100%` email notifications) as a pay-as-you-go guardrail for Firestore and Cloud Run usage.

Update `shopify.app.toml` and run `shopify app deploy`.

## State & Secrets Note
- By default this stack uses **local state** (`$0/mo`). Because Terraform state stores secret values (`shopify_api_secret`, `cron_secret`, and optional `database_url`) in plaintext, `*.tfstate*` and `*.tfvars` are git-ignored. Never commit them.
- For remote state, uncomment the `backend "gcs"` block in `versions.tf`, point it to a personal GCS bucket with restricted IAM, and re-run `./tf-personal.sh init -migrate-state`.
