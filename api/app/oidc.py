"""Microsoft sign-in handled by this app (AUTH_MODE=oidc), for hosts without Easy Auth in front (Fly.io).

Same paths as Easy Auth, so links and the Entra redirect URIs stay valid:
  GET  /.auth/login/aad            start sign-in (only to a host listed in PUBLIC_HOSTS)
  POST /.auth/login/aad/callback   Entra posts back an ID token; it is fully verified here
  GET  /.auth/logout               clear the session and sign out of Entra

No client secret: the ID token is requested directly (response_type=id_token, form_post) and is bound to
this browser by a signed state + nonce cookie. The session is a signed, HttpOnly, host-only cookie.
Role removal in Entra takes effect at the next sign-in, at most SESSION_HOURS later.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.parse
from functools import lru_cache

import jwt
from fastapi import APIRouter, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse

SESSION_COOKIE = "__Host-innopro_session"
LOGIN_COOKIE = "__Host-innopro_login"
CALLBACK = "/.auth/login/aad/callback"
LOGIN_SECONDS = 10 * 60
SESSION_HOURS = 8
NO_STORE = {"Cache-Control": "no-store"}

router = APIRouter(include_in_schema=False)


def enabled() -> bool:
    return os.getenv("AUTH_MODE") == "oidc"


def _setting(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise HTTPException(503, "sign-in is not configured")
    return value


def _key() -> bytes:
    value = os.getenv("SESSION_SECRET") or ""
    if len(value) < 32:
        raise HTTPException(503, "sign-in is not configured")
    return value.encode()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _mac(purpose: str, body: str) -> str:
    return _b64(hmac.new(_key(), f"{purpose}.{body}".encode(), hashlib.sha256).digest())


def seal(purpose: str, data: dict, seconds: int) -> str:
    """Signed, expiring value. `purpose` keeps a login cookie from ever being accepted as a session."""
    body = _b64(json.dumps({**data, "exp": int(time.time()) + seconds}, ensure_ascii=False).encode())
    return f"{body}.{_mac(purpose, body)}"


def unseal(purpose: str, value: str | None) -> dict | None:
    if not value or value.count(".") != 1:
        return None
    body, mac = value.split(".")
    try:
        if not hmac.compare_digest(mac.encode(), _mac(purpose, body).encode()):
            return None
        data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    except (ValueError, HTTPException):
        return None
    return data if isinstance(data, dict) and data.get("exp", 0) > time.time() else None


def session(request: Request) -> dict | None:
    data = unseal("session", request.cookies.get(SESSION_COOKIE))
    if data is None or not data.get("oid") or data.get("tid") != os.getenv("ALLOWED_TENANT_ID"):
        return None
    return data


def _origin(request: Request) -> str:
    """Our own origin, but only for a configured host: the Host header never chooses where tokens go."""
    host = (request.headers.get("host") or "").lower()
    allowed = {h.strip().lower() for h in os.getenv("PUBLIC_HOSTS", "").split(",") if h.strip()}
    if host not in allowed:
        raise HTTPException(400, "sign-in is not available on this address")
    return f"https://{host}"


def safe_path(target: str | None) -> str:
    """Only a path on this site; anything that a browser could read as another origin becomes /admin/."""
    if not target or not target.startswith("/") or target.startswith("//") or "\\" in target \
            or any(ord(c) < 33 or ord(c) == 127 for c in target):
        return "/admin/"
    return target


@lru_cache(maxsize=2)
def _jwks(tenant: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"https://login.microsoftonline.com/{tenant}/discovery/v2.0/keys", timeout=10)


def signing_key(token: str, tenant: str):
    return _jwks(tenant).get_signing_key_from_jwt(token).key


def verify(token: str, nonce: str) -> dict:
    """Claims of a valid ID token for this app, tenant and browser. Raises jwt.PyJWTError otherwise."""
    tenant = _setting("ALLOWED_TENANT_ID")
    claims = jwt.decode(token, signing_key(token, tenant), algorithms=["RS256"], audience=_setting("OIDC_CLIENT_ID"),
                        issuer=f"https://login.microsoftonline.com/{tenant}/v2.0", leeway=60,
                        options={"require": ["exp", "iat", "iss", "aud", "nonce", "oid", "tid"]})
    if claims["tid"] != tenant or not hmac.compare_digest(str(claims["nonce"]).encode(), nonce.encode()):
        raise jwt.InvalidTokenError("wrong tenant or nonce")
    return claims


def _page(status: int, message: str) -> HTMLResponse:
    response = HTMLResponse(f'<!doctype html><meta charset="utf-8"><title>INNOPRO sign-in</title><p>{message}</p>'
                            '<p><a href="/admin/">Sign in again</a> · <a href="/">Back to the website</a></p>',
                            status_code=status, headers=NO_STORE)
    response.delete_cookie(LOGIN_COOKIE, path="/", secure=True, httponly=True, samesite="none")
    return response


@router.get("/.auth/login/aad")
def login(request: Request, post_login_redirect_uri: str = "/admin/"):
    if not enabled():
        raise HTTPException(404)
    origin = _origin(request)
    state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    query = urllib.parse.urlencode({
        "client_id": _setting("OIDC_CLIENT_ID"), "response_type": "id_token", "response_mode": "form_post",
        "redirect_uri": origin + CALLBACK, "scope": "openid profile email", "state": state, "nonce": nonce})
    response = RedirectResponse(
        f"https://login.microsoftonline.com/{_setting('ALLOWED_TENANT_ID')}/oauth2/v2.0/authorize?{query}", 302, NO_STORE)
    # SameSite=None because Entra returns with a cross-site POST; the value is signed and lives ten minutes.
    response.set_cookie(LOGIN_COOKIE, seal("login", {"state": state, "nonce": nonce,
                                                     "to": safe_path(post_login_redirect_uri)}, LOGIN_SECONDS),
                        max_age=LOGIN_SECONDS, path="/", secure=True, httponly=True, samesite="none")
    return response


@router.post(CALLBACK)
def callback(request: Request, state: str = Form(""), id_token: str = Form(""), error: str = Form("")):
    if not enabled():
        raise HTTPException(404)
    pending = unseal("login", request.cookies.get(LOGIN_COOKIE))
    if pending is None or not hmac.compare_digest(state.encode(), pending["state"].encode()):
        return _page(400, "This sign-in has expired or was started in another window.")
    if error or not id_token:
        return _page(403, "Microsoft did not complete the sign-in.")
    try:
        claims = verify(id_token, pending["nonce"])
    except jwt.PyJWKClientConnectionError:
        return _page(503, "Microsoft sign-in could not be checked right now. Please try again.")
    except jwt.PyJWTError:
        return _page(403, "The sign-in could not be verified.")
    roles = claims.get("roles")
    if not isinstance(roles, list) or os.getenv("STAFF_ROLE", "Staff") not in roles:
        return _page(403, "This account does not have access to the INNOPRO workspace.")
    name = str(claims.get("preferred_username") or claims.get("name") or "")
    email = next((str(claims[k]) for k in ("preferred_username", "email") if "@" in str(claims.get(k) or "")), "")
    response = RedirectResponse(safe_path(pending.get("to")), 303, NO_STORE)
    response.set_cookie(SESSION_COOKIE, seal("session", {
        "oid": claims["oid"], "tid": claims["tid"], "name": name,
        "display_name": str(claims.get("name") or name), "email": email}, SESSION_HOURS * 3600),
        max_age=SESSION_HOURS * 3600, path="/", secure=True, httponly=True, samesite="lax")
    response.delete_cookie(LOGIN_COOKIE, path="/", secure=True, httponly=True, samesite="none")
    return response


@router.get("/.auth/logout")
def logout():
    if not enabled():
        raise HTTPException(404)
    response = RedirectResponse(
        f"https://login.microsoftonline.com/{_setting('ALLOWED_TENANT_ID')}/oauth2/v2.0/logout", 302, NO_STORE)
    response.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="lax")
    return response
