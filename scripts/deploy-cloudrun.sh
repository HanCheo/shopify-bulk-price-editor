#!/usr/bin/env bash
set -euo pipefail

REGION="${REGION:-us-east4}"
SCOPES="${SCOPES:-read_products,write_products,read_inventory,write_inventory,read_locations,read_markets,write_markets,read_discounts,write_discounts}"
# Default * * * * * suits Firestore or always-on Supabase Postgres.
# For Neon free tier (compute-hour auto-suspend), set SCHEDULER_CRON="*/15 * * * *".
SCHEDULER_CRON="${SCHEDULER_CRON:-* * * * *}"

: "${GCP_ACCOUNT:?Set GCP_ACCOUNT (personal Google account email, e.g. you@gmail.com)}"
: "${GCP_PROJECT:?Set GCP_PROJECT (personal GCP project ID)}"
: "${SHOPIFY_API_KEY:?Set SHOPIFY_API_KEY}"
: "${SHOPIFY_API_SECRET:?Set SHOPIFY_API_SECRET}"
: "${CRON_SECRET:?Set CRON_SECRET}"

MAX_INSTANCES="${MAX_INSTANCES:-3}"
CONCURRENCY="${CONCURRENCY:-80}"
TIMEOUT="${TIMEOUT:-300s}"
SHOPIFY_BILLING_TEST="${SHOPIFY_BILLING_TEST:-false}"

# Always pass explicit account/project flags so gcloud never uses global defaults.
GCLOUD_ARGS=(--account="$GCP_ACCOUNT" --project="$GCP_PROJECT")

echo "=== Deploying Inkbevel Bulk Editor (takt) to GCP Cloud Run ==="
echo "  GCP Account : ${GCP_ACCOUNT}"
echo "  GCP Project : ${GCP_PROJECT}"
echo "  Region      : ${REGION}"
echo "  Limits      : max-instances=${MAX_INSTANCES}, concurrency=${CONCURRENCY}, timeout=${TIMEOUT}"
echo "  Cron        : ${SCHEDULER_CRON}"
echo "========================================================="

ENV_VARS="^@^NODE_ENV=production@SCOPES=${SCOPES}@DISABLE_LOCAL_SCHEDULER=true@SHOPIFY_API_KEY=${SHOPIFY_API_KEY}@SHOPIFY_API_SECRET=${SHOPIFY_API_SECRET}@SHOPIFY_BILLING_TEST=${SHOPIFY_BILLING_TEST}@CRON_SECRET=${CRON_SECRET}"
if [[ -n "${DATABASE_URL:-}" ]]; then
  ENV_VARS="${ENV_VARS}@DATABASE_URL=${DATABASE_URL}"
else
  ENV_VARS="${ENV_VARS}@STORE_BACKEND=firestore@FIRESTORE_PROJECT_ID=${GCP_PROJECT}"
fi
if [[ -n "${SHOPIFY_APP_URL:-}" ]]; then
  ENV_VARS="${ENV_VARS}@SHOPIFY_APP_URL=${SHOPIFY_APP_URL}"
elif [[ -n "${HOST:-}" ]]; then
  ENV_VARS="${ENV_VARS}@HOST=${HOST}"
fi

gcloud "${GCLOUD_ARGS[@]}" run deploy takt \
  --source . \
  --region "$REGION" \
  --min-instances=0 \
  --max-instances="$MAX_INSTANCES" \
  --concurrency="$CONCURRENCY" \
  --timeout="$TIMEOUT" \
  --cpu=1 \
  --memory=512Mi \
  --allow-unauthenticated \
  --set-env-vars "$ENV_VARS"

SERVICE_URL="$(gcloud "${GCLOUD_ARGS[@]}" run services describe takt --region "$REGION" --format='value(status.url)')"

echo "Scheduler command:"
echo "  gcloud --account=\"$GCP_ACCOUNT\" --project=\"$GCP_PROJECT\" scheduler jobs create http takt-sale-tick --location=\"$REGION\" --schedule=\"$SCHEDULER_CRON\" --uri=\"${SERVICE_URL}/api/cron/tick\" --http-method=POST --headers=\"X-Cron-Secret=\\\$CRON_SECRET\""

if gcloud "${GCLOUD_ARGS[@]}" scheduler jobs describe takt-sale-tick --location="$REGION" >/dev/null 2>&1; then
  gcloud "${GCLOUD_ARGS[@]}" scheduler jobs update http takt-sale-tick \
    --location="$REGION" \
    --schedule="$SCHEDULER_CRON" \
    --uri="${SERVICE_URL}/api/cron/tick" \
    --http-method=POST \
    --update-headers="X-Cron-Secret=${CRON_SECRET}"
else
  gcloud "${GCLOUD_ARGS[@]}" scheduler jobs create http takt-sale-tick \
    --location="$REGION" \
    --schedule="$SCHEDULER_CRON" \
    --uri="${SERVICE_URL}/api/cron/tick" \
    --http-method=POST \
    --headers="X-Cron-Secret=${CRON_SECRET}"
fi

echo "Deployed: ${SERVICE_URL}"
