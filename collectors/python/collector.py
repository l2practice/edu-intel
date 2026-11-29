#!/usr/bin/env python3
"""EduIntel optional collector (stdlib only).

Fetches sources the Worker cannot handle well (slow hosts, CPU-heavy pages) and POSTs the raw
body to the Worker's /api/collector/ingest, signed with HMAC-SHA256. The Worker parses, dedups
and persists using the same pipeline as its own cron, so there is no duplicated parsing logic and
the Firestore service account never leaves Cloudflare.

Runs on GitHub Actions (private repo, within free minutes; schedules may be delayed) or on demand
on a Mac. Never bypasses logins, paywalls or CAPTCHAs; honest User-Agent; bounded size/timeouts.

  python3 -I collector.py --config sources.json --dry-run
  EDUINTEL_API=https://... EDUINTEL_COLLECTOR_SECRET=... python3 -I collector.py --config sources.json
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import hmac
import ipaddress
import json
import os
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

USER_AGENT = "EduIntelBot/0.1 (private research; single-owner)"
MAX_BYTES = 2_000_000
TIMEOUT = 30


class UnsafeUrl(Exception):
    pass


def host_allowed(host: str, allowed: list[str]) -> bool:
    h = host.lower().rstrip(".")
    return any(h == a or h.endswith("." + a) for a in (x.lower().lstrip("*.").rstrip(".") for x in allowed))


def assert_safe(url: str, allowed: list[str]) -> None:
    u = urllib.parse.urlsplit(url)
    if u.scheme != "https":
        raise UnsafeUrl("non-https")
    if u.username or u.password:
        raise UnsafeUrl("credentials-in-url")
    if u.port not in (None, 443):
        raise UnsafeUrl("non-standard-port")
    host = u.hostname or ""
    try:
        ipaddress.ip_address(host)
        raise UnsafeUrl("ip-literal")
    except ValueError:
        pass
    if not host_allowed(host, allowed):
        raise UnsafeUrl("host-not-allowlisted")
    # Resolve and refuse private/reserved addresses (DNS rebinding defence at fetch time).
    # Behind an explicit HTTPS proxy the proxy resolves names; local DNS may not exist then.
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        if os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"):
            return
        raise
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise UnsafeUrl(f"resolves-to-non-public-ip")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # handled manually so each hop is re-checked
        return None


def fetch(url: str, allowed: list[str], max_redirects: int = 3) -> tuple[int, bytes]:
    opener = urllib.request.build_opener(NoRedirect)
    for _ in range(max_redirects + 1):
        assert_safe(url, allowed)
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
        try:
            with opener.open(req, timeout=TIMEOUT) as r:
                raw = r.read(MAX_BYTES + 1)
                if r.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)[: MAX_BYTES + 1]
                return r.status, raw[:MAX_BYTES]
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308) and e.headers.get("Location"):
                url = urllib.parse.urljoin(url, e.headers["Location"])
                continue
            return e.code, b""
    raise UnsafeUrl("too-many-redirects")


def sign_and_post(api: str, secret: str, payload: dict) -> dict:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    ts = str(int(time.time()))
    msg = f"{ts}.{hashlib.sha256(body).hexdigest()}".encode()
    sig = base64.urlsafe_b64encode(hmac.new(secret.encode(), msg, hashlib.sha256).digest()).decode().rstrip("=")
    req = urllib.request.Request(
        api.rstrip("/") + "/api/collector/ingest",
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "X-EduIntel-Timestamp": ts, "X-EduIntel-Signature": sig, "User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True, help="JSON list of {id, url, allowedHosts}")
    ap.add_argument("--only", nargs="*", help="source ids to run")
    ap.add_argument("--dry-run", action="store_true", help="fetch only, do not send")
    a = ap.parse_args()
    with open(a.config, encoding="utf-8") as f:
        sources = json.load(f)
    api = os.environ.get("EDUINTEL_API", "")
    secret = os.environ.get("EDUINTEL_COLLECTOR_SECRET", "")
    if not a.dry_run and (not api or not secret):
        print("EDUINTEL_API and EDUINTEL_COLLECTOR_SECRET are required (or use --dry-run)", file=sys.stderr)
        return 2
    failures = 0
    for s in sources:
        if a.only and s["id"] not in a.only:
            continue
        started = time.time()
        try:
            status, body = fetch(s["url"], s["allowedHosts"])
            text = body.decode("utf-8", errors="replace")
            line = f"{s['id']}: HTTP {status}, {len(body)} bytes, {int((time.time() - started) * 1000)} ms"
            if a.dry_run or status != 200:
                print(line + (" (dry-run)" if a.dry_run else " (not sent)"))
                failures += status != 200
                continue
            res = sign_and_post(api, secret, {"sourceId": s["id"], "fetchedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "httpStatus": status, "body": text})
            chk = res.get("check", {})
            print(f"{line} → {chk.get('outcome')} seen={chk.get('itemsSeen')} new={chk.get('itemsNew')}")
        except Exception as e:  # report, never crash the whole run; no secrets in messages
            failures += 1
            print(f"{s['id']}: ERROR {type(e).__name__}: {str(e)[:200]}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
