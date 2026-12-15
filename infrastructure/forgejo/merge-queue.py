"""Verify ready pull requests together on build-1, then move main to the verified commit."""

import base64
import json
import os
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

OWNER, NAME, BRANCH = "UnlikeOtherAI", "Nessie", "main"
PUBLIC = f"https://build1.unlikeotherai.com/{OWNER}/{NAME}"
SERVER = "http://127.0.0.1:3000"
API = f"{SERVER}/api/v1/repos/{OWNER}/{NAME}"
DATABASE = "/srv/forgejo/data/gitea/gitea.db"
SOURCE = "/srv/forgejo/data/git/repositories/unlikeotherai/nessie.git"
GITHUB = "https://github.com/"
STATE = Path("/var/lib/nessie-merge-queue")
# A candidate on FULL runs every check: main's tip has no verified run for a
# narrowed run to build on (scripts/ci-scope.mjs). Additional side-by-side lanes
# (`queue/lane-2`, `queue/lane-3`, ..., `queue/lane-N`) scale dynamically with
# the build fleet (`NESSIE_QUEUE_LANES` or dispatch-server `/status`).
SCOPED, FULL, LANE2 = "queue/main", "queue/full", "queue/lane-2"
HOLD, FAILED, PRIORITY, CHECK_ONLY = "hold", "queue-failed", "priority", "check-only"
LABELS = {HOLD: "#fbca04", FAILED: "#d73a4a", PRIORITY: "#0e8a16", CHECK_ONLY: "#1d76db"}
# The production scripts answer whether a main commit has finished deploying.
ROLLOUT = "/opt/nessie-promotion/infrastructure/forgejo/production/main-rollout-complete.py"
CONTEXT = "merge-queue"
MAX_BATCH = max(1, int(os.environ.get("NESSIE_QUEUE_MAX_BATCH", "8")))
DEFAULT_MAX_LANES = max(2, int(os.environ.get("NESSIE_QUEUE_LANES", "2")))
DEFAULT_MAX_SPECULATIVE = max(1, int(os.environ.get("NESSIE_QUEUE_SPECULATIVE_LANES", "2")))
DRY_RUN = "--dry-run" in sys.argv


def lane_branch(index):
    return f"queue/lane-{index}"


def fleet_recommended_lanes():
    """Ask the local fleet dispatcher how many parallel lanes online workers support."""
    explicit = os.environ.get("NESSIE_QUEUE_LANES", "").strip()
    if explicit:
        return max(2, int(explicit))
    url = os.environ.get("NESSIE_DISPATCH_URL", "").strip()
    if not url:
        return DEFAULT_MAX_LANES
    token_file = Path(os.environ.get("NESSIE_DISPATCH_TOKEN_FILE", "/srv/forgejo/nessie-pr-runner/dispatch-token"))
    token = token_file.read_text().strip() if token_file.exists() else os.environ.get("NESSIE_DISPATCH_TOKEN", "").strip()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        req = urllib.request.Request(url.rstrip("/") + "/status", headers=headers)
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode())
        return max(2, int(data.get("recommended_lanes") or DEFAULT_MAX_LANES))
    except Exception:
        return DEFAULT_MAX_LANES


def labels(pr):
    return {label["name"] for label in pr["labels"]}


def blocked(pr, reviews=()):
    """Why an open pull request is not ready for the queue; None when it is."""
    if pr["base"]["ref"] != BRANCH or (pr["head"].get("repo") or {}).get("id") != pr["base"]["repo"]["id"]:
        return "not a branch of this repository into main"
    if pr["draft"]:
        return "draft"
    if HOLD in labels(pr):
        return "held"
    if FAILED in labels(pr):
        return "failed"
    if any(review["state"] == "REQUEST_CHANGES" and not review["dismissed"] and not review["stale"]
           for review in reviews):
        return "changes requested"
    return None


def plan(ready, limit=None):
    """The pull requests to verify together, oldest first.

    A priority one goes alone, ahead of the rest. One that is only to be
    checked goes alone as well, after everything that can merge.
    """
    urgent = [pr for pr in ready if PRIORITY in labels(pr)]
    mergeable = [pr for pr in ready if CHECK_ONLY not in labels(pr)]
    return urgent[:1] or mergeable[:min(limit or MAX_BATCH, MAX_BATCH)] or ready[:1]


