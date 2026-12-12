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
from agent.config import config

NETWORKS = ("testnet", "mainnet")
DEFAULT_NETWORK = "testnet"
NETWORK_PATTERN = r"^(testnet|mainnet)$"
_HOST = re.compile(r"^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$")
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


def valid_network(network) -> bool:
    return isinstance(network, str) and network in NETWORKS


def aggregator_host(network: str) -> str:
    """The configured aggregator host for one network. Raises ProofRefused for a network that is not supported and
    safe_fetch.FetchRefused when the configured value is not a bare host name (a bad setting fails closed)."""
    if not valid_network(network):
        raise ProofRefused("That Walrus network is not supported; use testnet or mainnet")
    host = (config.walrus_aggregator_mainnet if network == "mainnet" else config.walrus_aggregator_testnet).strip().lower()
    if not _HOST.fullmatch(host):
        raise safe_fetch.FetchRefused("The Walrus aggregator is not configured correctly")
    return host


def view_url(blob_id: str, network: str = DEFAULT_NETWORK) -> str:
    if not valid_blob_id(blob_id):
        raise ProofRefused("That blob ID is not valid")
    return f"https://{aggregator_host(network)}/v1/blobs/{blob_id}"


def valid_blob_id(blob_id) -> bool:
    return isinstance(blob_id, str) and _BLOB_ID.fullmatch(blob_id) is not None


def valid_sha256(value) -> bool:
    return isinstance(value, str) and _SHA256.fullmatch(value) is not None


async def verify(blob_id: str, declared_sha256: str, network: str = DEFAULT_NETWORK) -> dict:
    """Reads the blob from the named network's aggregator and checks it against the declared SHA-256. Returns the facts that
    are recorded and hashed: {kind, blob_id, sha256, size, network}. Raises ProofRefused (the proof is wrong) or
    safe_fetch.FetchFailed (Walrus could not be read: nothing is concluded either way)."""
    if not valid_blob_id(blob_id) or not valid_sha256(declared_sha256) or not valid_network(network):
        raise ProofRefused("The blob ID, the SHA-256 or the network is not valid")
    try:
        host = aggregator_host(network)
        body = await safe_fetch.fetch_bytes(view_url(blob_id, network), {host}, MAX_PROOF_BYTES)
    except safe_fetch.FetchRefused as e:
        raise ProofRefused(f"The blob could not be checked: {e}")
    if not body:
        raise ProofRefused("The blob is empty")
    actual = hashlib.sha256(body).hexdigest()
    if actual != declared_sha256:
        raise ProofRefused("The blob's content does not match the SHA-256 you gave")
    return {"kind": "walrus_blob", "blob_id": blob_id, "sha256": actual, "size": len(body), "network": network}
