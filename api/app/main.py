"""INNOPRO website + workspace, served by one container.

  /health*                  public, no dependencies (probes, scale-from-zero)
  /api/*                    staff only (app.auth.require_staff → 401 when not signed in)
  /admin, /admin/*          staff only (redirect to /.auth/login/aad when not signed in)
  everything else           the public website from web/ (static files)
  /.auth/*                  Microsoft sign-in: Container Apps built-in auth on Azure, app.oidc elsewhere
"""
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from .ask import router as ask_router
from .auth import current_staff
from .expenses import router as expenses_router
from .intake import router as intake_router
from .knowledge import router as knowledge_router
from .mail import router as mail_router
from .oidc import router as oidc_router

VERSION = os.getenv("APP_VERSION", "0.3.0")
WEB_DIR = next((p for p in (Path(__file__).resolve().parents[1] / "web",
                            Path(__file__).resolve().parents[2] / "web") if p.is_dir()), None)
LOGIN = "/.auth/login/aad?post_login_redirect_uri="
HIDDEN = {"/staticwebapp.config.json"}          # deployment config, not content

app = FastAPI(title="INNOPRO Workspace", version=VERSION, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def gate_and_headers(request: Request, call_next):
    path = request.url.path
    if path in HIDDEN:
        return Response(status_code=404)
    if (path == "/admin" or path.startswith("/admin/")) and current_staff(request) is None:
        return RedirectResponse(LOGIN + "/admin/", status_code=302)
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    if path.startswith(("/admin", "/api")):
        response.headers["Cache-Control"] = "no-store"
    elif path.startswith("/assets/"):
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    elif path.endswith((".js", ".css", ".html")) or path == "/":
        # Revalidate every time (ETag → 304): a release must never leave old scripts running against new HTML.
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/health")
def health() -> dict:
    """Liveness: no dependencies touched, safe for probes and scale-from-zero."""
    return {"status": "ok", "service": "innopro-web", "version": VERSION}


@app.get("/health/config")
def config_presence() -> dict:
    """Reports which settings are present (never their values)."""
    keys = ["PG_HOST", "PG_DATABASE", "STORAGE_ACCOUNT", "AI_ENDPOINT", "AI_CHAT_DEPLOYMENT",
            "AI_EMBED_DEPLOYMENT", "AUTH_MODE", "ALLOWED_TENANT_ID"]
    return {k: bool(os.getenv(k)) for k in keys}


@app.get("/api/me")
def me(request: Request):
    staff = current_staff(request)
    if staff is None:
        return JSONResponse({"detail": "sign-in required"}, status_code=401)
    return {"name": staff.name, "display_name": staff.display_name or staff.name, "email": staff.email or None,
            "signed_in": True, "sign_out_url": "/.auth/logout?post_logout_redirect_uri=/"}


app.include_router(oidc_router)
app.include_router(knowledge_router)
app.include_router(ask_router)
app.include_router(mail_router)
app.include_router(intake_router)
app.include_router(expenses_router)

if WEB_DIR is not None:   # mounted last so /health and /api/* always win
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
