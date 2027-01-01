"""ChekueIT API client for Python 3.9+ (standard library only).

Server-side use only: never ship an API key to browsers or mobile apps.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import mimetypes
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, Dict, Optional

__all__ = ["ChekueIT", "ChekueITError", "verify_webhook_signature", "construct_webhook_event"]
__version__ = "0.1.0"

_KEY_RE = re.compile(r"^chk_(test|live)_[a-f0-9]{48}$")


class ChekueITError(Exception):
    """An API error. Branch on ``code``; quote ``request_id`` to support."""

    def __init__(self, code: str, message: str, status: int, request_id: Optional[str] = None, details: Optional[dict] = None):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status = status
        self.request_id = request_id
        self.details = details or {}


class ChekueIT:
    def __init__(self, api_key: str, base_url: str, timeout: float = 180.0):
        if not _KEY_RE.match(api_key or ""):
            raise ValueError("api_key must be a ChekueIT key (chk_test_... or chk_live_...)")
        self._key = api_key
        self._base = base_url.rstrip("/")
        self._timeout = timeout

    @property
    def environment(self) -> str:
        return "live" if self._key.startswith("chk_live_") else "test"

    # ------------------------------------------------------------ transport

    def _request(self, method: str, path: str, json_body: Any = None, form: Optional[dict] = None,
                 file: Optional[tuple] = None, idempotency_key: Optional[str] = None) -> Any:
        headers = {"Authorization": f"Bearer {self._key}", "Accept": "application/json",
                   "User-Agent": f"chekueit-python/{__version__}"}
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        data: Optional[bytes] = None
        if file is not None or form is not None:
            boundary = uuid.uuid4().hex
            parts = []
            for k, v in (form or {}).items():
                if v is None:
                    continue
                parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
            if file is not None:
                name, content = file
                ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
                parts.append(
                    f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
                    f"Content-Type: {ctype}\r\n\r\n".encode() + content + b"\r\n"
                )
            parts.append(f"--{boundary}--\r\n".encode())
            data = b"".join(parts)
            headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        elif json_body is not None:
            data = json.dumps({k: v for k, v in json_body.items() if v is not None}).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self._base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as res:
                status, raw = res.status, res.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        try:
            body = json.loads(raw)
        except ValueError:
            raise ChekueITError("INVALID_RESPONSE", f"Unexpected response (HTTP {status}).", status)
        if not isinstance(body, dict):
            raise ChekueITError("INVALID_RESPONSE", f"Unexpected response (HTTP {status}).", status)
        if not body.get("success"):
            err = body.get("error") or {}
            if isinstance(err, str):  # a refusal from in front of the API, as plain text
                code = {429: "RATE_LIMIT_EXCEEDED", 413: "FILE_TOO_LARGE", 503: "SERVICE_MAINTENANCE"}.get(status, "UNKNOWN")
                raise ChekueITError(code, err, status)
            raise ChekueITError(err.get("code", "UNKNOWN"), err.get("message", ""), status,
                                (body.get("meta") or {}).get("request_id"), err.get("details"))
        return body["data"]

    @staticmethod
    def _read(file: Any) -> bytes:
        if isinstance(file, (bytes, bytearray)):
            return bytes(file)
        if isinstance(file, str):
            with open(file, "rb") as f:
                return f.read()
        return file.read()

    # ------------------------------------------------------------ verification

    def verify_url(self, url: str, intended_purpose: str = None, expected_domain: str = None,
                   async_: bool = False, metadata: Dict[str, str] = None, idempotency_key: str = None) -> dict:
        return self._request("POST", "/verify/url", {"url": url, "intended_purpose": intended_purpose,
                             "expected_domain": expected_domain, "async": async_ or None, "metadata": metadata},
                             idempotency_key=idempotency_key)

    def verify_qr(self, payload: str = None, image: Any = None, file_name: str = "qr.png",
                  intended_purpose: str = None, expected_domain: str = None, async_: bool = False,
                  metadata: Dict[str, str] = None, idempotency_key: str = None) -> dict:
        """Pass the decoded text as ``payload``, or a PNG/JPEG ``image`` (path, bytes or file object)."""
        if payload is not None:
            return self._request("POST", "/verify/qr", {"payload": payload, "intended_purpose": intended_purpose,
                                 "expected_domain": expected_domain, "async": async_ or None, "metadata": metadata},
                                 idempotency_key=idempotency_key)
        if image is None:
            raise ValueError("pass payload or image")
        form = {"async": "true" if async_ else None, "intended_purpose": intended_purpose, "expected_domain": expected_domain,
                "metadata": json.dumps(metadata) if metadata else None}
        return self._request("POST", "/verify/qr", form=form, file=(file_name, self._read(image)), idempotency_key=idempotency_key)

    def verify_document(self, file: Any, file_name: str = None, claimed_category: str = None,
                        expected_issuer: str = None, expected_domain: str = None, async_: bool = False,
                        idempotency_key: str = None, metadata: Dict[str, str] = None) -> dict:
        """PDF, PNG or JPEG (path, bytes or file object). Typically 60-150 s; consider async_=True."""
        name = file_name or (file if isinstance(file, str) else "document")
        form = {"async": "true" if async_ else None, "claimed_category": claimed_category,
                "expected_issuer": expected_issuer, "expected_domain": expected_domain,
                "metadata": json.dumps(metadata) if metadata else None}
        return self._request("POST", "/verify/document", form=form,
                             file=(name.replace("\\", "/").split("/")[-1], self._read(file)), idempotency_key=idempotency_key)

    def verify_issuer_document(self, sha256: str = None, file: Any = None, idempotency_key: str = None,
                               async_: bool = False, metadata: Dict[str, str] = None) -> dict:
        if sha256:
            return self._request("POST", "/issuers/verify-document", {"sha256": sha256, "async": async_ or None, "metadata": metadata},
                                 idempotency_key=idempotency_key)
        if file is None:
            raise ValueError("pass sha256 or file")
        return self._request("POST", "/issuers/verify-document",
                             form={"async": "true" if async_ else None, "metadata": json.dumps(metadata) if metadata else None}, file=("document", self._read(file)),
                             idempotency_key=idempotency_key)

    def get_verification(self, verification_id: str) -> dict:
        return self._request("GET", f"/verifications/{urllib.parse.quote(verification_id)}")

    def list_verifications(self, limit: int = None, type: str = None, status: str = None, starting_after: str = None) -> dict:
        q = {k: v for k, v in {"limit": limit, "type": type, "status": status, "starting_after": starting_after}.items() if v}
        return self._request("GET", "/verifications" + (f"?{urllib.parse.urlencode(q)}" if q else ""))

    def wait_for_verification(self, verification_id: str, interval: float = 5.0, timeout: float = 1200.0) -> dict:
        deadline = time.time() + timeout
        while True:
            v = self.get_verification(verification_id)
            if v["status"] in ("completed", "failed"):
                return v
            if time.time() > deadline:
                raise ChekueITError("WAIT_TIMEOUT", f"Verification {verification_id} is still {v['status']}.", 0)
            time.sleep(max(2.0, interval))

    # ------------------------------------------------------------ account

    def account(self) -> dict:
        return self._request("GET", "/account")

    def usage(self) -> dict:
        return self._request("GET", "/usage")

    # ------------------------------------------------------------ webhooks

    def create_webhook(self, url: str, events: list, description: str = None) -> dict:
        return self._request("POST", "/webhooks", {"url": url, "events": events, "description": description})

    def list_webhooks(self) -> list:
        return self._request("GET", "/webhooks")["data"]

    def delete_webhook(self, webhook_id: str) -> dict:
        return self._request("DELETE", f"/webhooks/{urllib.parse.quote(webhook_id)}")

    def test_webhook(self, webhook_id: str) -> dict:
        return self._request("POST", f"/webhooks/{urllib.parse.quote(webhook_id)}/test")


def verify_webhook_signature(raw_body: bytes, header: Optional[str], secret: str, tolerance: int = 300) -> bool:
    """Checks ChekueIT-Signature (t=<unix>,v1=<hex HMAC-SHA256 of "t.raw_body">) over the raw body.

    There are two v1 values for a day after you replace the secret; either may match.
    """
    parts = [p.split("=", 1) for p in (header or "").split(",") if "=" in p]
    try:
        t = int(next((v for k, v in parts if k == "t"), "0"))
    except ValueError:
        return False
    if not t or abs(time.time() - t) > tolerance:
        return False
    if isinstance(raw_body, str):
        raw_body = raw_body.encode()
    expected = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected.encode(), v.encode()) for k, v in parts if k == "v1")


def construct_webhook_event(raw_body: bytes, header: Optional[str], secret: str, tolerance: int = 300) -> dict:
    if not verify_webhook_signature(raw_body, header, secret, tolerance):
        raise ChekueITError("INVALID_SIGNATURE", "Webhook signature verification failed.", 400)
    return json.loads(raw_body)
