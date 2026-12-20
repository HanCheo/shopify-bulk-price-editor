#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TFVARS_FILE="${TFVARS_FILE:-${SCRIPT_DIR}/terraform.tfvars}"

cleanup() {
  unset SHOPIFY_API_KEY SHOPIFY_API_SECRET
}
trap cleanup EXIT

if [[ ! -f "$TFVARS_FILE" ]]; then
  (
    umask 077
    cp "${SCRIPT_DIR}/terraform.tfvars.example" "$TFVARS_FILE"
  )
fi

IFS= read -r -p "Shopify Client ID (shopify_api_key): " SHOPIFY_API_KEY
IFS= read -r -s -p "Shopify Client Secret (shopify_api_secret, input hidden): " SHOPIFY_API_SECRET
echo ""

SHOPIFY_API_KEY="$SHOPIFY_API_KEY" \
SHOPIFY_API_SECRET="$SHOPIFY_API_SECRET" \
TFVARS_FILE="$TFVARS_FILE" \
python3 - <<'PY'
import os
import re
import secrets
import sys


def clean(name: str) -> str:
    val = os.environ.get(name, "").strip(" \t\r\n")
    if not val:
        sys.stderr.write(f"Error: {name} must not be empty.\n")
        sys.exit(1)
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in val):
        sys.stderr.write(f"Error: {name} must not contain control characters.\n")
        sys.exit(1)
    return val


def hcl_escape(val: str) -> str:
    return (
        val.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("${", "$${")
        .replace("%{", "%%{")
    )


api_key = clean("SHOPIFY_API_KEY")
api_secret = clean("SHOPIFY_API_SECRET")
tfvars_path = os.environ["TFVARS_FILE"]

values = {
    "shopify_api_key": hcl_escape(api_key),
    "shopify_api_secret": hcl_escape(api_secret),
}

with open(tfvars_path, "r", encoding="utf-8") as f:
    lines = f.readlines()

pattern = re.compile(r"^(\s*)(shopify_api_key|shopify_api_secret)(\s*=\s*).*$")
found = set()
out_lines = []

for line in lines:
    eol = "\r\n" if line.endswith("\r\n") else ("\n" if line.endswith("\n") else "")
    body = line[: -len(eol)] if eol else line
    m = pattern.match(body)
    if m:
        key = m.group(2)
        found.add(key)
        out_lines.append(f'{m.group(1)}{key}{m.group(3)}"{values[key]}"{eol}')
    else:
        out_lines.append(line)

missing = [k for k in ("shopify_api_key", "shopify_api_secret") if k not in found]
if missing:
    if out_lines and not out_lines[-1].endswith("\n"):
        out_lines[-1] += "\n"
    if out_lines and out_lines[-1].strip():
        out_lines.append("\n")
    pad = max(len(k) for k in missing) if len(missing) > 1 else 0
    for k in missing:
        spaces = " " * (pad - len(k) + 1) if pad else " "
        out_lines.append(f'{k}{spaces}= "{values[k]}"\n')

updated = "".join(out_lines)
target_dir = os.path.dirname(os.path.abspath(tfvars_path))
tmp_path = os.path.join(
    target_dir,
    f".{os.path.basename(tfvars_path)}.{os.getpid()}.{secrets.token_hex(6)}.tmp",
)

fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
        f.write(updated)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp_path, tfvars_path)
except BaseException:
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    raise

print(
    f"Updated {tfvars_path} (chmod 600; "
    f"shopify_api_key: {len(api_key)} chars, "
    f"shopify_api_secret: {len(api_secret)} chars)"
)
PY

unset SHOPIFY_API_KEY SHOPIFY_API_SECRET
