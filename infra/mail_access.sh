#!/usr/bin/env bash
# Grant the workspace (container app managed identity) Microsoft Graph mail access — T-37.
# Run from the repo root, signed in with `az login` as a Global Administrator of the INNOPRO tenant,
# and ONLY after the company owner has approved it.
#
#   bash infra/mail_access.sh            # show what is granted now (read-only)
#   bash infra/mail_access.sh --apply    # add Mail.ReadWrite + Mail.Send application roles
#
# The workspace API itself limits each person to their own mailbox + the shared mailbox (app/mail.py).
# Exchange-side scoping to the company mailboxes is a second, optional layer: infra/mail_scope.ps1.
set -euo pipefail
export MSYS_NO_PATHCONV=1

RG="${RG:-rg-innopro-prod}"
APP="${APP:-innopro-api}"
GRAPH_APP_ID="00000003-0000-0000-c000-000000000000"
ROLES=("Mail.ReadWrite" "Mail.Send")

MI=$(az containerapp show -n "$APP" -g "$RG" --query identity.principalId -o tsv)
GRAPH_SP=$(az ad sp show --id "$GRAPH_APP_ID" --query id -o tsv)
echo "managed identity: $MI"

current() {
  az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$MI/appRoleAssignments" \
    --query "value[?resourceId=='$GRAPH_SP'].appRoleId" -o tsv
}
role_id() {
  az ad sp show --id "$GRAPH_APP_ID" --query "appRoles[?value=='$1' && contains(allowedMemberTypes, 'Application')].id | [0]" -o tsv
}

HAVE=$(current)
for r in "${ROLES[@]}"; do
  id=$(role_id "$r")
  if grep -q "$id" <<<"$HAVE"; then
    echo "KEEP  $r"
  elif [ "${1:-}" = "--apply" ]; then
    az rest --method post --url "https://graph.microsoft.com/v1.0/servicePrincipals/$MI/appRoleAssignments" \
      --headers "Content-Type=application/json" \
      --body "{\"principalId\":\"$MI\",\"resourceId\":\"$GRAPH_SP\",\"appRoleId\":\"$id\"}" -o none
    echo "ADDED $r"
  else
    echo "MISSING $r (run with --apply after approval)"
  fi
done
