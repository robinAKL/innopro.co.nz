"""Offline tests for app-handled Microsoft sign-in (AUTH_MODE=oidc, used on Fly.io).
Run: python tests/test_oidc.py   (no Azure access needed)"""
import base64
import json
import os
import sys
import time
import urllib.parse
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "api"))

import jwt  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import clients, oidc  # noqa: E402
from app.main import app  # noqa: E402

TENANT, CLIENT, HOST = "tenant-1", "client-1", "innopro.co.nz"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
ENV = {"AUTH_MODE": "oidc", "ALLOWED_TENANT_ID": TENANT, "OIDC_CLIENT_ID": CLIENT, "STAFF_ROLE": "Staff",
       "SESSION_SECRET": "test-only-" + "x" * 32, "PUBLIC_HOSTS": "innopro.co.nz,www.innopro.co.nz"}


@contextmanager
def oidc_env(**extra):
    old, real = dict(os.environ), oidc.signing_key
    os.environ.update({**ENV, **extra})
    oidc.signing_key = lambda token, tenant: KEY.public_key()
    try:
        yield TestClient(app, base_url=f"https://{HOST}", follow_redirects=False)
    finally:
        oidc.signing_key = real
        os.environ.clear()
        os.environ.update(old)


def _start(c, to="/admin/"):
    r = c.get("/.auth/login/aad", params={"post_login_redirect_uri": to})
    assert r.status_code == 302, r.text
    q = urllib.parse.parse_qs(urllib.parse.urlsplit(r.headers["location"]).query)
    return r, {k: v[0] for k, v in q.items()}


def _token(nonce, key=KEY, alg="RS256", drop=(), **over):
    now = int(time.time())
    claims = {"iss": f"https://login.microsoftonline.com/{TENANT}/v2.0", "aud": CLIENT, "tid": TENANT, "oid": "user-1",
              "nonce": nonce, "iat": now, "exp": now + 600, "roles": ["Staff"], "name": "Test Person",
              "preferred_username": "test@example.test", **over}
    return jwt.encode({k: v for k, v in claims.items() if k not in drop}, key, algorithm=alg)


def _finish(c, q, token, state=None):
    return c.post(oidc.CALLBACK, data={"state": state or q["state"], "id_token": token})


def test_full_sign_in_and_out():
    with oidc_env() as c:
        assert c.get("/admin/").headers["location"].startswith("/.auth/login/aad")
        assert c.get("/api/me").status_code == 401
        r, q = _start(c, "/admin/?tab=mail")
        assert q["redirect_uri"] == f"https://{HOST}/.auth/login/aad/callback" and q["response_type"] == "id_token"
        assert "SameSite=none" in r.headers["set-cookie"] and "HttpOnly" in r.headers["set-cookie"]
        r = _finish(c, q, _token(q["nonce"]))
        assert r.status_code == 303 and r.headers["location"] == "/admin/?tab=mail"
        session = next(h for h in r.headers.get_list("set-cookie") if h.startswith(oidc.SESSION_COOKIE))
        assert all(x in session for x in ("HttpOnly", "Secure", "Path=/", "SameSite=lax")) and "Domain" not in session
        me = c.get("/api/me").json()
        assert me["signed_in"] is True and me["email"] == "test@example.test" and me["display_name"] == "Test Person"
        assert c.get("/admin/").status_code == 200
        assert c.get("/.auth/logout").status_code == 302
        assert c.get("/api/me").status_code == 401


def test_forged_platform_header_is_ignored():
    principal = base64.b64encode(json.dumps({"claims": [
        {"typ": "tid", "val": TENANT}, {"typ": "oid", "val": "evil"}, {"typ": "roles", "val": "Staff"}]}).encode()).decode()
    h = {"x-ms-client-principal": principal, "x-ms-client-principal-idp": "aad"}
    with oidc_env() as c:
        assert c.get("/api/me", headers=h).status_code == 401
        assert c.get("/admin/", headers=h).status_code == 302
        assert c.get("/api/expenses", headers=h).status_code == 401


