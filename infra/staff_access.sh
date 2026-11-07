#!/usr/bin/env bash
# Sync who holds the "Staff" app role on the INNOPRO Workspace app (= who can open /admin and call /api).
# The list lives outside the repo in .secrets/staff-users.txt (one sign-in address per line, # comments ok),
# so no personal addresses are committed. Idempotent.
#   bash infra/staff_access.sh            # show the plan only
#   bash infra/staff_access.sh --apply    # add missing assignments
#   bash infra/staff_access.sh --apply --prune   # also remove anyone not in the list
set -uo pipefail
NAME="INNOPRO Workspace"; ROLE_ID=7d3f5e6a-1c2b-4f8e-9a01-5f0e1a2b3c4d
LIST="${STAFF_USERS_FILE:-.secrets/staff-users.txt}"
APPLY=0; PRUNE=0
for a in "$@"; do case "$a" in --apply) APPLY=1;; --prune) PRUNE=1;; esac; done
[ -s "$LIST" ] || { echo "missing $LIST (one sign-in address per line)"; exit 1; }
mapfile -t WANT < <(grep -vE '^\s*(#|$)' "$LIST" | tr -d '\r' | awk '{print tolower($1)}')

APPID=$(az ad app list --display-name "$NAME" --query "[0].appId" -o tsv)
SPID=$(az ad sp show --id "$APPID" --query id -o tsv)
GRAPH="https://graph.microsoft.com/v1.0/servicePrincipals/$SPID/appRoleAssignedTo"

declare -A WANT_OID=()
for u in "${WANT[@]}"; do
  oid=$(az ad user show --id "$u" --query id -o tsv 2>/dev/null)
  if [ -z "$oid" ]; then echo "NOT FOUND  $u  (create the account in Microsoft 365 admin first)"; continue; fi
  WANT_OID[$oid]=$u
done

mapfile -t CURRENT < <(az rest --method get --url "$GRAPH" \
  --query "value[?appRoleId=='$ROLE_ID'].[principalId, id, principalDisplayName]" -o tsv)
declare -A HAVE=()
for row in "${CURRENT[@]}"; do
  IFS=$'\t' read -r pid aid pname <<<"$row"; HAVE[$pid]=$aid
  if [ -z "${WANT_OID[$pid]+x}" ]; then
    upn=$(az ad user show --id "$pid" --query userPrincipalName -o tsv 2>/dev/null)
    if [ $PRUNE = 1 ] && [ $APPLY = 1 ]; then
      az rest --method delete --url "$GRAPH/$aid" -o none && echo "REMOVED    $upn"
    else echo "EXTRA      $upn  (not in list; --apply --prune removes)"; fi
  else echo "KEEP       ${WANT_OID[$pid]}"; fi
done
for oid in "${!WANT_OID[@]}"; do
  [ -n "${HAVE[$oid]+x}" ] && continue
  if [ $APPLY = 1 ]; then
    az rest --method post --url "$GRAPH" -o none \
      --body "{\"principalId\":\"$oid\",\"resourceId\":\"$SPID\",\"appRoleId\":\"$ROLE_ID\"}" && echo "ADDED      ${WANT_OID[$oid]}"
  else echo "ADD        ${WANT_OID[$oid]}  (--apply adds)"; fi
done
