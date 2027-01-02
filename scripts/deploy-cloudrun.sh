#!/usr/bin/env bash
set -euo pipefail

REGION="${REGION:-us-east4}"
SERVICE_NAME="${SERVICE_NAME:-takt}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
SCOPES="${SCOPES:-read_products,write_products,read_inventory,write_inventory,read_locations,read_markets,write_markets,read_discounts,write_discounts,read_locales}"

GCLOUD_ACCOUNT="${GCLOUD_ACCOUNT:-${GCP_ACCOUNT:-}}"
: "${GCLOUD_ACCOUNT:?Set GCLOUD_ACCOUNT (personal Google account email, e.g. you@gmail.com)}"
: "${GCP_PROJECT:?Set GCP_PROJECT (personal GCP project ID)}"
: "${SHOPIFY_API_KEY:?Set SHOPIFY_API_KEY}"

# Fail closed if plaintext secrets are supplied; bind Secret Manager secrets matching infra/terraform/main.tf instead.
if [[ -n "${SHOPIFY_API_SECRET:-}" || -n "${CRON_SECRET:-}" || -n "${DATABASE_URL:-}" ]]; then
  echo "Error: Refusing plaintext SHOPIFY_API_SECRET, CRON_SECRET, or DATABASE_URL in CLI args." >&2
  echo "Store secrets in GCP Secret Manager (via infra/terraform/tf-personal.sh) and bind via SHOPIFY_API_SECRET_NAME / CRON_SECRET_NAME / DATABASE_URL_SECRET_NAME." >&2
  exit 1
fi

export CLOUDSDK_CONFIG="${CLOUDSDK_CONFIG:-$HOME/.config/gcloud-personal-pricepulse}"
DEFAULT_GCLOUD_CONFIG="${HOME}/.config/gcloud"
if [[ "${CLOUDSDK_CONFIG%/}" == "${DEFAULT_GCLOUD_CONFIG%/}" ]]; then
  echo "Error: Refusing to use default global ~/.config/gcloud; set an isolated CLOUDSDK_CONFIG." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

MAX_INSTANCES="${MAX_INSTANCES:-3}"
CONCURRENCY="${CONCURRENCY:-80}"
TIMEOUT="${TIMEOUT:-300s}"
SHOPIFY_BILLING_TEST="${SHOPIFY_BILLING_TEST:-false}"
RUNTIME_SA="${RUNTIME_SA:-${SERVICE_NAME}-run@${GCP_PROJECT}.iam.gserviceaccount.com}"

SHOPIFY_API_SECRET_NAME="${SHOPIFY_API_SECRET_NAME:-${SERVICE_NAME}-shopify-api-secret}"
CRON_SECRET_NAME="${CRON_SECRET_NAME:-${SERVICE_NAME}-cron-secret}"
DATABASE_URL_SECRET_NAME="${DATABASE_URL_SECRET_NAME:-}"

# Always pass explicit account/project flags alongside isolated CLOUDSDK_CONFIG.
GCLOUD_ARGS=(--account="$GCLOUD_ACCOUNT" --project="$GCP_PROJECT")

verify_isolated_account() {
  local active_account
  active_account="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null | head -n 1 || true)"
  if [[ -z "$active_account" ]]; then
    echo "Error: No active account in isolated config ($CLOUDSDK_CONFIG). Run './infra/terraform/tf-personal.sh login' first." >&2
    exit 1
  fi
  if [[ "$(printf '%s' "$active_account" | tr '[:upper:]' '[:lower:]')" != "$(printf '%s' "$GCLOUD_ACCOUNT" | tr '[:upper:]' '[:lower:]')" ]]; then
    echo "Error: Active account '$active_account' in $CLOUDSDK_CONFIG does not match GCLOUD_ACCOUNT '$GCLOUD_ACCOUNT'." >&2
    exit 1
  fi
}

verify_secret_exists() {
  local secret_name="$1"
  if ! gcloud "${GCLOUD_ARGS[@]}" secrets describe "$secret_name" >/dev/null 2>&1; then
    echo "Error: Secret Manager secret '${secret_name}' not found in project '${GCP_PROJECT}'." >&2
    echo "Provision secrets and IAM bindings with './infra/terraform/tf-personal.sh apply' first." >&2
    exit 1
  fi
}

verify_isolated_account
verify_secret_exists "$SHOPIFY_API_SECRET_NAME"
verify_secret_exists "$CRON_SECRET_NAME"
if [[ -n "$DATABASE_URL_SECRET_NAME" ]]; then
  verify_secret_exists "$DATABASE_URL_SECRET_NAME"
