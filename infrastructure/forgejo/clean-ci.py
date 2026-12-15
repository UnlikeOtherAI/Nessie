"""Delete what build-1's CI no longer needs. Each rule names what it keeps; the rest of that store goes.

Runs after every merge and every ten minutes (nessie-ci-clean.timer).
"""

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

DATABASE = "/srv/forgejo/data/gitea/gitea.db"
CACHE = Path("/var/cache/nessie-forgejo/shared")
LOCAL_CACHE = Path("/var/cache/nessie-forgejo/local")
LOCAL_CACHE_MAX_AGE_S = 7 * 24 * 3600
STAGING_MAX_AGE_S = 2 * 3600
KEEP_WORKSPACES = 4
KEEP_PRISMA = 5
KEEP_TSBUILDINFO = 8
ATOMIC_BUILDX_DIRS = {"buildx-app", "buildx-admin", "buildx-web"}
DISPATCH = "/run/lock/nessie-ci-dispatch"  # run-ci-job.sh claims a job under this lock
REGISTRY = "build1.unlikeotherai.com"
PACKAGES = "http://127.0.0.1:3000/api/v1/packages/UnlikeOtherAI"
IMAGES = ("nessie-app", "nessie-admin", "nessie-web")
RELEASES = 5
RECORD = re.compile(rb'\{"id":\d+,"repo":[^{}]*\}')
INDEX, LAYER = "index-", "buildkit-blob-1-"
DRY_RUN = "--dry-run" in sys.argv
WORKER_ONLY = "--worker-only" in sys.argv or os.environ.get("NESSIE_CI_WORKER_ONLY") == "1"


def entries(raw):
    """The cache server's records, by id, read from the bytes of its database.

    The server keeps the database locked while it runs, so the JSON records are
    read straight from its pages. A rewritten page can still show an older copy
    of a record: the copy used last wins, and a record of an entry that is gone
    names a file that is no longer there.
    """
    found = {}
    for match in RECORD.finditer(raw):
        try:
            entry = json.loads(match.group())
        except ValueError:
            continue
        known = found.get(entry["id"])
        if known is None or entry["usedAt"] >= known["usedAt"]:
            found[entry["id"]] = entry
    return found


def unused(found, since, layers_of):
    """The ids of cache entries nothing has saved or used since the last verified run began.

    Installed dependencies, Turbo outputs and image layers that run used stay,
    whatever their age. So do the newest layer index of each image and every
    layer it names, because BuildKit fails a build whose index names a missing
    layer. `layers_of(id)` returns the layer digests an index entry names.
    """
    complete = [entry for entry in found.values() if entry["complete"]]
    newest = {}
    for entry in complete:
        image = entry["key"].split("#")[0]
        if entry["key"].startswith(INDEX) and (image not in newest or entry["id"] > newest[image]["id"]):
            newest[image] = entry
    kept = {entry["id"] for entry in newest.values()}
    layers = {LAYER + digest for entry in newest.values() for digest in layers_of(entry["id"])}
    return sorted(entry["id"] for entry in complete
                  if max(entry["usedAt"], entry["createdAt"]) < since
                  and entry["id"] not in kept and entry["key"] not in layers)


def expired(versions):
    """The registry versions to delete: everything older than an image's newest RELEASES published commits.

    A version pushed with a commit's tag (a platform manifest, an attestation)
    was created just before that tag, so the newest deleted tag dates them all.
    """
    def when(version):
        return datetime.fromisoformat(version["created_at"])

    gone = []
    for image in IMAGES:
        mine = [version for version in versions if version["name"] == image]
        tags = sorted((version for version in mine if re.fullmatch("[0-9a-f]{40}", version["version"])),
                      key=when, reverse=True)
        if len(tags) > RELEASES:
            gone += [version for version in mine if when(version) <= when(tags[RELEASES])]
    return gone


