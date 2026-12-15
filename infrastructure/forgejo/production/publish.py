"""Publish verified Forgejo CI images and a signed source bundle on build-1."""

import gzip
import hashlib
import json
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

from reuse_cache import (
    REUSE_CACHE,
    REUSE_REF,
    REUSE_WORKFLOW,
    is_valid_staged_entry,
    prune_reuse_cache,
    stage_verified_reuse_image,
)

DATA = Path("/srv/forgejo/data")
REPOS = DATA / "git/repositories/unlikeotherai"
ARTIFACTS = DATA / "gitea/actions_artifacts"
STATE = Path("/var/lib/nessie-production-publisher")
PREFIX = "build1.unlikeotherai.com/unlikeotherai/nessie"
CHANNEL = PREFIX + "-deployment:verified-main"
IMAGES = ("app", "admin", "web")
SUBMODULES = {"executor": "nessie-computer", "vendor/kelpie": "kelpie"}
REPOSITORY = "UnlikeOtherAI/Nessie"
QUEUE = "refs/heads/queue/"


def git(*args, repo=None, **kwargs):
    directory = str(repo or REPOS / "nessie.git")
    return subprocess.run(["git", "-c", "safe.directory=" + directory,
                           "--git-dir=" + directory, *args], check=True, **kwargs)


def git_text(*args):
    return git(*args, stdout=subprocess.PIPE, text=True).stdout.strip()


def verified_main_image_runs(db, now=None):
    """Return the newest trusted successful publish-images.yml main run per commit SHA."""
    now_unix = int(time.time()) if now is None else int(now)
    runs_by_sha = {}
    for img_run_id, img_sha in db.execute("""
        SELECT a.id, a.commit_sha FROM action_run a
        JOIN repository r ON r.id=a.repo_id
        WHERE lower(r.owner_name)='unlikeotherai' AND r.lower_name='nessie'
          AND a.workflow_id='publish-images.yml' AND a.workflow_directory IN ('.github/workflows','.forgejo/workflows')
          AND a.event='push' AND a.trigger_event='push' AND NOT a.is_fork_pull_request
          AND NOT a.need_approval AND a.ref='refs/heads/main'
          AND (a.workflow_source_commit IS NULL OR a.workflow_source_commit=a.commit_sha)
          AND a.status=1 ORDER BY a.id DESC
    """):
        if img_sha in runs_by_sha or not re.fullmatch("[0-9a-f]{40}", img_sha):
            continue
        img_files = {}
        img_expiries = {}
        for name, path, encoding, expired_unix in db.execute("""
            SELECT f.artifact_name,f.storage_path,f.content_encoding,f.expired_unix FROM action_artifact f
            JOIN action_run a ON a.id=f.run_id AND a.repo_id=f.repo_id AND a.commit_sha=f.commit_sha
            WHERE a.id=? AND f.status=2 AND f.expired_unix>? AND
              (f.artifact_path='image.tar' OR
               (f.content_encoding='application/zip' AND f.artifact_path=f.artifact_name||'.zip'))
        """, (img_run_id, now_unix)):
            img_files[name] = (path, encoding)
            img_expiries[name] = int(expired_unix)
        if all("production-image-" + name in img_files for name in IMAGES):
            runs_by_sha[img_sha] = dict(
                run_id=int(img_run_id),
                sha=img_sha,
                workflow=REUSE_WORKFLOW,
                ref=REUSE_REF,
                files=img_files,
                expiries=img_expiries,
            )
    return runs_by_sha


