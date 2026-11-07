"""Build the API image layer without Docker (for subscriptions where ACR Tasks are disabled).

Produces a tar layer with:
  /srv/deps  - Linux (manylinux x86_64, CPython 3.12) wheels installed from api/requirements.txt
  /srv/app   - the FastAPI application
  /srv/schemas, /srv/prompts - knowledge model + extraction prompt shared with the rest of the repo
The layer is appended to python:3.12-slim with `crane append` and pushed to ACR (see infra/deploy.sh).

Usage: python tools/build_api_layer.py <out.tar> [--web <dir>]
  --web  ship this web/ folder instead of ./web (e.g. the currently live one while a UI change is unfinished)
"""
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    out = Path(sys.argv[1]).resolve()
    web = Path(sys.argv[sys.argv.index("--web") + 1]).resolve() if "--web" in sys.argv else ROOT / "web"
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp) / "srv"
        deps = stage / "deps"
        deps.mkdir(parents=True)
        subprocess.run([
            sys.executable, "-m", "pip", "install", "--quiet", "--no-cache-dir",
            "--platform", "manylinux2014_x86_64", "--platform", "manylinux_2_17_x86_64",
            "--python-version", "3.12", "--implementation", "cp", "--only-binary=:all:",
            "--target", str(deps), "-r", str(ROOT / "api" / "requirements.txt"),
        ], check=True)
        ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
        shutil.copytree(ROOT / "api" / "app", stage / "app", ignore=ignore)
        # shared, versioned contracts used by the API (knowledge model, taxonomy, ontology, kx prompt)
        shutil.copytree(ROOT / "schemas", stage / "schemas", ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "json"))
        shutil.copytree(ROOT / "prompts", stage / "prompts", ignore=ignore)
        # the public website + /admin shell, served by the same FastAPI app (T-14)
        shutil.copytree(web, stage / "web", ignore=shutil.ignore_patterns("staticwebapp.config.json", ".hallmark"))

        def norm(ti: tarfile.TarInfo) -> tarfile.TarInfo:
            ti.uid = ti.gid = 0
            ti.uname = ti.gname = "root"
            ti.mode = 0o755 if ti.isdir() or ti.name.endswith((".so", ".py")) and "/bin/" in ti.name else (0o755 if ti.isdir() else 0o644)
            return ti

        with tarfile.open(out, "w", format=tarfile.PAX_FORMAT) as tar:
            tar.add(stage, arcname="srv", filter=norm)
    print(f"layer written: {out} ({out.stat().st_size // 1024} KiB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