fi

if ! gcloud "${GCLOUD_ARGS[@]}" artifacts repositories describe "$SERVICE_NAME" --location="$REGION" >/dev/null 2>&1; then
  echo "Error: Artifact Registry repository '${SERVICE_NAME}' in '${REGION}' does not exist." >&2
  echo "Provision it via './infra/terraform/tf-personal.sh apply -target=google_artifact_registry_repository.docker' first." >&2
  exit 1
fi

echo "=== Deploying Inkbevel Bulk Editor (${SERVICE_NAME}) to GCP Cloud Run ==="
echo "  GCLOUD_ACCOUNT  : ${GCLOUD_ACCOUNT}"
echo "  GCP_PROJECT     : ${GCP_PROJECT}"
echo "  CLOUDSDK_CONFIG : ${CLOUDSDK_CONFIG}"
echo "  Region          : ${REGION}"
echo "  Limits          : max-instances=${MAX_INSTANCES}, concurrency=${CONCURRENCY}, timeout=${TIMEOUT}"
echo "========================================================================="

IMAGE_PATH="${REGION}-docker.pkg.dev/${GCP_PROJECT}/${SERVICE_NAME}/${SERVICE_NAME}"
IMAGE_URI="${IMAGE_PATH}:${IMAGE_TAG}"

gcloud "${GCLOUD_ARGS[@]}" builds submit "$REPO_ROOT" --tag "$IMAGE_URI"

# Use ^|^ delimiter so commas in SCOPES and '@' in URLs never collide with gcloud dict parsing.
ENV_VARS="^|^NODE_ENV=production|SCOPES=${SCOPES}|DISABLE_LOCAL_SCHEDULER=true|SHOPIFY_API_KEY=${SHOPIFY_API_KEY}|SHOPIFY_BILLING_TEST=${SHOPIFY_BILLING_TEST}"
SECRETS="SHOPIFY_API_SECRET=${SHOPIFY_API_SECRET_NAME}:latest,CRON_SECRET=${CRON_SECRET_NAME}:latest"

if [[ -n "$DATABASE_URL_SECRET_NAME" ]]; then
  SECRETS="${SECRETS},DATABASE_URL=${DATABASE_URL_SECRET_NAME}:latest"
else
  ENV_VARS="${ENV_VARS}|STORE_BACKEND=firestore|FIRESTORE_PROJECT_ID=${GCP_PROJECT}"
fi

if [[ -n "${SHOPIFY_APP_URL:-}" ]]; then
  ENV_VARS="${ENV_VARS}|SHOPIFY_APP_URL=${SHOPIFY_APP_URL}"
elif [[ -n "${HOST:-}" ]]; then
  ENV_VARS="${ENV_VARS}|HOST=${HOST}"
fi

gcloud "${GCLOUD_ARGS[@]}" run deploy "$SERVICE_NAME" \
  --image "$IMAGE_URI" \
  --region "$REGION" \
  --service-account "$RUNTIME_SA" \
  --min-instances=0 \
  --max-instances="$MAX_INSTANCES" \
  --concurrency="$CONCURRENCY" \
  --timeout="$TIMEOUT" \
  --cpu=1 \
  --memory=512Mi \
  --allow-unauthenticated \
  --no-default-url \
  --set-env-vars "$ENV_VARS" \
  --set-secrets "$SECRETS"

# Keep only the newly deployed digest in Artifact Registry.
KEEP_DIGEST="$(gcloud "${GCLOUD_ARGS[@]}" artifacts docker images describe "$IMAGE_URI" --format='value(image_summary.digest)' 2>/dev/null || true)"
if [[ "$KEEP_DIGEST" == sha256:* ]]; then
  while IFS= read -r digest; do
    [[ -n "$digest" && "$digest" != "$KEEP_DIGEST" ]] || continue
    gcloud "${GCLOUD_ARGS[@]}" artifacts docker images delete "${IMAGE_PATH}@${digest}" --delete-tags --quiet
  done < <(gcloud "${GCLOUD_ARGS[@]}" artifacts docker images list "$IMAGE_PATH" --format='value(version)' 2>/dev/null | grep '^sha256:' || true)
fi

echo "Deployed ${SERVICE_NAME} (${IMAGE_URI}) with --no-default-url."
echo "Note: Cloud Scheduler (${SERVICE_NAME}-sale-tick) and Secret Manager values are managed via infra/terraform/tf-personal.sh so secrets are never passed in CLI args."