def judge(candidate, main, ready, run, now, *, primary=True):
    """What to do with the candidate being verified: wait, merge, failed, retry or stale."""
    members = {pr["number"]: pr["head"] for pr in candidate["prs"]}
    if members and main == candidate["sha"]:  # moved there by this queue before its bookkeeping, or by an owner
        if run is None or run["status"] not in (1, 2, 3, 4) or (candidate["branch"] == FULL and run["unfinished"]):
            return "wait" if run or now - candidate["created"] <= 300 else "retry"
        return {1: "merge", 2: "broken"}.get(run["status"], "retry")  # its run decides either way
    heads = {pr["number"]: pr["head"]["sha"] for pr in ready}
    urgent = {pr["number"] for pr in ready if PRIORITY in labels(pr)}
    # A run that verifies main itself always finishes: neither a later push to
    # main nor a priority pull request replaces it.
    if members and (main != candidate["base"] or any(heads.get(number) != head for number, head in members.items())):
        return "stale"  # a new commit on a pull request ends the run that checked its old one
    if primary and members and urgent and not urgent & members.keys():
        return "stale"  # a priority pull request does not wait for the batch ahead of it
    if run is None:
        return "stale" if now - candidate["created"] > 300 else "wait"
    if candidate["branch"] == FULL and run["status"] == 2 and run["unfinished"]:
        return "wait"  # a full run goes on after its first failure, so it names every failing check
    return {1: "merge", 2: "failed", 3: "retry", 4: "retry"}.get(run["status"], "wait")


def rolled_out(sha):
    """Whether production has finished deploying this main commit. Anything but a clear yes is a no."""
    try:
        return subprocess.run([sys.executable, ROLLOUT, sha], timeout=120).returncode == 0
    except (OSError, subprocess.TimeoutExpired) as error:
        print(f"cannot tell whether production deployed {sha[:10]}: {error}")
        return False


def after_failure(size):
    """The next batch limit: halve a failed batch until the failing pull request is alone."""
    return (size + 1) // 2 if size > 1 else None


class Forgejo:
    def __init__(self, token):
        self.token = token
        self.label_ids = None

    def call(self, method, path, body=None):
        if DRY_RUN and method != "GET":
            print(f"would {method} {path} {json.dumps(body) if body else ''}")
            return None
        request = urllib.request.Request(
            API + path, method=method, data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": "token " + self.token, "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=30) as response:
            text = response.read()
        return json.loads(text) if text else None

    def open_pulls(self):
        pulls, page = [], 1
        while True:
            batch = self.call("GET", f"/pulls?state=open&sort=oldest&limit=50&page={page}")
            pulls += batch
            if len(batch) < 50:
                return sorted(pulls, key=lambda pr: pr["number"])
            page += 1

    def reviews(self, number):
        return self.call("GET", f"/pulls/{number}/reviews")

    def label(self, number, name, present):
        if self.label_ids is None:
            known = {label["name"]: label["id"] for label in self.call("GET", "/labels?limit=50")}
            for missing in LABELS.keys() - known.keys():
                created = self.call("POST", "/labels", {"name": missing, "color": LABELS[missing]})
                known[missing] = created["id"] if created else 0
            self.label_ids = known
        if present:
            self.call("POST", f"/issues/{number}/labels", {"labels": [self.label_ids[name]]})
            return
        try:
            self.call("DELETE", f"/issues/{number}/labels/{self.label_ids[name]}")
        except urllib.error.HTTPError as error:
            if error.code != 404:  # 404: somebody already removed it
                raise

    def status(self, sha, state, description, url=None):
        self.call("POST", f"/statuses/{sha}", {"state": state, "context": CONTEXT,
                                               "description": description[:140], "target_url": url or PUBLIC})

    def comment(self, number, body):
        self.call("POST", f"/issues/{number}/comments", {"body": body})

    def mark_merged(self, number, commit):
        try:
            self.call("POST", f"/pulls/{number}/merge", {"Do": "manually-merged", "MergeCommitID": commit})
        except urllib.error.HTTPError as error:
            # 405: Forgejo already recorded the merge when main moved. Anything
            # else leaves the pull request open, for example with a commit
            # pushed after the candidate was composed; it queues again by itself.
            if error.code != 405:
                print(f"#{number} stays open after its merge as {commit[:10]}: {error.code}")


