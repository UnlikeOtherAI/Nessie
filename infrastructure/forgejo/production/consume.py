"""Consume the signed, verified-main release on the production host."""

import fcntl
import hashlib
import json
import os
import re
import subprocess
import tarfile
import tempfile
from pathlib import Path

STATE = Path("/var/lib/nessie-deployment")
RELEASE = Path("/srv/nessie")
REGISTRY = "build1.unlikeotherai.com"
PREFIX = REGISTRY + "/unlikeotherai/nessie"
CHANNEL = PREFIX + "-deployment:verified-main"
IMAGES = {"nessie-api": "app", "nessie-worker": "app", "nessie-admin": "admin", "nessie-web": "web"}


def run(args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def live_images():
    tags = set()
    missing = False
    for service, image in IMAGES.items():
        ids = subprocess.check_output(["docker", "ps", "-q", "--filter",
                                      "label=com.docker.compose.project=compose",
                                      "--filter", "label=com.docker.compose.service=" + service], text=True).split()
        if not ids:
            missing = True
            continue
        for ref in subprocess.check_output(["docker", "inspect", "--format", "{{.Config.Image}}", *ids],
                                           text=True).splitlines():
            expected = PREFIX + "-" + image + ":"
            match = re.fullmatch(re.escape(expected) + r"([0-9a-f]{40})(?:@sha256:[0-9a-f]{64})?", ref)
            if not match:
                raise ValueError(f"Unknown production image for {service}")
            tags.add(match[1])
    return tags, missing


def predecessor(tags, missing, pending):
    if pending and tags <= {pending["base"], pending["sha"]}:
        return pending["base"]
    if missing or len(tags) != 1:
        raise ValueError("Production service revisions disagree outside an automatic rollout")
    return next(iter(tags))


def atomic_json(path, value):
    tmp = path.with_suffix(".next")
    with tmp.open("w") as f:
        json.dump(value, f)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)


def signed_manifest(container, work):
    for name in ("release.json", "release.sig"):
        run(["docker", "cp", container + ":/" + name, work / name])
    run(["openssl", "dgst", "-sha256", "-verify", STATE / "forgejo-publisher.pub",
         "-signature", work / "release.sig", work / "release.json"])
    return json.loads((work / "release.json").read_text())


