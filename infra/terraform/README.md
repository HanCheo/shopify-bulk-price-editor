# Takt Terraform (`us-east4`, Personal GCP Account, `$0/mo` Start)

Flat Terraform stack for deploying Takt (`Takt: Bulk Price & Sale Sync`) to Google Cloud Run (`us-east4`, Tier 1 free tier) with Secret Manager, Artifact Registry (retention capped at 2 recent versions), and Cloud Scheduler (`*/5 * * * *` for Supabase or `*/15 * * * *` for Neon free tier).

## Credential Isolation (Fail-Closed)
All commands go through `./tf-personal.sh`, which pins `CLOUDSDK_CONFIG="$HOME/.config/gcloud-personal-pricepulse"` so your global `~/.config/gcloud` is never read or modified. Additionally, `terraform_data.personal_account_guard` in `main.tf` verifies `google_client_openid_userinfo.me.email == var.personal_gcp_account` before any resource change.

## Prerequisites
- Terraform `>= 1.6.0`
- Google Cloud CLI (`gcloud`)
- Personal GCP project with billing enabled (stays within Cloud Run / Secret Manager / Cloud Scheduler free tiers for low-traffic usage)
- Free PostgreSQL database in `us-east-1` (Supabase or Neon)

## Step-by-Step Deployment

### 1. Isolated Login (never touches `~/.config/gcloud`)
```sh
cd infra/terraform
export GCP_ACCOUNT="you@gmail.com"
export GCP_PROJECT="your-personal-gcp-project"

./tf-personal.sh login
```

### 2. Configure `terraform.tfvars`
```sh
cp terraform.tfvars.example terraform.tfvars
```
Fill in the 4 required values: `shopify_api_key`, `shopify_api_secret`, `database_url`, and `cron_secret` (`openssl rand -hex 32`). `container_image` is optional and defaults to `:latest`; keep `public_host = ""` so the server resolves its origin dynamically from incoming `Host` headers.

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

### 6. Configure Shopify Partners URLs
Use the `service_url` Terraform output:
- **App URL:** `<service_url>`
- **Allowed redirection URL(s):** `<service_url>/api/auth/callback`

Update `shopify.app.toml` and run `shopify app deploy`.

## State & Secrets Note
- By default this stack uses **local state** (`$0/mo`). Because Terraform state stores secret values (`shopify_api_secret`, `database_url`, `cron_secret`) in plaintext, `*.tfstate*` and `*.tfvars` are git-ignored. Never commit them.
- For remote state, uncomment the `backend "gcs"` block in `versions.tf`, point it to a personal GCS bucket with restricted IAM, and re-run `./tf-personal.sh init -migrate-state`.