def last_verified_run(db):
    """When the newest merge queue run that passed began, and how many jobs are running now."""
    began = db.execute("""
        SELECT a.started FROM action_run a JOIN repository r ON r.id = a.repo_id
        WHERE lower(r.owner_name) = 'unlikeotherai' AND r.lower_name = 'nessie' AND a.workflow_id = 'ci.yml'
          AND a.trigger_event = 'push' AND a.ref LIKE 'refs/heads/queue/%' AND a.status = 1
        ORDER BY a.id DESC LIMIT 1
    """).fetchone()
    running = db.execute("SELECT count(*) FROM action_run_job WHERE status = 6").fetchone()[0]
    return began and began[0], running


def clean_cache(since, running):
    """Entries are deleted only while no job runs, so none can be reading or about to reuse one."""
    import fcntl

    def blob(number):
        return CACHE / "cache" / f"{number % 0xff:02x}" / str(number)

    def layers_of(number):
        try:
            return {digest.decode() for digest in re.findall(rb"sha256:[0-9a-f]{64}", blob(number).read_bytes())}
        except FileNotFoundError:
            return set()

    if not since or running:
        return print("cache: left alone; " + ("a job is running" if since else "no merge queue run has passed yet"))
    with open(DISPATCH, "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # no slot takes a new job while this is held
        for _ in range(20):  # the slots of a run that just ended are still tidying up
            if not any(path.stat().st_size for path in Path("/run").glob("nessie-ci-*/claim")):
                break
            time.sleep(1)
        else:
            return print("cache: left alone; a slot holds a job")
        found = entries((CACHE / "bolt.db").read_bytes())
        freed = count = 0
        for number in unused(found, since, layers_of):
            if blob(number).exists():
                freed, count = freed + blob(number).stat().st_size, count + 1
                if not DRY_RUN:
                    # The server drops the record of a missing file the next time a job asks for it.
                    blob(number).unlink()
        print(f"cache: {'would delete' if DRY_RUN else 'deleted'} {count} of {len(found)} entries, {freed >> 20} MiB")
        clean_local_cache(LOCAL_CACHE, time.time() - LOCAL_CACHE_MAX_AGE_S)


def _rm_path(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path, ignore_errors=True)
    else:
        path.unlink(missing_ok=True)


def _prune_keep_newest(directory, match_fn, keep, stale_tmp_cutoff):
    """Keep the newest `keep` matching entries and remove stale `.tmp-*` leftovers."""
    if not directory.is_dir():
        return 0
    removed = 0
    matched = []
    for child in directory.iterdir():
        try:
            mtime = child.stat().st_mtime
        except FileNotFoundError:
            continue
        if child.name.startswith(".tmp-") and mtime < stale_tmp_cutoff:
            removed += 1
            if not DRY_RUN:
                _rm_path(child)
        elif match_fn(child):
            matched.append((mtime, child))
    matched.sort(key=lambda item: item[0], reverse=True)
    for _, stale in matched[keep:]:
        removed += 1
        if not DRY_RUN:
            _rm_path(stale)
    return removed


def clean_local_cache(root, cutoff_ts, now_ts=None):
    """Prune host-mounted caches safely without corrupting atomic unpacked workspaces or BuildKit dirs."""
    if not root.exists():
        return
    now_ts = time.time() if now_ts is None else now_ts
    stale_tmp_cutoff = now_ts - STAGING_MAX_AGE_S
    removed_dirs = 0

    # 1. Remove orphaned BuildKit staging dirs (`buildx-*-new-*`) left by cancelled/crashed runs.
    for child in root.iterdir():
        if re.match(r"^buildx-.+-new-", child.name):
            try:
                if child.stat().st_mtime < stale_tmp_cutoff:
                    removed_dirs += 1
                    if not DRY_RUN:
                        _rm_path(child)
            except FileNotFoundError:
                pass

    # 2. Atomic caches: prune whole entries by recency, never individual files inside them.
    ws_dir = root / "workspaces"
    if ws_dir.is_dir():
        removed_dirs += _prune_keep_newest(
            ws_dir, lambda p: p.is_dir() and p.name.startswith("unpacked-v2-"), KEEP_WORKSPACES, stale_tmp_cutoff
        )
        for legacy in ws_dir.glob("ws-*.tar"):
            removed_dirs += 1
            if not DRY_RUN:
                _rm_path(legacy)

    removed_dirs += _prune_keep_newest(
        root / "prisma", lambda p: p.is_file() and p.name.startswith("prisma-v1-"), KEEP_PRISMA, stale_tmp_cutoff
    )
    removed_dirs += _prune_keep_newest(
        root / "tsbuildinfo",
        lambda p: p.is_dir() and p.name != "latest" and not p.name.startswith(".tmp-"),
        KEEP_TSBUILDINFO,
        stale_tmp_cutoff,
    )

    # 3. File-level caches (`turbo`, `compile-cache`, `pnpm-store`): prune files untouched past cutoff_ts.
    freed = count = 0
    for bucket in ("turbo", "compile-cache", "pnpm-store"):
        bucket_dir = root / bucket
        if not bucket_dir.is_dir():
            continue
        for path in sorted(bucket_dir.rglob("*"), reverse=True):
            try:
                st = path.lstat()
            except FileNotFoundError:
                continue
            if path.is_file() and max(st.st_mtime, st.st_atime) < cutoff_ts:
                freed += st.st_size
                count += 1
                if not DRY_RUN:
                    path.unlink(missing_ok=True)
            elif path.is_dir() and not path.is_symlink():
                try:
                    if not any(path.iterdir()) and not DRY_RUN:
                        path.rmdir()
                except OSError:
                    pass
    action = "would delete" if DRY_RUN else "deleted"
    print(f"local-cache: {action} {removed_dirs} stale store(s) and {count} file(s), {freed >> 20} MiB")


def clean_registry():
    login = json.loads(Path("/root/.docker/config.json").read_text())["auths"][REGISTRY]["auth"]

    def call(method, path):
        request = urllib.request.Request(PACKAGES + path, method=method, headers={"Authorization": "Basic " + login})
        with urllib.request.urlopen(request, timeout=60) as response:
            text = response.read()
        return json.loads(text) if text else None

    versions, page = [], 1
    while True:
        batch = call("GET", f"?type=container&limit=50&page={page}")
        versions += batch
        if len(batch) < 50:
            break
        page += 1
    for version in expired(versions):
        print(f"registry: {'would delete' if DRY_RUN else 'deleting'} {version['name']}:{version['version'][:19]}")
        if not DRY_RUN:
            call("DELETE", f"/container/{version['name']}/{urllib.parse.quote(version['version'], safe='')}")


def clean_docker():
    """The host's own Docker keeps no build cache, no untagged image and no copy of a production image."""
    listed = subprocess.run(["docker", "images", "--format", "{{.Repository}}:{{.Tag}}"],
                            check=True, capture_output=True, text=True).stdout.split()
    copies = [name for name in listed if any(name.startswith(f"{REGISTRY}/unlikeotherai/{image}:") for image in IMAGES)]
    commands = [["docker", "image", "prune", "-f"], ["docker", "builder", "prune", "-af"]]
    if copies:
        commands.insert(0, ["docker", "rmi", *copies])
    for command in commands:
        if DRY_RUN:
            print("docker: would run " + " ".join(command))
        else:
            subprocess.run(command, check=True, stdout=subprocess.DEVNULL)


def clean_worker_local():
    """On build-only worker nodes (`build2`..`buildN`), prune local NVMe caches while idle."""
    if any(path.stat().st_size for path in Path("/run").glob("nessie-ci-*/claim")):
        return print("local-cache: left alone; a slot holds a job")
    clean_local_cache(LOCAL_CACHE, time.time() - LOCAL_CACHE_MAX_AGE_S)


def main():
    failed = False
    if WORKER_ONLY:
        steps = (clean_worker_local, clean_docker)
    else:
        with sqlite3.connect(f"file:{DATABASE}?mode=ro", uri=True) as db:
            since, running = last_verified_run(db)
        steps = (lambda: clean_cache(since, running), clean_registry, clean_docker)
    for step in steps:
        try:
            step()
        except Exception as error:  # one store that cannot be cleaned does not keep the others full
            failed = True
            print(f"{type(error).__name__}: {error}", file=sys.stderr)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
