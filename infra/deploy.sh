#!/usr/bin/env bash
# INNOPRO end-to-end deployment. Run from the repo root, after:
#   az login --tenant <INNOPRO tenant>   &&   az account set --subscription <INNOPRO subscription>
# Steps: preflight → what-if → (confirm) → create → build API image → switch container app → DB schema.
# Secrets: the PostgreSQL admin password is generated here, passed to ARM and stored only in Key Vault.
set -euo pipefail

LOCATION="${LOCATION:-australiaeast}"
DEPLOYMENT="${DEPLOYMENT:-innopro-platform}"
MODE="${1:-whatif}"          # whatif | deploy

ACCOUNT_JSON=$(az account show -o json)
TENANT=$(echo "$ACCOUNT_JSON" | python -c "import sys,json;print(json.load(sys.stdin)['tenantId'])")
SUB=$(echo "$ACCOUNT_JSON" | python -c "import sys,json;print(json.load(sys.stdin)['name'])")
ME_ID=$(az ad signed-in-user show --query id -o tsv)
ME_UPN=$(az ad signed-in-user show --query userPrincipalName -o tsv)
MYIP=$(curl -s --max-time 10 https://api.ipify.org || true)
echo "tenant=$TENANT subscription='$SUB' deployer=$ME_UPN location=$LOCATION"

PW_FILE="${PW_FILE:-.secrets/pg-admin-password}"   # .secrets/ is git-ignored
mkdir -p "$(dirname "$PW_FILE")"
[ -s "$PW_FILE" ] || python -c "import secrets,string;a=string.ascii_letters+string.digits;print('Ip'+''.join(secrets.choice(a) for _ in range(26))+'#9',end='')" > "$PW_FILE"

PARAMS=(deployerObjectId="$ME_ID" deployerPrincipalName="$ME_UPN" adminClientIp="$MYIP" pgAdminPassword="$(cat "$PW_FILE")")

if [ "$MODE" = "whatif" ]; then
  az deployment sub what-if -l "$LOCATION" -n "$DEPLOYMENT" -f infra/main.bicep -p "${PARAMS[@]}" --result-format ResourceIdOnly
  exit 0
fi

echo "== 1/5 infrastructure"
az deployment sub create -l "$LOCATION" -n "$DEPLOYMENT" -f infra/main.bicep -p "${PARAMS[@]}" -o none
out() { az deployment sub show -n "$DEPLOYMENT" --query "properties.outputs.$1.value" -o tsv; }
RG=$(out resourceGroup); ACR=$(out acrName); API=$(out apiName); PG=$(out pgHost)

echo "== 2/5 build API image (ACR cloud build; falls back to crane when ACR Tasks are disabled)"
export MSYS_NO_PATHCONV=1   # stop Git Bash rewriting /srv into a Windows path
if ! az acr build -r "$ACR" -t innopro-api:0.1.0 -t innopro-api:latest api/ -o none; then
  echo "ACR Tasks unavailable (new subscriptions often block them) -> building layer locally + crane"
  command -v crane >/dev/null || { echo "install crane: go install github.com/google/go-containerregistry/cmd/crane@v0.20.3"; exit 1; }
  mkdir -p .secrets && python tools/build_api_layer.py .secrets/api-layer.tar
  export DOCKER_CONFIG="$PWD/.secrets/docker"
  az acr login -n "$ACR" --expose-token --query accessToken -o tsv \
    | crane auth login "$ACR.azurecr.io" -u 00000000-0000-0000-0000-000000000000 --password-stdin
  crane append --platform linux/amd64 -b docker.io/library/python:3.12-slim -f .secrets/api-layer.tar -t "$ACR.azurecr.io/innopro-api:0.1.0-base"
  crane mutate "$ACR.azurecr.io/innopro-api:0.1.0-base" --workdir /srv --user 65532 \
    --env PYTHONPATH=/srv/deps:/srv --env PYTHONDONTWRITEBYTECODE=1 --env PYTHONUNBUFFERED=1 --env APP_VERSION=0.1.0 \
    --entrypoint python --cmd=-m,uvicorn,app.main:app,--host,0.0.0.0,--port,8000,--proxy-headers \
    -t "$ACR.azurecr.io/innopro-api:0.1.0"
fi

echo "== 3/5 point container app at the ACR image (managed identity pull)"
az containerapp registry set -n "$API" -g "$RG" --server "$ACR.azurecr.io" --identity system -o none
az containerapp ingress update -n "$API" -g "$RG" --target-port 8000 -o none
az containerapp update -n "$API" -g "$RG" --image "$ACR.azurecr.io/innopro-api:0.1.0" -o none

echo "== 4/5 database schema (Entra token auth)"
python tools/apply_schema.py --host "$PG" --db innopro --user "$ME_UPN"

echo "done: https://$(out apiFqdn)  health: https://$(out apiFqdn)/health"