def evidence(db, live):
    commits = []
    for line in git_text("log", "-100", "--first-parent", "--format=%H %T %P", "refs/heads/main").splitlines():
        sha, tree, *parents = line.split()
        commits.append(dict(sha=sha, tree=tree, parents=parents))
    rows = db.execute("""
        SELECT a.id,a.ref,a.commit_sha,a.status FROM action_run a
        JOIN repository r ON r.id=a.repo_id
        WHERE lower(r.owner_name)='unlikeotherai' AND r.lower_name='nessie'
          AND a.workflow_id='ci.yml' AND a.workflow_directory IN ('.github/workflows','.forgejo/workflows')
          AND a.event='push' AND a.trigger_event='push' AND NOT a.is_fork_pull_request
          AND NOT a.need_approval AND a.ref LIKE 'refs/heads/%'
          AND (a.workflow_source_commit IS NULL OR a.workflow_source_commit=a.commit_sha)
          AND a.status IN (1,2) ORDER BY a.id DESC
    """)
    # Post-merge image builds (`publish-images.yml` on refs/heads/main) supply
    # production-image-{app,admin,web} artifacts for commits verified by PR CI.
    image_runs_by_sha = verified_main_image_runs(db)

    main, branches, artifacts = [], [], {}
    repository = {"full_name": REPOSITORY}
    for run_id, ref, sha, status in rows:
        # The merge queue verifies a commit before main moves to it, so its run
        # on that commit is main's own run of it (docs/standards/forgejo.md).
        bucket = main if ref == "refs/heads/main" or ref.startswith(QUEUE) else branches
        if len(bucket) >= 100 or not re.fullmatch("[0-9a-f]{40}", sha):
            continue
        files = {}
        for name, path, encoding in db.execute("""
            SELECT f.artifact_name,f.storage_path,f.content_encoding FROM action_artifact f
            JOIN action_run a ON a.id=f.run_id AND a.repo_id=f.repo_id AND a.commit_sha=f.commit_sha
            WHERE a.id=? AND f.status=2 AND f.expired_unix>? AND
              (f.artifact_path='image.tar' OR
               (f.content_encoding='application/zip' AND f.artifact_path=f.artifact_name||'.zip'))
        """, (run_id, int(time.time()))):
            files[name] = (path, encoding)
        if all("production-image-" + name in files for name in IMAGES):
            artifacts[run_id] = files
        elif bucket is main and status == 1 and sha in image_runs_by_sha:
            artifacts[run_id] = image_runs_by_sha[sha]["files"]
        run = dict(id=run_id, event="push", name="CI",
                   head_branch="main" if bucket is main else ref.removeprefix("refs/heads/"),
                   head_sha=sha, repository=repository, head_repository=repository,
                   conclusion="success" if status == 1 else "failure")
        if bucket is branches:
            if status != 1 or run_id not in artifacts:
                continue
            run["head_commit"] = {"tree_id": git_text("rev-parse", sha + "^{tree}")}
        bucket.append(run)
    inputs = dict(eventName="push", repository=REPOSITORY, ref="refs/heads/main",
                  mainSha=commits[0]["sha"], mainCommits=commits, workflowRuns=main,
                  branchRuns=branches, imageRunIds=list(artifacts), liveSha=live)
    decision = subprocess.check_output(["node", Path(__file__).with_name("gate.mjs")],
                                       text=True, input=json.dumps(inputs))
    return json.loads(decision), artifacts


def source_bundle(sha, target):
    archive = target.with_suffix("")
    git("archive", "--format=tar", "-o", archive, sha)
    for row in git_text("ls-tree", "-r", sha).splitlines():
        if not row.startswith("160000 "):
            continue
        entry, path = row.split("\t", 1)
        module = SUBMODULES[path]
        revision = entry.split()[2]
        module_repo = REPOS / (module + ".git")
        try:
            git("cat-file", "-e", revision + "^{commit}", repo=module_repo, capture_output=True)
        except subprocess.CalledProcessError:
            module_repo = target.parent / (module + ".git")
            subprocess.run(["git", "init", "--bare", "--quiet", module_repo], check=True)
            git("fetch", "--no-tags", "--depth=1", f"https://github.com/UnlikeOtherAI/{module}.git",
                revision, repo=module_repo)
        nested = git("ls-tree", "-r", revision, repo=module_repo, capture_output=True, text=True).stdout
        if any(line.startswith("160000 ") for line in nested.splitlines()):
            raise ValueError(f"Nested submodule requires a source mapping: {path}")
        part = target.parent / "module.tar"
        git("archive", "--format=tar", "--prefix=" + path + "/", "-o", part, revision, repo=module_repo)
        subprocess.run(["tar", "--concatenate", "-f", archive, part], check=True)
        part.unlink()
    with archive.open("rb") as src, target.open("wb") as dest:
        subprocess.run(["gzip", "-1", "-n"], stdin=src, stdout=dest, check=True)
    archive.unlink()


