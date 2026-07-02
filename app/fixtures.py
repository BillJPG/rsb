import hashlib
import json
import logging
from datetime import datetime, timezone

from .config import settings

# B12 record/replay. Removes the two-external-API single point of failure on demo day. In `replay`
# a missing fixture fails LOUDLY with the key logged — it never silently falls through to the
# network (zero-silent-failure).

log = logging.getLogger("rsb.fixtures")


class FixtureMissing(RuntimeError):
    pass


def _key(service: str, request: dict) -> str:
    return service + ":" + hashlib.sha1(json.dumps(request, sort_keys=True).encode()).hexdigest()


def fetch(conn, service: str, request: dict, do_fetch):
    """Chokepoint for every external retrieval call.

    off    -> do_fetch() untouched
    record -> do_fetch(), persist raw response keyed by request hash
    replay -> serve from fixtures; missing key raises FixtureMissing (never touches the network)
    """
    mode = settings.fixture_mode
    if mode == "off":
        return do_fetch()
    if conn is None:  # record can't persist and replay can't serve without a db — fail loudly
        msg = f"fixture_mode={mode!r} requires a db connection (service={service})"
        log.error("%s", msg)
        raise FixtureMissing(msg)

    key = _key(service, request)
    if mode == "replay":
        row = conn.execute("SELECT response_json FROM fixture WHERE key=?", (key,)).fetchone()
        if not row:
            msg = f"no fixture for {service} key={key} request={json.dumps(request)[:200]}"
            log.error("%s", msg)
            raise FixtureMissing(msg)
        return json.loads(row["response_json"])

    if mode != "record":
        msg = f"unknown fixture_mode {mode!r} (expected off|record|replay)"
        log.error("%s", msg)
        raise FixtureMissing(msg)
    resp = do_fetch()  # record
    conn.execute(
        "INSERT INTO fixture(key,service,request_json,response_json,ts) VALUES(?,?,?,?,?) "
        "ON CONFLICT(key) DO UPDATE SET response_json=excluded.response_json, ts=excluded.ts",
        (key, service, json.dumps(request), json.dumps(resp),
         datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()
    return resp