class Repository:
    """A private clone for composing candidates, so nothing is written into Forgejo's own repository as root."""

    def __init__(self, token, state=STATE, remote=f"{SERVER}/{OWNER}/{NAME}.git"):
        basic = base64.b64encode(f"merge-queue:{token}".encode()).decode()
        self.state, self.remote = state, remote
        self.env = {**os.environ, "HOME": str(state), "GIT_TERMINAL_PROMPT": "0",
                    "GIT_AUTHOR_NAME": "Nessie merge queue", "GIT_COMMITTER_NAME": "Nessie merge queue",
                    "GIT_AUTHOR_EMAIL": "merge-queue@build1.unlikeotherai.com",
                    "GIT_COMMITTER_EMAIL": "merge-queue@build1.unlikeotherai.com",
                    "GIT_CONFIG_COUNT": "2", "GIT_CONFIG_KEY_0": "safe.directory", "GIT_CONFIG_VALUE_0": "*",
                    # Scoped to Forgejo: the header never travels to another host.
                    "GIT_CONFIG_KEY_1": f"http.{SERVER}/.extraHeader",
                    "GIT_CONFIG_VALUE_1": "Authorization: Basic " + basic}
        self.path = state / "repo.git"
        if not self.path.exists():
            subprocess.run(["git", "init", "--bare", "--quiet", str(self.path)], check=True, env=self.env)

    def git(self, *args, check=True, env=None):
        return subprocess.run(["git", "-C", str(self.path), *args], check=check, capture_output=True,
                              text=True, env={**self.env, **(env or {})})

    def fetch(self):
        self.git("fetch", "--quiet", "--prune", "--no-tags", SOURCE, "+refs/heads/main:refs/heads/main",
                 "+refs/heads/queue/*:refs/queue/*", "+refs/pull/*/head:refs/pull/*/head")

    def rev(self, ref):
        result = self.git("rev-parse", "--verify", "--quiet", ref, check=False)
        return result.stdout.strip() or None

    def has(self, sha):
        return self.git("cat-file", "-e", sha + "^{commit}", check=False).returncode == 0

    def merges_cleanly(self, onto, head):
        result = self.git("merge-tree", "--write-tree", onto, head, check=False)
        if result.returncode not in (0, 1):
            raise RuntimeError(result.stderr.strip() or "git merge-tree failed")
        return result.stdout.split()[0] if result.returncode == 0 else None

    def compose(self, base, batch):
        """Merge each pull request onto the one before it. Returns the tip, the members and the ones left out."""
        tip, members, left_out = base, [], []
        for pr in batch:
            head = pr["head"]["sha"]
            if self.git("merge-base", "--is-ancestor", head, tip, check=False).returncode == 0:
                continue
            tree = self.merges_cleanly(tip, head)
            if tree is None:
                left_out.append(pr)
                continue
            message = (f"Merge pull request '{pr['title']}' (#{pr['number']}) from {pr['head']['ref']} into {BRANCH}"
                       f"\n\nReviewed-on: {PUBLIC}/pulls/{pr['number']}\n")
            tip = self.git("commit-tree", tree, "-p", tip, "-p", head, "-m", message).stdout.strip()
            members.append({"number": pr["number"], "head": head, "merge": tip,
                            "ref": pr["head"]["ref"], "title": pr["title"]})
        return tip, members, left_out

    def push(self, source, branch, force=False):
        if DRY_RUN:
            print(f"would push {source or 'a deletion'} to {branch}")
            return True
        refspec = f"{source or ''}:refs/heads/{branch}"
        result = self.git("push", "--quiet", *(["--force"] if force else []), self.remote, refspec, check=False)
        if result.returncode:
            print(f"push to {branch} was refused: {result.stderr.strip()[-300:]}")
        return result.returncode == 0

    def delete_merged_branch(self, name, head):
        """Delete a merged pull request's branch, unless it moved after the queue read it."""
        if DRY_RUN:
            print(f"would delete {name} at {head}")
            return
        result = self.git("push", "--quiet", f"--force-with-lease=refs/heads/{name}:{head}",
                          self.remote, f":refs/heads/{name}", check=False)
        if result.returncode:
            print(f"left branch {name} in place: {result.stderr.strip()[-200:]}")

    def mirror(self, sha):
        token = self.state / "github-mirror-token"
        if not token.exists():
            return False
        basic = base64.b64encode(f"x-access-token:{token.read_text().strip()}".encode()).decode()
        result = self.git("push", "--quiet", f"{GITHUB}{OWNER}/{NAME}.git", f"{sha}:refs/heads/{BRANCH}",
                          check=False, env={"GIT_CONFIG_COUNT": "3", "GIT_CONFIG_KEY_2": f"http.{GITHUB}.extraHeader",
                                            "GIT_CONFIG_VALUE_2": "Authorization: Basic " + basic})
        if result.returncode:
            print(f"GitHub did not take main at {sha[:10]}: {result.stderr.strip()[-300:]}")
        return result.returncode == 0


