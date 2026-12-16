"""Print the issuer and subject of this Fly Machine's identity token (never the token itself).

Used once by infra/fly_identity.sh, through `fly ssh console`, to tell Entra which machine to trust.
"""
import jwt

from .clients import _fly_assertion

if __name__ == "__main__":
    claims = jwt.decode(_fly_assertion(), options={"verify_signature": False})
    print("CLAIMS", claims["iss"], claims["sub"])
