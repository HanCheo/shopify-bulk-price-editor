#!/usr/bin/env bash
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "Usage: $0 <login | build-image [tag] | terraform-subcommand [args...]>" >&2
  exit 1
fi

: "${GCP_ACCOUNT:?Set GCP_ACCOUNT (personal Google account email, e.g. you@gmail.com)}"
: "${GCP_PROJECT:?Set GCP_PROJECT (personal GCP project ID)}"

export CLOUDSDK_CONFIG="${CLOUDSDK_CONFIG:-$HOME/.config/gcloud-personal-pricepulse}"
REGION="${REGION:-us-east4}"
SERVICE_NAME="${SERVICE_NAME:-takt}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ADC_FILE="${CLOUDSDK_CONFIG}/application_default_credentials.json"

echo "=== Takt Personal GCP Wrapper ==="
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
    TAG="${2:-latest}"
    IMAGE_URI="${REGION}-docker.pkg.dev/${GCP_PROJECT}/${SERVICE_NAME}/${SERVICE_NAME}:${TAG}"

    if ! gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" artifacts repositories describe "$SERVICE_NAME" --location="$REGION" >/dev/null 2>&1; then
      echo "Error: Artifact Registry repository '${SERVICE_NAME}' in '${REGION}' does not exist yet." >&2
      echo "Run './tf-personal.sh init && ./tf-personal.sh apply -target=google_artifact_registry_repository.docker' first." >&2
      exit 1
    fi

    gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" services enable cloudbuild.googleapis.com
    gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" builds submit "$REPO_ROOT" --tag "$IMAGE_URI"
    IMAGE_PATH="${REGION}-docker.pkg.dev/${GCP_PROJECT}/${SERVICE_NAME}/${SERVICE_NAME}"
    KEEP_DIGEST="$(gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" artifacts docker images describe "$IMAGE_URI" --format='value(image_summary.digest)' 2>/dev/null || true)"
    if [[ "$KEEP_DIGEST" == sha256:* ]]; then
      while IFS= read -r digest; do
        [[ -n "$digest" && "$digest" != "$KEEP_DIGEST" ]] || continue
        gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" artifacts docker images delete "${IMAGE_PATH}@${digest}" --delete-tags --quiet
      done < <(gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" artifacts docker images list "$IMAGE_PATH" --format='value(version)' 2>/dev/null | grep '^sha256:' || true)
    fi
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
