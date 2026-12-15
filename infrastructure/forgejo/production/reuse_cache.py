"""Trusted root-owned read-only cache of verified Forgejo main production image archives.

Only `production/publish.py` writes to this store, sourcing bytes exclusively from
authoritative Forgejo `publish-images.yml` `refs/heads/main` artifacts verified via
SQLite metadata and `skopeo inspect`. CI runner slots mount the directory read-only
at `/cache/nessie-ci-verified-images:ro` so PR jobs can never tamper with metadata or bytes.
"""

from datetime import datetime, timezone
import hashlib
import json
import os
import re
import secrets
import stat
import time
from pathlib import Path

REUSE_CACHE = Path("/var/cache/nessie-forgejo/verified-production-images")
REUSE_SCHEMA = 2
REUSE_PROVENANCE = "forgejo-publisher"
REUSE_WORKFLOW = "publish-images.yml"
REUSE_REF = "refs/heads/main"
REUSE_KEEP_ENTRIES = 3
REUSE_MAX_AGE_S = 48 * 3600
REUSE_STAGING_MAX_AGE_S = 2 * 3600
IMAGES = ("app", "admin", "web")
REPOSITORY = "UnlikeOtherAI/Nessie"


def _iso_utc(ts):
    return datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_iso_utc(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _expected_owner_ids(expected_uid=None, expected_gid=None):
    if hasattr(os, "geteuid"):
        return (
            os.geteuid() if expected_uid is None else expected_uid,
            os.getegid() if expected_gid is None else expected_gid,
        )
    return None, None


def ensure_trusted_dir(path, expected_uid=None, expected_gid=None, create=True):
    """Create or verify a non-symlink directory owned by expected uid/gid with mode 0755."""
    path = Path(path)
    if path.is_symlink():
        raise ValueError(f"Refusing symlinked reuse cache directory: {path}")
    if not path.exists():
        if not create:
            return None
        if path.parent != path and path.parent.is_symlink():
            raise ValueError(f"Refusing symlinked reuse cache parent: {path.parent}")
        missing = []
        cursor = path
        while not cursor.exists() and cursor.parent != cursor:
            if cursor.is_symlink():
                raise ValueError(f"Refusing symlinked reuse cache ancestor: {cursor}")
            missing.append(cursor)
            cursor = cursor.parent
        for directory in reversed(missing):
            directory.mkdir(mode=0o755, exist_ok=True)
            if hasattr(os, "chmod"):
                os.chmod(directory, 0o755)
    st = os.lstat(path)
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
        raise ValueError(f"Refusing non-directory reuse cache path: {path}")
    uid, gid = _expected_owner_ids(expected_uid, expected_gid)
    if uid is not None:
        if st.st_uid != uid or st.st_gid != gid:
            raise ValueError(
                f"Refusing reuse cache directory owned by {st.st_uid}:{st.st_gid} (expected {uid}:{gid}): {path}"
            )
        mode = stat.S_IMODE(st.st_mode)
        if mode & 0o022:
            raise ValueError(f"Refusing group/world-writable reuse cache directory ({oct(mode)}): {path}")
        if mode & 0o1000:
            raise ValueError(f"Refusing sticky reuse cache directory ({oct(mode)}): {path}")
        if mode != 0o755:
            os.chmod(path, 0o755)
    return path


def _open_new_file(path, mode=0o600):
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_BINARY"):
        flags |= os.O_BINARY
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    return os.open(path, flags, mode)


def _set_readable_file_mode(fd, path):
    if hasattr(os, "fchmod"):
        os.fchmod(fd, 0o644)
    elif hasattr(os, "chmod"):
        os.chmod(path, 0o644)


def is_valid_staged_entry(image_dir, key, name, sha, run_id, now_unix, expected_uid=None, expected_gid=None):
    """Return True when both metadata and archive are intact, owned, non-symlink, and unexpired."""
    meta_path = Path(image_dir) / f"{key}.json"
    tar_path = Path(image_dir) / f"{key}.tar"
    uid, gid = _expected_owner_ids(expected_uid, expected_gid)
    for file_path in (meta_path, tar_path):
        try:
            st = os.lstat(file_path)
        except OSError:
            return False
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
            return False
        if uid is not None:
            mode = stat.S_IMODE(st.st_mode)
            if st.st_uid != uid or st.st_gid != gid or (mode & 0o022) or (mode & 0o7000) or (mode & 0o004) == 0:
                return False
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        tar_size = os.lstat(tar_path).st_size
    except (OSError, ValueError):
        return False
    exp_ts = _parse_iso_utc(meta.get("expiresAt"))
    return (
        meta.get("schema") == REUSE_SCHEMA
        and meta.get("provenance") == REUSE_PROVENANCE
        and meta.get("repository") == REPOSITORY
        and meta.get("workflow") == REUSE_WORKFLOW
        and meta.get("ref") == REUSE_REF
        and meta.get("name") == name
        and meta.get("sha") == sha
        and str(meta.get("runId")) == str(run_id)
        and isinstance(meta.get("sha256"), str)
        and bool(re.fullmatch("[0-9a-f]{64}", meta["sha256"]))
        and isinstance(meta.get("size"), int)
        and meta["size"] > 0
        and meta["size"] == tar_size
        and exp_ts is not None
        and now_unix < exp_ts
    )


def prune_reuse_cache_dir(
    image_dir,
    *,
    keep=REUSE_KEEP_ENTRIES,
    protect_key="",
    now=None,
    expected_uid=None,
    expected_gid=None,
):
    """Keep at most `keep` newest unexpired entries in one verified image directory."""
    image_dir = ensure_trusted_dir(image_dir, expected_uid=expected_uid, expected_gid=expected_gid, create=False)
    if image_dir is None:
        return 0
    now_unix = int(time.time()) if now is None else int(now)
    stale_cutoff = now_unix - REUSE_STAGING_MAX_AGE_S
    removed = 0
    meta_entries = []
    known_tars = set()

    for child in list(image_dir.iterdir()):
        try:
            st = os.lstat(child)
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(st.st_mode):
            child.unlink(missing_ok=True)
            removed += 1
            continue
        if not stat.S_ISREG(st.st_mode):
            continue
        if child.name.startswith(".tmp-"):
            if st.st_mtime < stale_cutoff:
                child.unlink(missing_ok=True)
                removed += 1
            continue
        if not child.name.endswith(".json"):
            continue
        stem = child.name[:-5]
        tar_name = stem + ".tar"
        tar_path = image_dir / tar_name
        known_tars.add(tar_name)
        sort_ts = st.st_mtime
        run_sort = 0
        valid = False
        try:
            tar_st = os.lstat(tar_path)
            if stat.S_ISREG(tar_st.st_mode) and not stat.S_ISLNK(tar_st.st_mode):
                data = json.loads(child.read_text(encoding="utf-8"))
                saved_ts = _parse_iso_utc(data.get("savedAt"))
                exp_ts = _parse_iso_utc(data.get("expiresAt"))
                if saved_ts is not None:
                    sort_ts = saved_ts
                if str(data.get("runId", "")).isdigit():
                    run_sort = int(data["runId"])
                if (
                    data.get("schema") == REUSE_SCHEMA
                    and data.get("provenance") == REUSE_PROVENANCE
                    and exp_ts is not None
                    and now_unix < exp_ts
                    and isinstance(data.get("size"), int)
                    and data["size"] == tar_st.st_size
                ):
                    valid = True
        except (OSError, ValueError, TypeError):
            valid = False
        meta_entries.append((sort_ts, run_sort, valid, stem, child, tar_path))

    for child in list(image_dir.iterdir()):
        if not child.name.endswith(".tar") or child.name.startswith(".tmp-") or child.name in known_tars:
            continue
        try:
            st = os.lstat(child)
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(st.st_mode) or (stat.S_ISREG(st.st_mode) and st.st_mtime < stale_cutoff):
            child.unlink(missing_ok=True)
            removed += 1

    meta_entries.sort(key=lambda item: (item[0], item[1]), reverse=True)
    kept = 0
    for _, _, valid, stem, json_path, tar_path in meta_entries:
        if valid and (stem == protect_key or kept < keep):
            kept += 1
            continue
        # Remove metadata before archive bytes so concurrent readers never see a dangling record.
        json_path.unlink(missing_ok=True)
        tar_path.unlink(missing_ok=True)
        removed += 1
    return removed


def prune_reuse_cache(cache_root=REUSE_CACHE, *, keep=REUSE_KEEP_ENTRIES, now=None, expected_uid=None, expected_gid=None):
    cache_root = ensure_trusted_dir(cache_root, expected_uid=expected_uid, expected_gid=expected_gid, create=False)
    if cache_root is None:
        return 0
    removed = 0
    for name in IMAGES:
        removed += prune_reuse_cache_dir(
            cache_root / name,
            keep=keep,
            now=now,
            expected_uid=expected_uid,
            expected_gid=expected_gid,
        )
    return removed


def stage_verified_reuse_image(
    archive,
    *,
    name,
    sha,
    run_id,
    expired_unix,
    cache_root=REUSE_CACHE,
    workflow=REUSE_WORKFLOW,
    ref=REUSE_REF,
    repository=REPOSITORY,
    keep=REUSE_KEEP_ENTRIES,
    now=None,
    expected_uid=None,
    expected_gid=None,
):
    """Atomically stage an already-verified main image archive into the root-owned read-only cache."""
    if (
        name not in IMAGES
        or not re.fullmatch("[0-9a-f]{40}", sha or "")
        or not isinstance(run_id, int)
        or run_id <= 0
        or workflow != REUSE_WORKFLOW
        or ref != REUSE_REF
    ):
        raise ValueError("Invalid verified reuse image identity")
    now_unix = int(time.time()) if now is None else int(now)
    effective_expiry = min(int(expired_unix), now_unix + REUSE_MAX_AGE_S)
    if effective_expiry <= now_unix:
        return None

    ensure_trusted_dir(cache_root, expected_uid=expected_uid, expected_gid=expected_gid, create=True)
    image_dir = ensure_trusted_dir(Path(cache_root) / name, expected_uid=expected_uid, expected_gid=expected_gid, create=True)

    key = f"{run_id}-{sha}"
    tar_path = image_dir / f"{key}.tar"
    meta_path = image_dir / f"{key}.json"
    if tar_path.is_symlink() or meta_path.is_symlink():
        raise ValueError(f"Refusing symlinked reuse cache target: {key}")

    suffix = f"{os.getpid()}-{secrets.token_hex(6)}"
    tmp_tar = image_dir / f".tmp-{key}-{suffix}.tar"
    tmp_meta = image_dir / f".tmp-{key}-{suffix}.json"
    try:
        digest = hashlib.sha256()
        size = 0
        tar_fd = _open_new_file(tmp_tar, 0o600)
        try:
            dest_file = os.fdopen(tar_fd, "wb")
        except Exception:
            os.close(tar_fd)
            raise
        with dest_file as dest, Path(archive).open("rb") as src:
            while True:
                chunk = src.read(1024 * 1024)
                if not chunk:
                    break
                digest.update(chunk)
                dest.write(chunk)
                size += len(chunk)
            dest.flush()
            _set_readable_file_mode(dest.fileno(), tmp_tar)
        if size <= 0:
            raise ValueError(f"Verified image archive for {name} is empty")
        if tar_path.is_symlink():
            raise ValueError(f"Refusing symlinked reuse cache archive: {tar_path}")
        os.replace(tmp_tar, tar_path)

        meta = dict(
            schema=REUSE_SCHEMA,
            provenance=REUSE_PROVENANCE,
            repository=repository,
            workflow=workflow,
            ref=ref,
            name=name,
            sha=sha,
            runId=str(run_id),
            savedAt=_iso_utc(now_unix),
            expiresAt=_iso_utc(effective_expiry),
            size=size,
            sha256=digest.hexdigest(),
        )
        payload = (json.dumps(meta, indent=2, sort_keys=True) + "\n").encode("utf-8")
        meta_fd = _open_new_file(tmp_meta, 0o600)
        try:
            meta_file = os.fdopen(meta_fd, "wb")
        except Exception:
            os.close(meta_fd)
            raise
        with meta_file as dest:
            dest.write(payload)
            dest.flush()
            _set_readable_file_mode(dest.fileno(), tmp_meta)
        if meta_path.is_symlink():
            raise ValueError(f"Refusing symlinked reuse cache metadata: {meta_path}")
        os.replace(tmp_meta, meta_path)
        prune_reuse_cache_dir(
            image_dir,
            keep=keep,
            protect_key=key,
            now=now_unix,
            expected_uid=expected_uid,
            expected_gid=expected_gid,
        )
        return meta
    finally:
        tmp_tar.unlink(missing_ok=True)
        tmp_meta.unlink(missing_ok=True)
