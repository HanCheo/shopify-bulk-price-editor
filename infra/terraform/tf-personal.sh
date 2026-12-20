#!/usr/bin/env bash
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "Usage: $0 <login | build-image [tag] | terraform-subcommand [args...]>" >&2
  exit 1
fi

: "${GCP_ACCOUNT:?Set GCP_ACCOUNT (personal Google account email, e.g. you@gmail.com)}"
: "${GCP_PROJECT:?Set GCP_PROJECT (personal GCP project ID)}"

export CLOUDSDK_CONFIG="${HOME}/.config/gcloud-personal-pricepulse"
REGION="${REGION:-us-east4}"
SERVICE_NAME="${SERVICE_NAME:-pricepulse}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ADC_FILE="${CLOUDSDK_CONFIG}/application_default_credentials.json"

echo "=== PricePulse Personal GCP Wrapper ==="
echo "  GCP_ACCOUNT     : ${GCP_ACCOUNT}"
echo "  GCP_PROJECT     : ${GCP_PROJECT}"
echo "  CLOUDSDK_CONFIG : ${CLOUDSDK_CONFIG}"
echo "======================================="

verify_isolated_account() {
  local active_account
  active_account="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null | head -n 1 || true)"
  if [[ -z "$active_account" ]]; then
    echo "Error: No active account in isolated config ($CLOUDSDK_CONFIG). Run '$0 login' first." >&2
    exit 1
  fi
  if [[ "$(printf '%s' "$active_account" | tr '[:upper:]' '[:lower:]')" != "$(printf '%s' "$GCP_ACCOUNT" | tr '[:upper:]' '[:lower:]')" ]]; then
    echo "Error: Active account '$active_account' in $CLOUDSDK_CONFIG does not match GCP_ACCOUNT '$GCP_ACCOUNT'." >&2
    exit 1
  fi
}

case "$1" in
  login)
    mkdir -p "$CLOUDSDK_CONFIG"
    gcloud auth login "$GCP_ACCOUNT"
    gcloud config set account "$GCP_ACCOUNT"
    gcloud config set project "$GCP_PROJECT"
    gcloud auth application-default login --project="$GCP_PROJECT"
    echo "Isolated credentials stored in ${CLOUDSDK_CONFIG}"
    ;;

  build-image)
    verify_isolated_account
    TAG="${2:-$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || date -u +%Y%m%d%H%M%S)}"
    IMAGE_URI="${REGION}-docker.pkg.dev/${GCP_PROJECT}/${SERVICE_NAME}/${SERVICE_NAME}:${TAG}"

    gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" services enable \
      artifactregistry.googleapis.com \
      cloudbuild.googleapis.com

    if ! gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" artifacts repositories describe "$SERVICE_NAME" --location="$REGION" >/dev/null 2>&1; then
      gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" artifacts repositories create "$SERVICE_NAME" \
        --repository-format=docker \
        --location="$REGION" \
        --description="PricePulse container images"
    fi

    gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" builds submit "$REPO_ROOT" --tag "$IMAGE_URI"
    echo "IMAGE_URI=${IMAGE_URI}"
    ;;

  *)
    verify_isolated_account
    if [[ ! -f "$ADC_FILE" ]]; then
      echo "Error: Missing isolated ADC file ($ADC_FILE). Run '$0 login' first." >&2
      exit 1
    fi

    export GOOGLE_APPLICATION_CREDENTIALS="$ADC_FILE"
    export TF_VAR_project_id="$GCP_PROJECT"
    export TF_VAR_personal_gcp_account="$GCP_ACCOUNT"

    [[ -f "${PWD}/versions.tf" ]] || cd "$SCRIPT_DIR"
    exec terraform "$@"
    ;;
esac
