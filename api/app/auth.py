"""Who is calling?  Fail closed.

Sign-in is handled by Azure Container Apps built-in authentication ("Easy Auth"), configured with a
single-tenant Entra app registration in the INNOPRO tenant. Easy Auth runs in front of this app,
handles /.auth/login/aad, and injects the signed-in user as the x-ms-client-principal header.

This module trusts that header only when AUTH_MODE=easyauth (set on the Container App) and only when
its tenant claim equals ALLOWED_TENANT_ID and its roles include STAFF_ROLE (an app role assigned to
named users on the Enterprise app, with assignment required). With no AUTH_MODE every protected route
is rejected.

AUTH_MODE=oidc is for hosts without Easy Auth (Fly.io): app.oidc signs people in and only its own signed
session cookie counts. The x-ms-client-principal header is ignored there, because anyone could send it.
"""
from __future__ import annotations

import base64
import json
import os
from dataclasses import dataclass

from fastapi import HTTPException, Request

from . import oidc

TID_CLAIMS = ("http://schemas.microsoft.com/identity/claims/tenantid", "tid")
OID_CLAIMS = ("http://schemas.microsoft.com/identity/claims/objectidentifier", "oid")
ROLE_CLAIMS = ("roles", "http://schemas.microsoft.com/ws/2008/06/identity/claims/role")
NAME_CLAIMS = ("preferred_username", "name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn")
DISPLAY_CLAIMS = ("name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name")
EMAIL_CLAIMS = ("preferred_username", "email", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
                "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn")


@dataclass(frozen=True)
class Staff:
    user_id: str           # Entra object id: the identity every permission check uses
    name: str
    display_name: str = ""
    email: str = ""


def _claims(raw: str) -> tuple[dict[str, str], set[str]]:
    data = json.loads(base64.b64decode(raw))
    items = [c for c in data.get("claims", []) if isinstance(c, dict)]
    role_types = set(ROLE_CLAIMS) | {data.get("role_typ")}
    return {c.get("typ"): c.get("val") for c in items}, {c.get("val") for c in items if c.get("typ") in role_types}


def current_staff(request: Request) -> Staff | None:
    if oidc.enabled():
        s = oidc.session(request)
        return Staff(user_id=s["oid"], name=s["name"], display_name=s["display_name"], email=s["email"]) if s else None
    if os.getenv("AUTH_MODE") != "easyauth":
        return None
    raw = request.headers.get("x-ms-client-principal")
    tenant = os.getenv("ALLOWED_TENANT_ID")
    if not raw or not tenant or request.headers.get("x-ms-client-principal-idp") != "aad":
        return None
    try:
        claims, roles = _claims(raw)
    except (ValueError, json.JSONDecodeError, AttributeError):
        return None
    if next((claims[k] for k in TID_CLAIMS if k in claims), None) != tenant:
        return None
    if os.getenv("STAFF_ROLE", "Staff") not in roles:
        return None
    oid = next((claims[k] for k in OID_CLAIMS if k in claims), "")
    name = next((claims[k] for k in NAME_CLAIMS if k in claims), "")
    if not oid:
        return None
    display = next((claims[k] for k in DISPLAY_CLAIMS if claims.get(k)), "") or name
    email = next((claims[k] for k in EMAIL_CLAIMS if claims.get(k) and "@" in claims[k]), "")
    return Staff(user_id=oid, name=name, display_name=display, email=email)


def require_staff(request: Request) -> Staff:
    staff = current_staff(request)
    if staff is None:
        raise HTTPException(status_code=401, detail="sign-in required")
    return staff
