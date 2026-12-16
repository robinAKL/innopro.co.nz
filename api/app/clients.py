"""Azure clients. Identity only (managed identity in Azure, Fly OIDC on Fly.io, az login locally): no keys, SAS or passwords."""
from __future__ import annotations

import os
from functools import lru_cache

import httpx
import psycopg
from psycopg_pool import ConnectionPool
from azure.identity import ClientAssertionCredential, DefaultAzureCredential, get_bearer_token_provider

PG_SCOPE = "https://ossrdbms-aad.database.windows.net/.default"
AI_SCOPE = "https://cognitiveservices.azure.com/.default"
SOURCES_CONTAINER = "knowledge-sources"


def setting(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"missing setting {name}")
    return value


def _fly_assertion() -> str:
    """Short-lived token proving which Fly Machine this is; Entra trusts it through a federated credential."""
    with httpx.Client(transport=httpx.HTTPTransport(uds="/.fly/api"), timeout=10) as c:
        r = c.post("http://localhost/v1/tokens/oidc", json={"aud": "api://AzureADTokenExchange"})
    r.raise_for_status()
    return r.text.strip()


@lru_cache(maxsize=1)
def credential():
    if os.getenv("AZURE_FEDERATION") == "fly":
        return ClientAssertionCredential(setting("AZURE_TENANT_ID"), setting("AZURE_CLIENT_ID"), _fly_assertion)
    return DefaultAzureCredential(exclude_interactive_browser_credential=True)


class _EntraConnection(psycopg.Connection):
    """Entra tokens expire, so every new physical connection asks the credential for a current one."""

    @classmethod
    def connect(cls, conninfo: str = "", **kwargs):
        kwargs["password"] = credential().get_token(PG_SCOPE).token
        return super().connect(conninfo, **kwargs)


@lru_cache(maxsize=1)
def pg_pool() -> ConnectionPool:
    # Opening a TLS + Entra connection costs far more than any query here, so connections are reused.
    # max_lifetime stays well inside the token lifetime; the token is only checked at connect time.
    # max_size leaves room for code that opens a second connection while holding one.
    return ConnectionPool(
        connection_class=_EntraConnection,
        kwargs={"host": setting("PG_HOST"), "dbname": setting("PG_DATABASE"),
                "user": os.getenv("PG_USER", "innopro-api"), "sslmode": "require", "connect_timeout": 15},
        min_size=1, max_size=10, max_lifetime=30 * 60, max_idle=10 * 60,
        check=ConnectionPool.check_connection, name="innopro-pg", open=True)


def pg_connect():
    """Pooled connection as a context manager: commits on success, rolls back on error, then returns it."""
    return pg_pool().connection()


@lru_cache(maxsize=1)
def blob_container():
    from azure.storage.blob import BlobServiceClient
    service = BlobServiceClient(f"https://{setting('STORAGE_ACCOUNT')}.blob.core.windows.net", credential())
    return service.get_container_client(SOURCES_CONTAINER)


@lru_cache(maxsize=4)
def blob_service_container(name: str):
    """Any private container in the storage account (e.g. "receipts"); same identity, no keys or SAS."""
    from azure.storage.blob import BlobServiceClient
    service = BlobServiceClient(f"https://{setting('STORAGE_ACCOUNT')}.blob.core.windows.net", credential())
    return service.get_container_client(name)


def content_settings(mime: str):
    from azure.storage.blob import ContentSettings
    return ContentSettings(content_type=mime)


@lru_cache(maxsize=1)
def openai_client():
    from openai import AzureOpenAI
    return AzureOpenAI(azure_endpoint=setting("AI_ENDPOINT"), api_version=os.getenv("AI_API_VERSION", "2025-04-01-preview"),
                       azure_ad_token_provider=get_bearer_token_provider(credential(), AI_SCOPE))


def embed(texts: list[str]) -> list[list[float]]:
    out: list[list[float]] = []
    for i in range(0, len(texts), 64):
        resp = openai_client().embeddings.create(model=setting("AI_EMBED_DEPLOYMENT"), input=texts[i:i + 64])
        out.extend(d.embedding for d in resp.data)
    return out


def vector_literal(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.7f}" for x in v) + "]"