def queue_run(db, sha, branch="queue/%"):
    row = db.execute("""
        SELECT a.id, a."index", a.status FROM action_run a JOIN repository r ON r.id = a.repo_id
        WHERE lower(r.owner_name) = 'unlikeotherai' AND r.lower_name = 'nessie' AND a.workflow_id = 'ci.yml'
          AND a.trigger_event = 'push' AND a.ref LIKE ? AND a.commit_sha = ? ORDER BY a.id DESC LIMIT 1
    """, ("refs/heads/" + branch, sha)).fetchone()
    if not row:
        return None
    jobs = db.execute("SELECT name, status FROM action_run_job WHERE run_id = ? ORDER BY id", (row[0],)).fetchall()
    # Forgejo marks a run failed at its first failed job; 5 and 6 are jobs still waiting or running.
    return {"id": row[0], "url": f"{PUBLIC}/actions/runs/{row[1]}", "status": row[2],
            "failed": [name for name, status in jobs if status == 2],
            "unfinished": sum(1 for _, status in jobs if status in (5, 6))}


class Queue:
    def __init__(
        self,
        state,
        forgejo,
        repository,
        db,
        rolled_out=rolled_out,
        *,
        max_lanes=None,
        max_speculative=None,
    ):
        self.state, self.forgejo, self.repository, self.db = state, forgejo, repository, db
        self.rolled_out = rolled_out
        self.max_lanes = max(2, int(max_lanes if max_lanes is not None else DEFAULT_MAX_LANES))
        self.max_speculative = max(1, int(max_speculative if max_speculative is not None else DEFAULT_MAX_SPECULATIVE))
        for key in ("notes", "failed", "doubted", "checked", "lanes"):
            state.setdefault(key, {})
        # Migrate legacy single-secondary state seamlessly into `state["lanes"]`.
        if state.get("secondary") and LANE2 not in state["lanes"]:
            state["lanes"][LANE2] = state["secondary"]
        self._sync_secondary_alias()

    def _sync_secondary_alias(self):
        self.state["secondary"] = self.state["lanes"].get(LANE2)

    def note(self, number, head, key, state, description, url=None):
        """Post a commit status once for each thing worth telling a pull request's author."""
        mark = f"{head}:{key}"
        if self.state["notes"].get(str(number)) != mark:
            self.forgejo.status(head, state, description, url)
            self.state["notes"][str(number)] = mark

    def fail(self, number, head, summary, comment):
        self.forgejo.label(number, FAILED, True)
        self.forgejo.comment(number, comment)
        self.state["failed"][str(number)] = head
        self.note(number, head, "failed", "failure", summary)

    def ready(self, pulls):
        ready = []
        for pr in pulls:
            number, head = pr["number"], pr["head"]["sha"]
            failed_at = self.state["failed"].get(str(number))
            if FAILED in labels(pr) and failed_at and failed_at != head:
                self.forgejo.label(number, FAILED, False)  # a new push answers the failure
                pr = {**pr, "labels": [label for label in pr["labels"] if label["name"] != FAILED]}
            if FAILED not in labels(pr):
                self.state["failed"].pop(str(number), None)
            if CHECK_ONLY in labels(pr) and self.state["checked"].get(str(number)) == head:
                continue  # its checks passed at this commit; it waits for a new one or for the label to go
            reason = blocked(pr)
            if reason is None:
                reason = blocked(pr, self.forgejo.reviews(number))
                if reason:
                    self.note(number, head, "review", "pending", "Not queued: a review requested changes")
            if reason is None and self.repository.has(head):
                ready.append(pr)
        return ready

    def settle(self, candidate, outcome, run, main, pulls):
        members = candidate["prs"]
        if outcome == "merge":
            # A candidate that is main itself moves nothing, also when main went on since.
            if members and main != candidate["sha"] and not self.repository.push(candidate["sha"], BRANCH):
                return  # main moved under the candidate; the next one starts from the new tip
            self.state.update(verified=candidate["sha"], limit=None, unverifiable=None)
            if members or main == candidate["sha"]:
                self.state["mirror"] = candidate["sha"]
            # A failure on a main that had no verified run proved nothing about
            # the pull request. Main is verified now, so those are checked again.
            for number in [n for n in self.state["doubted"] if int(n) not in {pr["number"] for pr in members}]:
                self.forgejo.label(int(number), FAILED, False)
                self.state["failed"].pop(number, None)
            self.state["doubted"] = {}
            # A branch another open pull request starts from or targets stays.
            merged = {pr["number"] for pr in members}
            in_use = {ref for pr in pulls if pr["number"] not in merged
                      for ref in (pr["head"]["ref"], pr["base"]["ref"])}
            for pr in members:
                self.forgejo.mark_merged(pr["number"], pr["merge"])
                self.note(pr["number"], pr["head"], "merged", "success", f"Merged as {pr['merge'][:10]}", run and run["url"])
                if pr["ref"] not in in_use:
                    self.repository.delete_merged_branch(pr["ref"], pr["head"])
            print(f"main is {candidate['sha']}: merged {[pr['number'] for pr in members] or 'nothing new'}")
        elif outcome == "broken":
            self.state["unverifiable"] = candidate["sha"]
            print(f"main was pushed to {candidate['sha']} before its run ended, and the run failed: {run['url']}")
        elif outcome == "checked":
            for pr in members:
                self.state["checked"][str(pr["number"])] = pr["head"]
                self.note(pr["number"], pr["head"], "checked", "success",
                          f"Checks passed. Remove the {CHECK_ONLY} label to merge", run and run["url"])
            print(f"checked {[pr['number'] for pr in members]} as {candidate['sha']}; not merged")
        elif outcome == "failed" and len(members) > 1:
            self.state["limit"] = after_failure(len(members))
            print(f"batch {[pr['number'] for pr in members]} failed; retrying {self.state['limit']} at a time")
        elif outcome == "failed" and members:
            pr, checks = members[0], ", ".join(run["failed"]) or "the run"
            doubt = ("\n\nMain's tip had no verified run when this was checked, so the failure may come from "
                     "main itself. If it does, this pull request is checked again once main passes."
                     ) if candidate["branch"] == FULL else ""
            self.fail(pr["number"], pr["head"], f"Failed: {checks}", (
                f"The merge queue checked this pull request on top of `main` at `{candidate['base'][:10]}` and "
                f"these checks failed: {checks}. Details: {run['url']}{doubt}\n\nPush a fix to queue it again, or "
                f"remove the `{FAILED}` label to retry the same commit."))
            if candidate["branch"] == FULL:
                self.state["doubted"][str(pr["number"])] = pr["head"]
            self.state["limit"] = None
        elif outcome == "failed":
            self.state["unverifiable"] = candidate["sha"]
            print(f"main at {candidate['sha']} does not pass its own checks: {run['url']}")
        elif outcome == "retry":
            self.state["retries"] = self.state.get("retries", 0) + 1
        if outcome != "retry":
            self.state["retries"] = 0
        # A candidate dropped before it could merge, by a hold for example, keeps
        # its queue branch and so its run. It is picked up again if it comes back.
        self.state["dropped"] = candidate if outcome in ("stale", "checked") else None
        self.state["candidate"] = None

    def admit(self, candidate, main, ready, run):
        """What a candidate does once its run has passed: merge, only record the pass, or wait for production."""
        only = {pr["number"] for pr in ready if CHECK_ONLY in labels(pr)}
        if any(pr["number"] in only for pr in candidate["prs"]):
            return "checked"
        # Every merge reaches production before the next one replaces it.
        if candidate["prs"] and main != candidate["sha"] and not self.rolled_out(main):
            for pr in candidate["prs"]:
                self.note(pr["number"], pr["head"], f"rollout:{main}", "pending",
                          f"Checks passed. Waits for production to finish deploying {main[:10]}", run and run["url"])
            return "wait"
        return "merge"

    def retire(self, main, pulls):
        """Stop the run of a dropped candidate once a member has a new commit, is closed, or main moved."""
        dropped = self.state.get("dropped")
        heads = {pr["number"]: pr["head"]["sha"] for pr in pulls}
        if not dropped or (dropped["base"] == main
                           and all(heads.get(pr["number"]) == pr["head"] for pr in dropped["prs"])):
            return
        # The slots stop a job whose queue branch no longer holds its commit.
        if self.repository.rev("refs/queue/" + dropped["branch"].removeprefix("queue/")) == dropped["sha"]:
            self.repository.push(None, dropped["branch"])
        self.state["dropped"] = None

    def resumes(self, dropped, main, batch, branch):
        """Whether a dropped candidate is exactly what would be composed now and nothing replaced its run."""
        return bool(dropped) and dropped["base"] == main and dropped["branch"] == branch and (
            [(pr["number"], pr["head"]) for pr in dropped["prs"]]
            == [(pr["number"], pr["head"]["sha"]) for pr in batch]
        ) and self.repository.rev("refs/queue/" + branch.removeprefix("queue/")) == dropped["sha"]

    def start(self, main, ready, now):
        batch = plan(ready, self.state.get("limit"))
        own = queue_run(self.db, main)  # a run of main's own commit, also one an owner's push adopted
        if own and (own["status"] in (5, 6, 7) or own["unfinished"]):
            return  # it is still going, and nothing replaces it
        verified = self.state.get("verified") == main and (own is None or own["status"] == 1)
        failed = self.state.get("unverifiable") == main or (own is not None and own["status"] == 2)
        # A main no run has checked yet goes first and alone: it is what
        # production deploys. Pull requests follow once it passed. On a main
        # that failed they are checked in full on top of it, but admit() keeps
        # even a green one from merging until production has deployed the main
        # under it, which a failed main never is.
        if not verified and not failed:
            batch = []
        if not batch and (verified or failed):
            return
        # One candidate at a time: both branches share a concurrency group, and
        # the job selector only runs a queue branch's current commit.
        branch, other = (SCOPED, FULL) if verified else (FULL, SCOPED)
        dropped = self.state.get("dropped")
        resumed = self.resumes(dropped, main, batch, branch)
        tip, members, left_out = ((dropped["sha"], dropped["prs"], []) if resumed
                                  else self.repository.compose(main, batch))
        for pr in left_out:
            if self.repository.merges_cleanly(main, pr["head"]["sha"]) is None:
                self.fail(pr["number"], pr["head"]["sha"], "Conflicts with main", (
                    f"This pull request conflicts with `main` at `{main[:10]}`. Merge `main` into the branch and "
                    "push to queue it again."))
        if batch and not members:
            return
        if self.repository.rev("refs/queue/" + other.removeprefix("queue/")):
            self.repository.push(None, other)
        if not self.repository.push(tip, branch, force=True):
            return
        self.state["candidate"] = {"sha": tip, "base": main, "branch": branch, "prs": members, "created": now}
        print(f"{'resuming' if resumed else 'verifying'} {[pr['number'] for pr in members] or 'main'} "
              f"as {tip} on {branch}")

    def retire_lane(self, branch, reason=None):
        """Stop and clear one side-by-side lane."""
        entry = self.state["lanes"].pop(branch, None)
        if not entry:
            self._sync_secondary_alias()
            return
        if self.repository.rev("refs/queue/" + entry["branch"].removeprefix("queue/")) == entry["sha"]:
            self.repository.push(None, entry["branch"])
        if reason:
            print(f"retired secondary lane {[pr['number'] for pr in entry['prs']]}: {reason}")
        self._sync_secondary_alias()

    def retire_secondary(self, reason=None):
        """Stop and clear all side-by-side lanes."""
        for branch in list(self.state["lanes"]):
            self.retire_lane(branch, reason)

    def _lane_names(self):
        return [lane_branch(i) for i in range(2, self.max_lanes + 1)]

    def _speculative_chain_tip(self, candidate):
        """Return `(tip_sha, speculative_count)` at the end of the active speculative chain."""
        tip = candidate["sha"]
        count = 0
        # Walk active speculative lanes in chain order starting from primary's tip.
        seen = set()
        while True:
            nxt = next(
                (entry for br, entry in self.state["lanes"].items()
                 if br not in seen and entry.get("speculative") and entry["base"] == tip),
                None,
            )
            if not nxt:
                break
            seen.add(nxt["branch"])
            tip = nxt["sha"]
            count += 1
        return tip, count

    def plan_extra_lane(self, candidate, ready):
        """Choose the next PR/batch for a free side-by-side lane (`queue/lane-2..N`)."""
        if not candidate or candidate["branch"] != SCOPED or not candidate["prs"]:
            return None, None
        assigned = {pr["number"] for pr in candidate["prs"]}
        for entry in self.state["lanes"].values():
            assigned.update(pr["number"] for pr in entry["prs"])
        remaining = [pr for pr in ready if pr["number"] not in assigned]
        if not remaining:
            return None, None
        # Independent check-only PRs run directly on `main` alongside merge lanes.
        check_only = [pr for pr in remaining if CHECK_ONLY in labels(pr)]
        if check_only:
            return candidate["base"], check_only[:1]
        # Otherwise speculatively stack up to `max_speculative` merge batches on top of the chain tip.
        chain_tip, spec_count = self._speculative_chain_tip(candidate)
        if spec_count >= self.max_speculative:
            return None, None
        mergeable = [pr for pr in remaining if CHECK_ONLY not in labels(pr)]
        if not mergeable:
            return None, None
        return chain_tip, plan(mergeable, self.state.get("limit"))

    def start_extra_lanes(self, candidate, ready, now):
        for branch in self._lane_names():
            if branch in self.state["lanes"]:
                continue
            base, batch = self.plan_extra_lane(candidate, ready)
            if not batch or not base:
                break
            tip, members, left_out = self.repository.compose(base, batch)
            for pr in left_out:
                if base == candidate["base"] and self.repository.merges_cleanly(base, pr["head"]["sha"]) is None:
                    self.fail(pr["number"], pr["head"]["sha"], "Conflicts with main", (
                        f"This pull request conflicts with `main` at `{base[:10]}`. Merge `main` into the branch and "
                        "push to queue it again."))
            if not members:
                break
            if not self.repository.push(tip, branch, force=True):
                break
            self.state["lanes"][branch] = {
                "sha": tip, "base": base, "branch": branch, "prs": members, "created": now,
                "speculative": base != candidate["base"],
            }
            self._sync_secondary_alias()
            print(f"verifying side-by-side {[pr['number'] for pr in members]} as {tip} on {branch}")

    def tick_secondary(self, candidate, main, ready, now):
        # Validate every active side-by-side lane against its expected base.
        valid_spec_bases = set()
        if candidate and candidate["branch"] == SCOPED:
            tip = candidate["sha"]
            valid_spec_bases.add(tip)
            # Extend valid chain bases through surviving speculative lanes.
            for _ in range(len(self.state["lanes"])):
                extended = False
                for entry in self.state["lanes"].values():
                    if entry.get("speculative") and entry["base"] in valid_spec_bases and entry["sha"] not in valid_spec_bases:
                        valid_spec_bases.add(entry["sha"])
                        extended = True
                if not extended:
                    break

        for branch in list(self.state["lanes"]):
            entry = self.state["lanes"].get(branch)
            if not entry:
                continue
            if entry.get("speculative"):
                if entry["base"] not in valid_spec_bases:
                    self.retire_lane(branch, "base lane changed")
                    continue
                expected_base = entry["base"]
            else:
                expected_base = main
            run = queue_run(self.db, entry["sha"], entry["branch"])
            # The primary already handles preemption. Its own priority label
            # must never invalidate an unchanged candidate stacked above it.
            outcome = judge(entry, expected_base, ready, run, now, primary=False)
            if outcome == "wait":
                continue
            if outcome in ("stale", "retry"):
                self.retire_lane(branch, "inputs changed" if outcome == "stale" else "retry requested")
                continue
            if outcome == "failed":
                # Attribute a speculative failure only after its base lands.
                # Otherwise every tick submits the identical failing batch.
                if entry.get("speculative"):
                    continue
                members = entry["prs"]
                if len(members) == 1 and not entry.get("speculative"):
                    pr, checks = members[0], ", ".join(run["failed"]) or "the run"
                    self.fail(pr["number"], pr["head"], f"Failed: {checks}", (
                        f"The merge queue checked this pull request on top of `main` at `{entry['base'][:10]}` and "
                        f"these checks failed: {checks}. Details: {run['url']}\n\nPush a fix to queue it again, or "
                        f"remove the `{FAILED}` label to retry the same commit."))
                self.retire_lane(branch, "checks failed")
                continue
            if outcome == "merge":
                only = {pr["number"] for pr in ready if CHECK_ONLY in labels(pr)}
                if any(pr["number"] in only for pr in entry["prs"]):
                    for pr in entry["prs"]:
                        self.state["checked"][str(pr["number"])] = pr["head"]
                        self.note(pr["number"], pr["head"], "checked", "success",
                                  f"Checks passed. Remove the {CHECK_ONLY} label to merge", run and run["url"])
                    print(f"checked side-by-side {[pr['number'] for pr in entry['prs']]} as {entry['sha']}; not merged")
                    self.state["lanes"].pop(branch, None)
                    self._sync_secondary_alias()
                # Speculative mergeable lane waits until the lane beneath it merges and promotes it.

        if candidate and candidate["branch"] == SCOPED and candidate["prs"]:
            self.start_extra_lanes(candidate, ready, now)

    def tick(self, now):
        self.repository.fetch()
        main = self.repository.rev("refs/heads/main")
        pulls = self.forgejo.open_pulls()
        ready = self.ready(pulls)
        candidate = self.state.get("candidate")
        run = queue_run(self.db, candidate["sha"], candidate["branch"]) if candidate else None
        if candidate:
            outcome = judge(candidate, main, ready, run, now)
            if outcome == "retry" and self.state.get("retries", 0) >= 2:
                outcome = "broken" if main == candidate["sha"] else "failed"
            if outcome == "merge":
                outcome = self.admit(candidate, main, ready, run)
            if outcome != "wait":
                self.settle(candidate, outcome, run, main, pulls)
                if outcome == "merge" and main != candidate["sha"]:
                    # Pushing through the repository URL leaves our local main ref unchanged.
                    self.repository.fetch()
                new_main = self.repository.rev("refs/heads/main")
                promoted = None
                if outcome == "merge" and new_main == candidate["sha"]:
                    # Promote whichever speculative lane was composed directly on top of new_main,
                    # keeping its already-running or already-passed CI run (and keeping any deeper
                    # speculative lane stacked on top of it alive!).
                    for branch in self._lane_names():
                        entry = self.state["lanes"].get(branch)
                        if entry and entry["base"] == new_main:
                            promoted = self.state["lanes"].pop(branch)
                            self.state["candidate"] = {k: v for k, v in promoted.items() if k != "speculative"}
                            self._sync_secondary_alias()
                            print(f"promoted side-by-side {[pr['number'] for pr in promoted['prs']]} from {branch} to primary")
                            break
                # Retire any lane whose base is no longer valid (main moved or primary failed).
                valid_bases = {new_main}
                if promoted:
                    valid_bases.add(promoted["sha"])
                    for _ in range(len(self.state["lanes"])):
                        for entry in self.state["lanes"].values():
                            if entry.get("speculative") and entry["base"] in valid_bases:
                                valid_bases.add(entry["sha"])
                for branch in list(self.state["lanes"]):
                    entry = self.state["lanes"][branch]
                    if entry["base"] not in valid_bases:
                        self.retire_lane(branch, "primary lane settled")
                return
        else:
            self.retire(main, pulls)
            self.start(main, ready, now)
            candidate = self.state.get("candidate")
        self.tick_secondary(candidate, main, ready, now)
        active_candidates = [c for c in [candidate, *self.state["lanes"].values()] if c]
        for pr in ready:
            number, head = pr["number"], pr["head"]["sha"]
            owner = next((c for c in active_candidates if any(m["number"] == number for m in c["prs"])), None)
            if owner:
                owner_run = queue_run(self.db, owner["sha"], owner["branch"])
                owner_members = {m["number"] for m in owner["prs"]}
                others = ", ".join(f"#{other}" for other in sorted(owner_members - {number}))
                self.note(number, head, f"verifying:{owner['sha']}:{bool(owner_run)}", "pending",
                          "Checks running" + (f" together with {others}" if others else ""), owner_run and owner_run["url"])
            elif str(number) not in self.state["failed"]:
                self.note(number, head, "queued", "pending", "Queued: waits for the checks running now")
        open_numbers = {str(pr["number"]) for pr in pulls}
        for key in ("notes", "failed", "doubted", "checked"):
            self.state[key] = {number: value for number, value in self.state[key].items() if number in open_numbers}
        pending = self.state.get("mirror")
        if pending and now - self.state.get("mirror_tried", 0) > 300 and not DRY_RUN:
            self.state["mirror_tried"] = now
            if self.repository.mirror(pending):
                self.state["mirror"] = None


def main():
    path = STATE / "state.json"
    state = json.loads(path.read_text()) if path.exists() else {}
    token = (STATE / "token").read_text().strip()
    verified = state.get("verified")
    try:
        with sqlite3.connect(f"file:{DATABASE}?mode=ro", uri=True) as db:
            Queue(state, Forgejo(token), Repository(token), db, max_lanes=fleet_recommended_lanes()).tick(time.time())
    finally:
        if not DRY_RUN:
            fresh = path.with_suffix(".next")
            fresh.write_text(json.dumps(state, indent=1, sort_keys=True))
            fresh.replace(path)
    if state.get("verified") != verified and not DRY_RUN:
        # No job runs between a merge and the next candidate, so what the
        # verified run did not use is deleted now (clean-ci.py).
        subprocess.run(["systemctl", "start", "--no-block", "nessie-ci-clean.service"], check=False)


if __name__ == "__main__":
    main()