def extract_image(path, encoding, archive):
    if encoding == "application/zip":
        with zipfile.ZipFile(path) as artifact:
            if artifact.namelist() != ["image.tar"]:
                raise ValueError("Expected one CI image.tar in the Forgejo artifact")
            with artifact.open("image.tar") as src, archive.open("wb") as dest:
                shutil.copyfileobj(src, dest)
    elif encoding == "gzip":
        with gzip.open(path, "rb") as src, archive.open("wb") as dest:
            shutil.copyfileobj(src, dest)
    elif encoding in ("", None):
        archive.symlink_to(path)
    else:
        raise ValueError("Unknown Forgejo artifact encoding")


def inspect_image_revision(archive, name, source_sha):
    source = f"docker-archive:{archive}:nessie-ci-{name}:{source_sha}"
    image = json.loads(subprocess.check_output(["skopeo", "inspect", "--config", source]))
    if image["config"]["Labels"]["org.opencontainers.image.revision"] != source_sha:
        raise ValueError(f"Wrong source revision in {name} archive")
    return source


def _stage_reuse_safely(archive, reuse_spec, *, cache_root=None):
    if not reuse_spec:
        return None
    target_root = REUSE_CACHE if cache_root is None else cache_root
    try:
        return stage_verified_reuse_image(archive, cache_root=target_root, **reuse_spec)
    except Exception as error:
        print(f"Warning: skipped verified reuse cache staging for {reuse_spec.get('name')}: {error}",
              file=sys.stderr, flush=True)
        return None


def sync_verified_reuse_cache(run_info, *, work_parent=None, cache_root=None, now=None,
                              expected_uid=None, expected_gid=None):
    """Backfill missing verified reuse entries for the live main commit and prune stale entries."""
    now_unix = int(time.time()) if now is None else int(now)
    target_root = REUSE_CACHE if cache_root is None else Path(cache_root)
    temp_parent = STATE if work_parent is None else Path(work_parent)
    if run_info:
        sha = run_info["sha"]
        run_id = run_info["run_id"]
        key = f"{run_id}-{sha}"
        missing = [
            name for name in IMAGES
            if not is_valid_staged_entry(
                target_root / name, key, name, sha, run_id, now_unix,
                expected_uid=expected_uid, expected_gid=expected_gid,
            )
        ]
        if missing:
            with tempfile.TemporaryDirectory(dir=temp_parent) as temp:
                work = Path(temp)
                for name in missing:
                    artifact_name = "production-image-" + name
                    storage_path, encoding = run_info["files"][artifact_name]
                    path = (ARTIFACTS / storage_path).resolve(strict=True)
                    if not path.is_relative_to(ARTIFACTS):
                        raise ValueError("Unexpected Forgejo artifact location")
                    archive = work / "image.tar"
                    extract_image(path, encoding, archive)
                    try:
                        inspect_image_revision(archive, name, sha)
                        stage_verified_reuse_image(
                            archive,
                            name=name,
                            sha=sha,
                            run_id=run_id,
                            expired_unix=run_info["expiries"][artifact_name],
                            cache_root=target_root,
                            now=now_unix,
                            expected_uid=expected_uid,
                            expected_gid=expected_gid,
                        )
                    finally:
                        archive.unlink(missing_ok=True)
    prune_reuse_cache(target_root, now=now_unix, expected_uid=expected_uid, expected_gid=expected_gid)


