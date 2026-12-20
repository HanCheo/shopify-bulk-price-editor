#!/usr/bin/env bash
set -euo pipefail

REGION="${REGION:-us-east4}"
SCOPES="${SCOPES:-read_products,write_products}"
# Default */5 * * * * suits always-on Supabase free Postgres.
# For Neon free tier (compute-hour auto-suspend), set SCHEDULER_CRON="*/15 * * * *".
SCHEDULER_CRON="${SCHEDULER_CRON:-*/5 * * * *}"

: "${SHOPIFY_API_KEY:?Set SHOPIFY_API_KEY}"
: "${SHOPIFY_API_SECRET:?Set SHOPIFY_API_SECRET}"
: "${DATABASE_URL:?Set DATABASE_URL (Supabase or Neon us-east-1 connection string)}"
: "${CRON_SECRET:?Set CRON_SECRET}"

ENV_VARS="^@^NODE_ENV=production@SCOPES=${SCOPES}@DISABLE_LOCAL_SCHEDULER=true@SHOPIFY_API_KEY=${SHOPIFY_API_KEY}@SHOPIFY_API_SECRET=${SHOPIFY_API_SECRET}@DATABASE_URL=${DATABASE_URL}@CRON_SECRET=${CRON_SECRET}"
if [[ -n "${HOST:-}" ]]; then
  ENV_VARS="${ENV_VARS}@HOST=${HOST}"
fi

gcloud run deploy pricepulse \
  --source . \
  --region "$REGION" \
  --min-instances=0 \
  --max-instances=3 \
  --cpu=1 \
  --memory=512Mi \
  --allow-unauthenticated \
  --set-env-vars "$ENV_VARS"

SERVICE_URL="$(gcloud run services describe pricepulse --region "$REGION" --format='value(status.url)')"

if [[ -z "${HOST:-}" ]]; then
  gcloud run services update pricepulse \
    --region "$REGION" \
    --update-env-vars "HOST=${SERVICE_URL}"
fi

echo "Scheduler command:"
echo "  gcloud scheduler jobs create http pricepulse-sale-tick --location=\"$REGION\" --schedule=\"$SCHEDULER_CRON\" --uri=\"${SERVICE_URL}/api/cron/tick\" --http-method=POST --headers=\"X-Cron-Secret=\\\$CRON_SECRET\""

if gcloud scheduler jobs describe pricepulse-sale-tick --location="$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http pricepulse-sale-tick \
    --location="$REGION" \
    --schedule="$SCHEDULER_CRON" \
    --uri="${SERVICE_URL}/api/cron/tick" \
    --http-method=POST \
    --update-headers="X-Cron-Secret=${CRON_SECRET}"
else
  gcloud scheduler jobs create http pricepulse-sale-tick \
    --location="$REGION" \
    --schedule="$SCHEDULER_CRON" \
    --uri="${SERVICE_URL}/api/cron/tick" \
    --http-method=POST \
    --headers="X-Cron-Secret=${CRON_SECRET}"
fi

echo "Deployed: ${SERVICE_URL}"
