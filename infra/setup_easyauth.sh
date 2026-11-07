#!/usr/bin/env bash
# One-time: single-tenant Entra app + "Staff" app role (assignment required) + Container Apps built-in auth.
# Idempotent. The client secret goes straight into the Container App secret store; it is never printed.
set -uo pipefail
TID=bf5f2794-5955-495d-8355-7642cfd3b112; RG=rg-innopro-prod; APP=innopro-api; NAME="INNOPRO Workspace"
FQDN=$(az containerapp show -n $APP -g $RG --query properties.configuration.ingress.fqdn -o tsv)
# Who gets the Staff role: .secrets/staff-users.txt (not committed); see infra/staff_access.sh to change it later.
mapfile -t STAFF_USERS < <(grep -vE '^\s*(#|$)' "${STAFF_USERS_FILE:-.secrets/staff-users.txt}" 2>/dev/null | tr -d '\r')
ROLE_ID=7d3f5e6a-1c2b-4f8e-9a01-5f0e1a2b3c4d     # fixed id for the "Staff" app role
ROLES_JSON=$(mktemp); cat > "$ROLES_JSON" <<J
[{"allowedMemberTypes":["User"],"description":"INNOPRO staff: may use /admin and the workspace API","displayName":"Staff","isEnabled":true,"id":"$ROLE_ID","value":"Staff"}]
J
APPID=$(az ad app list --display-name "$NAME" --query "[0].appId" -o tsv)
URIS=("https://$FQDN/.auth/login/aad/callback" "https://www.innopro.co.nz/.auth/login/aad/callback" "https://innopro.co.nz/.auth/login/aad/callback")
if [ -z "$APPID" ]; then
  APPID=$(az ad app create --display-name "$NAME" --sign-in-audience AzureADMyOrg --web-redirect-uris "${URIS[@]}" \
          --enable-id-token-issuance true --app-roles @"$ROLES_JSON" --query appId -o tsv)
  echo "created app registration appId=$APPID"
else
  az ad app update --id "$APPID" --web-redirect-uris "${URIS[@]}" --enable-id-token-issuance true --app-roles @"$ROLES_JSON"
  echo "updated app registration appId=$APPID"
fi
rm -f "$ROLES_JSON"
SPID=$(az ad sp show --id "$APPID" --query id -o tsv 2>/dev/null || az ad sp create --id "$APPID" --query id -o tsv)
az ad sp update --id "$APPID" --set appRoleAssignmentRequired=true -o none && echo "assignment required: true"
for u in "${STAFF_USERS[@]}"; do
  OID=$(az ad user show --id "$u" --query id -o tsv 2>/dev/null)
  if [ -z "$OID" ]; then echo "user $u not found in tenant - skipped"; continue; fi
  HAS=$(az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$SPID/appRoleAssignedTo" \
        --query "length(value[?principalId=='$OID' && appRoleId=='$ROLE_ID'])" -o tsv)
  if [ "$HAS" = "0" ]; then
    az rest --method post --url "https://graph.microsoft.com/v1.0/servicePrincipals/$SPID/appRoleAssignedTo" \
      --body "{\"principalId\":\"$OID\",\"resourceId\":\"$SPID\",\"appRoleId\":\"$ROLE_ID\"}" -o none && echo "assigned Staff to $u"
  else echo "Staff already assigned to $u"; fi
done
SECRET=$(az ad app credential reset --id "$APPID" --display-name easyauth --years 2 --query password -o tsv 2>/dev/null)
az containerapp auth microsoft update -n $APP -g $RG --client-id "$APPID" --client-secret "$SECRET" --tenant-id "$TID" --yes -o none \
  && echo "easy auth microsoft provider configured (issuer pinned to tenant $TID)"
unset SECRET
az containerapp auth update -n $APP -g $RG --enabled true --unauthenticated-client-action AllowAnonymous -o none && echo "auth enabled, anonymous allowed (app enforces /admin and /api)"
az containerapp update -n $APP -g $RG --set-env-vars AUTH_MODE=easyauth STAFF_ROLE=Staff ALLOWED_TENANT_ID=$TID -o none && echo "app env: AUTH_MODE=easyauth"