def apply(container, work, manifest):
    sha = manifest["sha"]
    if (not re.fullmatch("[0-9a-f]{40}", sha) or set(manifest["images"]) != set(IMAGES.values())
            or not all(re.fullmatch("sha256:[a-f0-9]{64}", digest) for digest in manifest["images"].values())):
        raise ValueError("Invalid signed release identity")
    with open("/var/lock/nessie-redeploy.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        pending_file = STATE / "forgejo-pending.json"
        pending = json.loads(pending_file.read_text()) if pending_file.exists() else None
        success = STATE / "forgejo-deployed.json"
        tags, missing = live_images()
        base = predecessor(tags, missing, pending)
        if base == sha or (not pending and success.exists() and json.loads(success.read_text())["sha"] == sha):
            print(f"{sha} already deployed")
            return
        if base not in manifest["ancestors"]:
            print(f"Published {sha} does not advance live revision {base}")
            return
        if pending and pending["sha"] != sha and pending["sha"] not in manifest["ancestors"]:
            raise ValueError("Published revision predates the in-progress rollout")
        image_ids = {}
        for image, digest in manifest["images"].items():
            ref = PREFIX + "-" + image
            run(["docker", "pull", ref + ":" + sha])
            repo_digests = json.loads(subprocess.check_output(["docker", "image", "inspect", "--format",
                                                               "{{json .RepoDigests}}", ref + ":" + sha]))
            if ref + "@" + digest not in repo_digests:
                raise ValueError(f"Registry digest does not match verified {image}")
            image_ids[image] = subprocess.check_output(["docker", "image", "inspect", "--format",
                                                        "{{.Id}}", ref + "@" + digest], text=True).strip()
        archive = work / "source.tar.gz"
        run(["docker", "cp", container + ":/source.tar.gz", archive])
        with archive.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != manifest["checksum"]:
                raise ValueError("Release source checksum mismatch")
        tree = work / "source"
        tree.mkdir()
        with tarfile.open(archive, "r:gz") as tar:
            tar.extractall(tree, filter="data")
        compose = tree / "infrastructure/compose"
        if (compose / "deployment-lock-protocol").read_text().strip() != "1":
            raise ValueError("Unsupported release lock protocol")
        guard = STATE / "credential-authority-guard-v2.sh"
        run(["bash", guard, "check-source"], input=(compose / "deployment-compatibility").read_bytes())
        run(["bash", guard, "check-image", PREFIX + "-app:" + sha])
        atomic_json(pending_file, {"sha": sha, "base": base})
        run(["rsync", "-a", "--delete", "--exclude=.git", "--exclude=.env", "--exclude=.env.infisical",
             "--exclude=node_modules", "--exclude=dist", "--exclude=.worktrees", "--exclude=.turbo",
             "--exclude=.deployment-policy", "--exclude=*.tsbuildinfo", "--exclude=/*.png",
             "--exclude=/admin/*.png", str(tree) + "/", str(RELEASE) + "/"])
        # The protected launcher checks fd 9, the source marker and the pulled
        # image before dispatching the release's regular health-gated rollout.
        os.dup2(lock.fileno(), 9)
        try:
            run(["bash", STATE / "promote-compatible-v3.sh", RELEASE], pass_fds=(9,),
                env={**os.environ, "_NESSIE_DEPLOY_LOCK_INHERITED": "1",
                     **{"NESSIE_" + name.upper() + "_DIGEST": d for name, d in manifest["images"].items()},
                     "NESSIE_IMAGE_REPO": PREFIX, "NESSIE_IMAGE_TAG": sha})
        finally:
            if lock.fileno() != 9:
                os.close(9)
        if live_images() != ({sha}, False):
            raise ValueError("Running service revisions do not match the promoted release")
        for service, image in IMAGES.items():
            ids = subprocess.check_output(["docker", "ps", "-q", "--filter", "label=com.docker.compose.project=compose",
                                           "--filter", "label=com.docker.compose.service=" + service], text=True).split()
            if not ids or set(subprocess.check_output(["docker", "inspect", "--format", "{{.Image}}", *ids],
                                                       text=True).split()) != {image_ids[image]}:
                raise ValueError(f"Running image does not match signed digest for {service}")
        atomic_json(success, {"sha": sha, "run": manifest["run"]})
        pending_file.unlink()
        print(f"Deployed {sha} from CI run {manifest['run']}")


def main():
    with tempfile.TemporaryDirectory(prefix="forgejo-deploy-", dir=STATE) as directory:
        work = Path(directory)
        config = work / "docker"
        config.mkdir(mode=0o700)
        os.environ["DOCKER_CONFIG"] = str(config)
        with (STATE / "forgejo-registry-pull-token").open("rb") as token:
            run(["docker", "login", REGISTRY, "-u", "uoa-admin", "--password-stdin"], stdin=token,
                stdout=subprocess.DEVNULL)
        pull = subprocess.run(["docker", "pull", CHANNEL], capture_output=True, text=True)
        if pull.returncode and ("manifest unknown" in pull.stderr.lower() or
                                pull.stderr.rstrip().endswith(CHANNEL + ": not found")):
            print("Waiting for the first verified main release")
            return
        if pull.returncode:
            raise RuntimeError("Could not pull verified-main: " + pull.stderr.strip())
        container = subprocess.check_output(["docker", "create", "--network", "none", CHANNEL], text=True).strip()
        try:
            apply(container, work, signed_manifest(container, work))
        finally:
            run(["docker", "rm", "-v", container], stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    main()
