"""Account binding for case preparation only; never an engine-job authority."""
from dataclasses import dataclass
from io import BytesIO
import json
import re
import stat
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile, ZipInfo

from cfd_runtime import CfdError, MAX_PAYLOAD_BYTES, decode_json


MAX_REQUEST_BYTES = MAX_PAYLOAD_BYTES + 1024
SCOPE = "design-working-copy"
EXECUTION = {
    "available": False,
    "status": "unavailable",
    "message": (
        "Native CFD supports authenticated case preparation and downloads only. "
        "Runtime checks and solver jobs are not connected to account ownership yet. "
        "No engine is started; preparation does not require virtualization."
    ),
}
ROUTE = re.compile(r"/api/v1/projects/[0-9a-fA-F-]{36}/cfd/(capabilities|prepare|package)\Z")


@dataclass(frozen=True)
class CaseRequest:
    expected_design_version: int
    case: dict


def parse_request(raw: bytes) -> CaseRequest:
    data = decode_json(raw, MAX_REQUEST_BYTES)
    if type(data) is not dict or set(data) != {"expected_design_version", "scope", "case"}:
        raise CfdError("Supply expected_design_version, scope and the captured case only.")
    version = data["expected_design_version"]
    if type(version) is not int or not 0 <= version <= 2147483647:
        raise CfdError("Supply a nonnegative saved Design version.")
    if data["scope"] != SCOPE:
        raise CfdError("Native CFD prepares an explicitly identified Design working copy, not a stored or verified plan.")
    if type(data["case"]) is not dict:
        raise CfdError("Supply the captured CFD case as a JSON object.")
    try:
        encoded = json.dumps(data["case"], ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    except (UnicodeError, ValueError, OverflowError, RecursionError):
        raise CfdError("The captured CFD case must contain bounded, finite UTF-8 JSON.") from None
    if len(encoded) > MAX_PAYLOAD_BYTES:
        raise CfdError("The captured CFD case exceeds its 256 KiB budget.", "payload_too_large", 413)
    return CaseRequest(version, data["case"])


def context(project_id: str, version: int) -> dict:
    return {"version": 1, "project_id": project_id, "design_version": version, "scope": SCOPE}


def bind_package(data: bytes, native_context: dict) -> tuple[bytes, str]:
    """Add account/version provenance beside, never inside, the hashed case."""
    if len(data) > 20 * 1024 * 1024:
        raise CfdError("The generated CFD package exceeds its byte budget.", "invalid_package", 500)
    stream = BytesIO(data)
    try:
        with ZipFile(stream, "a", compression=ZIP_DEFLATED) as archive:
            entries = archive.infolist()
            if len(entries) > 128 or len({entry.filename for entry in entries}) != len(entries):
                raise CfdError("The generated CFD package has invalid entries.", "invalid_package", 500)
            if "native-context.json" in archive.namelist():
                raise CfdError("The generated CFD package already has account context.", "invalid_package", 500)
            info = archive.getinfo("manifest.json")
            if info.file_size > 2 * 1024 * 1024:
                raise CfdError("The generated manifest exceeds its byte budget.", "invalid_package", 500)
            manifest = decode_json(archive.read(info), 2 * 1024 * 1024)
            case_hash = manifest.get("caseHash") if type(manifest) is dict else None
            if not isinstance(case_hash, str) or not re.fullmatch("[a-f0-9]{64}", case_hash):
                raise CfdError("The generated CFD package has no valid case hash.", "invalid_package", 500)
            sidecar = ZipInfo("native-context.json", date_time=(2026, 1, 1, 0, 0, 0))
            sidecar.external_attr = (stat.S_IFREG | 0o600) << 16
            archive.writestr(sidecar, json.dumps(native_context, separators=(",", ":")).encode("utf-8"),
                             compress_type=ZIP_DEFLATED)
    except (BadZipFile, KeyError, RuntimeError) as exc:
        raise CfdError("The generated CFD package is invalid.", "invalid_package", 500) from exc
    return stream.getvalue(), case_hash
