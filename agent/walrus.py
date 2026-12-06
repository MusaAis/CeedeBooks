"""Walrus proof of a milestone deliverable (Phase W, v1.3.4).

The vendor uploads the deliverable to Walrus with Morse, from their own machine and with their own key. The server holds
no Sui key and no WAL: it only reads. It fetches the blob's bytes from the Walrus testnet aggregator, hashes them, and
accepts the proof only when the hash is the one the vendor declared. The aggregator host is fixed and the fetch goes
through agent.safe_fetch (https, public addresses only, no redirects, size and time caps).

What a verified proof shows: a blob with these exact bytes was readable on Walrus at the moment of the check. It does
not show that the work is good, and the contract cannot read Walrus. A proof is one required fact for a release, never the
only one (the approver and the merged pull request still count).
"""
import hashlib
import re

from agent import safe_fetch

AGGREGATOR_HOST = "aggregator.walrus-testnet.walrus.space"  # read on Dec 5 from `morse file upload --json` (viewUrl)
MAX_PROOF_BYTES = 1024 * 1024
BLOB_ID_PATTERN = r"^[A-Za-z0-9_-]{43}$"       # 32 bytes, url-safe base64 without padding
SHA256_PATTERN = r"^[0-9a-f]{64}$"
_BLOB_ID = re.compile(BLOB_ID_PATTERN)
_SHA256 = re.compile(SHA256_PATTERN)


class ProofRefused(Exception):
    """The proof is not acceptable as given (bad shape, too large, the bytes are not the declared file). `status` is the HTTP answer."""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


def view_url(blob_id: str) -> str:
    if not valid_blob_id(blob_id):
        raise ProofRefused("That blob ID is not valid")
    return f"https://{AGGREGATOR_HOST}/v1/blobs/{blob_id}"


def valid_blob_id(blob_id) -> bool:
    return isinstance(blob_id, str) and _BLOB_ID.fullmatch(blob_id) is not None


def valid_sha256(value) -> bool:
    return isinstance(value, str) and _SHA256.fullmatch(value) is not None


async def verify(blob_id: str, declared_sha256: str) -> dict:
    """Reads the blob and checks it against the declared SHA-256. Returns the facts that are recorded and hashed:
    {kind, blob_id, sha256, size}. Raises ProofRefused (the proof is wrong) or safe_fetch.FetchFailed (Walrus could not be
    read: nothing is concluded either way)."""
    if not valid_blob_id(blob_id) or not valid_sha256(declared_sha256):
        raise ProofRefused("The blob ID or the SHA-256 is not valid")
    try:
        body = await safe_fetch.fetch_bytes(view_url(blob_id), {AGGREGATOR_HOST}, MAX_PROOF_BYTES)
    except safe_fetch.FetchRefused as e:
        raise ProofRefused(f"The blob could not be checked: {e}")
    if not body:
        raise ProofRefused("The blob is empty")
    actual = hashlib.sha256(body).hexdigest()
    if actual != declared_sha256:
        raise ProofRefused("The blob's content does not match the SHA-256 you gave")
    return {"kind": "walrus_blob", "blob_id": blob_id, "sha256": actual, "size": len(body)}
