#!/usr/bin/env bash
set -euo pipefail

REGION="${REGION:-us-east4}"
SCOPES="${SCOPES:-read_products,write_products,read_inventory,write_inventory,read_markets,write_markets,read_discounts,write_discounts}"
# Default * * * * * suits Firestore or always-on Supabase Postgres.
# For Neon free tier (compute-hour auto-suspend), set SCHEDULER_CRON="*/15 * * * *".
SCHEDULER_CRON="${SCHEDULER_CRON:-* * * * *}"

: "${GCP_ACCOUNT:?Set GCP_ACCOUNT (personal Google account email, e.g. you@gmail.com)}"
: "${GCP_PROJECT:?Set GCP_PROJECT (personal GCP project ID)}"
: "${SHOPIFY_API_KEY:?Set SHOPIFY_API_KEY}"
: "${SHOPIFY_API_SECRET:?Set SHOPIFY_API_SECRET}"
: "${DATABASE_URL:?Set DATABASE_URL (Supabase or Neon us-east-1 connection string)}"
: "${CRON_SECRET:?Set CRON_SECRET}"

# Always pass explicit account/project flags so gcloud never uses global defaults.
GCLOUD_ARGS=(--account="$GCP_ACCOUNT" --project="$GCP_PROJECT")

echo "=== Deploying Takt to GCP Cloud Run ==="
echo "  GCP Account : ${GCP_ACCOUNT}"
echo "  GCP Project : ${GCP_PROJECT}"
echo "  Region      : ${REGION}"
echo "  Cron        : ${SCHEDULER_CRON}"
echo "=============================================="

ENV_VARS="^@^NODE_ENV=production@SCOPES=${SCOPES}@DISABLE_LOCAL_SCHEDULER=true@SHOPIFY_API_KEY=${SHOPIFY_API_KEY}@SHOPIFY_API_SECRET=${SHOPIFY_API_SECRET}@DATABASE_URL=${DATABASE_URL}@CRON_SECRET=${CRON_SECRET}"
if [[ -n "${HOST:-}" ]]; then
  ENV_VARS="${ENV_VARS}@HOST=${HOST}"
fi

gcloud "${GCLOUD_ARGS[@]}" run deploy takt \
  --source . \
  --region "$REGION" \
  --min-instances=0 \
  --max-instances=3 \
  --cpu=1 \
  --memory=512Mi \
  --allow-unauthenticated \
  --set-env-vars "$ENV_VARS"

SERVICE_URL="$(gcloud "${GCLOUD_ARGS[@]}" run services describe takt --region "$REGION" --format='value(status.url)')"

if [[ -z "${HOST:-}" ]]; then
  gcloud "${GCLOUD_ARGS[@]}" run services update takt \
    --region "$REGION" \
    --update-env-vars "HOST=${SERVICE_URL}"
fi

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