def test_bad_tokens_are_refused():
    bad = {
        "wrong signature": lambda n: _token(n, key=OTHER_KEY),
        "hs256": lambda n: _token(n, key="a" * 40, alg="HS256"),
        "unsigned": lambda n: _token(n, key=None, alg="none"),
        "wrong audience": lambda n: _token(n, aud="other-app"),
        "wrong issuer": lambda n: _token(n, iss="https://login.microsoftonline.com/other/v2.0"),
        "wrong tenant": lambda n: _token(n, tid="other"),
        "expired": lambda n: _token(n, iat=1, exp=2),
        "wrong nonce": lambda n: _token("someone-else"),
        "no nonce": lambda n: _token(n, drop=("nonce",)),
        "no object id": lambda n: _token(n, drop=("oid",)),
        "no role": lambda n: _token(n, roles=[]),
        "missing roles": lambda n: _token(n, drop=("roles",)),
        "role as text": lambda n: _token(n, roles="NotStaffButContainsStaff"),
        "garbage": lambda n: "not.a.token",
    }
    for label, make in bad.items():
        with oidc_env() as c:
            _, q = _start(c)
            r = _finish(c, q, make(q["nonce"]))
            assert r.status_code == 403, (label, r.status_code)
            assert c.get("/api/me").status_code == 401, label


def test_state_is_bound_to_the_browser():
    with oidc_env() as c:
        _, q = _start(c)
        assert _finish(c, q, _token(q["nonce"]), state="other").status_code == 400
    with oidc_env() as c:                      # attacker's token posted to a browser that never started a sign-in
        assert c.post(oidc.CALLBACK, data={"state": "s", "id_token": _token("n")}).status_code == 400


def test_session_cookie_cannot_be_forged_or_reused():
    claims = {"oid": "u", "tid": TENANT, "name": "n", "display_name": "n", "email": ""}
    with oidc_env() as c:
        def status(value):
            return c.get("/api/me", headers={"cookie": f"{oidc.SESSION_COOKIE}={value}"}).status_code
        good = oidc.seal("session", claims, 60)
        assert status(good) == 200
        body, mac = good.split(".")
        other = oidc._b64(json.dumps({**claims, "oid": "someone", "exp": time.time() + 60}).encode())
        assert status(f"{other}.{mac}") == 401                                  # edited
        assert status(oidc.seal("session", claims, -1)) == 401                  # expired
        assert status(oidc.seal("login", claims, 60)) == 401                    # login cookie as session
        assert status(oidc.seal("session", {**claims, "tid": "other"}, 60)) == 401
        for junk in ("", "x", "a.b", "a.b.c", "%%%.%%%"):
            assert status(junk) == 401
        os.environ["SESSION_SECRET"] = "rotated-" + "y" * 32                     # rotating the secret ends sessions
        assert status(good) == 401


def test_fails_closed_when_not_configured():
    for missing in ("SESSION_SECRET", "OIDC_CLIENT_ID", "ALLOWED_TENANT_ID"):
        with oidc_env() as c:
            os.environ.pop(missing)
            assert c.get("/.auth/login/aad").status_code == 503, missing
            assert c.get("/api/me").status_code == 401, missing
            assert c.get("/health").status_code == 200 and c.get("/").status_code == 200
    with oidc_env(AUTH_MODE="easyauth") as c:   # on Azure the platform owns these paths
        assert c.get("/.auth/login/aad").status_code == 404 and c.get("/.auth/logout").status_code == 404


def test_redirects_stay_on_our_site():
    with oidc_env() as c:
        assert c.get("/.auth/login/aad", headers={"host": "evil.example"}).status_code == 400
    for bad in (None, "", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "admin"):
        assert oidc.safe_path(bad) == "/admin/", bad
    assert oidc.safe_path("/admin/?tab=mail") == "/admin/?tab=mail"


def test_fly_identity_is_only_used_when_selected():
    old = dict(os.environ)
    try:
        for mode, kind in (("fly", "ClientAssertionCredential"), ("", "DefaultAzureCredential")):
            os.environ.update(AZURE_FEDERATION=mode, AZURE_TENANT_ID="t", AZURE_CLIENT_ID="c")
            clients.credential.cache_clear()
            assert type(clients.credential()).__name__ == kind
    finally:
        clients.credential.cache_clear()
        os.environ.clear()
        os.environ.update(old)


if __name__ == "__main__":
    n = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); n += 1
            print("PASS", name)
    print(f"{n} tests passed")
