#!/usr/bin/env bash
# Give the Fly.io app the same Azure access the Container App has today, without any stored key.
# Run from the repo root, signed in with `az login` as an administrator of the INNOPRO tenant, after the
# Fly Machine and its static egress IP exist.
#
#   bash infra/fly_identity.sh            # show what would change (read-only)
#   bash infra/fly_identity.sh --apply    # make the changes (idempotent), except mail
#   bash infra/fly_identity.sh --apply --with-mail   # also let it read and send company mail (owner approval needed)
#
# Entra trusts one exact Fly subject, <org slug>:<app>:<machine name>. Deploys keep the machine name; if the
# machine is ever destroyed and recreated, rerun this script. It changes nothing used by innopro-api.
set -euo pipefail
export MSYS_NO_PATHCONV=1
FLY_APP="${FLY_APP:-innopro-web}"; NAME="${NAME:-innopro-fly}"
RG=rg-innopro-prod; PG=pg-innopro-3aenup; STORAGE=stinnopro3aenup; AI=ai-innopro-3aenup
GRAPH=https://graph.microsoft.com/v1.0
PY="${PYTHON:-python}"; APPLY="${1:-}"; MAIL="${2:-}"
run() { if [ "$APPLY" = "--apply" ]; then "$@"; else echo "  would run: $*"; fi; }

# Ask the machine itself which issuer and subject its tokens carry, instead of guessing their format.
read -r _ ISSUER SUBJECT < <(fly ssh console -a "$FLY_APP" -C "sh -c 'cd /srv && python -m app.fly_subject'" | tr -d '\r' | grep '^CLAIMS ')
case "${ISSUER:-}" in https://oidc.fly.io/*) ;; *) echo "could not read the machine identity"; exit 1;; esac
case "$SUBJECT" in *":$FLY_APP:"*) ;; *) echo "unexpected subject: $SUBJECT"; exit 1;; esac
EGRESS="${EGRESS_IP:?set EGRESS_IP to the static egress IPv4 shown by: fly ips list -a $FLY_APP}"
echo "fly issuer: $ISSUER   subject: $SUBJECT   egress: $EGRESS"

echo "1. app registration + service principal '$NAME' (no password)"
APPID=$(az ad app list --display-name "$NAME" --query "[?displayName=='$NAME'].appId | [0]" -o tsv | tr -d '\r')
if [ -z "$APPID" ]; then
  if [ "$APPLY" != "--apply" ]; then echo "  would create it, then steps 2-5 for it"; exit 0; fi
  APPID=$(az ad app create --display-name "$NAME" --sign-in-audience AzureADMyOrg --query appId -o tsv | tr -d '\r')
fi
SP=$(az ad sp list --filter "appId eq '$APPID'" --query "[0].id" -o tsv | tr -d '\r')
if [ -z "$SP" ] && [ "$APPLY" = "--apply" ]; then SP=$(az ad sp create --id "$APPID" --query id -o tsv | tr -d '\r'); fi

echo "2. trust this Fly machine"
FED=$(az ad app federated-credential list --id "$APPID" --query "[?name=='fly-machine'].subject | [0]" -o tsv | tr -d '\r')
PARAMS="{\"name\":\"fly-machine\",\"issuer\":\"$ISSUER\",\"subject\":\"$SUBJECT\",\"audiences\":[\"api://AzureADTokenExchange\"]}"
if [ -z "$FED" ]; then run az ad app federated-credential create --id "$APPID" --parameters "$PARAMS" -o none
elif [ "$FED" != "$SUBJECT" ]; then
  run az ad app federated-credential update --id "$APPID" --federated-credential-id fly-machine --parameters "$PARAMS" -o none
fi

echo "3. Azure roles: files and AI only"
ST_ID=$(az storage account show -n "$STORAGE" -g "$RG" --query id -o tsv | tr -d '\r')
AI_ID=$(az cognitiveservices account show -n "$AI" -g "$RG" --query id -o tsv | tr -d '\r')
grant() { run az role assignment create --assignee-object-id "$SP" --assignee-principal-type ServicePrincipal --role "$1" --scope "$2" -o none; }
grant "Storage Blob Data Contributor" "$ST_ID"
grant "Cognitive Services OpenAI User" "$AI_ID"

echo "4. Microsoft Graph mail roles (same two as innopro-api)"
if [ "$MAIL" = "--with-mail" ]; then
GSP=$(az ad sp show --id 00000003-0000-0000-c000-000000000000 --query id -o tsv | tr -d '\r')
HAVE=$(az rest --method get --url "$GRAPH/servicePrincipals/$SP/appRoleAssignments" --query "value[?resourceId=='$GSP'].appRoleId" -o tsv)
for r in Mail.ReadWrite Mail.Send; do
  id=$(az ad sp show --id "$GSP" --query "appRoles[?value=='$r' && contains(allowedMemberTypes, 'Application')].id | [0]" -o tsv | tr -d '\r')
  grep -q "$id" <<<"$HAVE" || run az rest --method post --url "$GRAPH/servicePrincipals/$SP/appRoleAssignments" \
    --headers "Content-Type=application/json" -o none \
    --body "{\"principalId\":\"$SP\",\"resourceId\":\"$GSP\",\"appRoleId\":\"$id\"}"
done
else echo "  skipped: add --with-mail once the company owner has approved it"; fi

echo "5. PostgreSQL: allow the egress IP, and let '$NAME' act with innopro-api's table rights"
SUB=$(az account show --query id -o tsv | tr -d '\r')
run az rest --method put -o none --headers "Content-Type=application/json" \
  --url "https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.DBforPostgreSQL/flexibleServers/$PG/firewallRules/FlyEgress?api-version=2024-08-01" \
  --body "{\"properties\":{\"startIpAddress\":\"$EGRESS\",\"endIpAddress\":\"$EGRESS\"}}"
ME=$(az ad signed-in-user show --query userPrincipalName -o tsv | tr -d '\r')
run "$PY" tools/grant_fly_identity.py --host "$PG.postgres.database.azure.com" --user "$ME" --principal-id "$SP"
echo "AZURE_CLIENT_ID for fly.toml: $APPID"