def publish_image(work, name, sha, source_sha, file, reuse_spec=None):
    storage_path, encoding = file
    path = (ARTIFACTS / storage_path).resolve(strict=True)
    if not path.is_relative_to(ARTIFACTS):
        raise ValueError("Unexpected Forgejo artifact location")
    archive = work / "image.tar"
    extract_image(path, encoding, archive)
    try:
        source = inspect_image_revision(archive, name, source_sha)
        digest = work / "digest"
        subprocess.run(["skopeo", "copy", "--authfile", "/root/.docker/config.json",
                        "--digestfile", digest, source, f"docker://{PREFIX}-{name}:{sha}"], check=True)
        published_digest = digest.read_text().strip()
        _stage_reuse_safely(archive, reuse_spec)
        return published_digest
    finally:
        archive.unlink(missing_ok=True)


def main():
    receipt = STATE / "published"
    live = receipt.read_text().strip()
    if not re.fullmatch("[0-9a-f]{40}", live):
        raise ValueError("Invalid last published SHA")
    with sqlite3.connect(f"file:{DATA}/gitea/gitea.db?mode=ro", uri=True) as db:
        decision, artifacts = evidence(db, live)
        main_image_runs = verified_main_image_runs(db)
    print(decision["reason"], flush=True)
    if not decision["eligible"]:
        try:
            sync_verified_reuse_cache(main_image_runs.get(live))
        except Exception as error:
            print(f"Warning: verified reuse cache sync skipped: {error}", file=sys.stderr, flush=True)
        return
    sha, source, run = decision["sha"], decision["sourceSha"], int(decision["ciRunId"])
    parents = git_text("rev-list", "--first-parent", sha).splitlines()[1:]
    if live not in parents:
        raise ValueError("Candidate does not advance the published first-parent revision")
    if run not in artifacts:
        raise ValueError(f"Verified CI run {run} lacks one or more unexpired production image artifacts")
    files = artifacts[run]
    main_run = main_image_runs.get(sha) if source == sha else None
    if main_run and main_run["files"] != files:
        main_run = None
    with tempfile.TemporaryDirectory(dir=STATE) as temp:
        work = Path(temp)
        bundle = work / "bundle"
        bundle.mkdir()
        tar = bundle / "source.tar.gz"
        source_bundle(sha, tar)
        images = {}
        for n in IMAGES:
            artifact_name = "production-image-" + n
            reuse_spec = None
            if main_run is not None:
                reuse_spec = dict(
                    name=n,
                    sha=sha,
                    run_id=main_run["run_id"],
                    expired_unix=main_run["expiries"][artifact_name],
                )
            images[n] = publish_image(work, n, sha, source, files[artifact_name], reuse_spec=reuse_spec)
        with tar.open("rb") as f:
            checksum = hashlib.file_digest(f, "sha256").hexdigest()
        manifest = dict(sha=sha, source=source, run=run, ancestors=parents, images=images, checksum=checksum)
        (bundle / "release.json").write_text(json.dumps(manifest, sort_keys=True))
        subprocess.run(["openssl", "dgst", "-sha256", "-sign", STATE / "signing.pem", "-out",
                        bundle / "release.sig", bundle / "release.json"], check=True)
        subprocess.run(["docker", "build", "--network=none", "-t", CHANNEL, "-f", "-", bundle],
                       input=b"FROM scratch\nCOPY . /\nCMD [\"/unused\"]\n", check=True)
        with sqlite3.connect(f"file:{DATA}/gitea/gitea.db?mode=ro", uri=True) as db:
            current, available = evidence(db, live)
        if (not current["eligible"] or current["sha"] != sha or current["ciRunId"] != run
                or available.get(run) != files):
            print("CI evidence changed during publication. The next check will select a fresh candidate.")
            return
        subprocess.run(["docker", "push", CHANNEL], check=True)
        pending = STATE / "published.next"
        pending.write_text(sha + "\n")
        pending.replace(receipt)
        print(f"Published {sha} from CI run {run}")
        try:
            prune_reuse_cache(REUSE_CACHE)
        except Exception as error:
            print(f"Warning: verified reuse cache prune skipped: {error}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
