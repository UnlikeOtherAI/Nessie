"""Remove GitHub mirror branches after Nessie PRs merge and Forgejo removes their heads."""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROJECT = "UnlikeOtherAI/Nessie"
PRIMARY = "build1.unlikeotherai.com"
PRIMARY_GIT = "ssh://build1-rafiki270/UnlikeOtherAI/Nessie.git"
MIRROR = "git@github.com:UnlikeOtherAI/Nessie.git"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def run(*args):
    result = subprocess.run(args, check=True, capture_output=True, text=True, timeout=60)
    return result.stdout.strip()


def github(path):
    return json.loads(run("gh", "api", "--hostname", "github.com", f"repos/{PROJECT}/{path}".rstrip("/")))


def forgejo(path):
    keys = Path(os.environ["APPDATA"], "forgejo-cli/forgejo-cli/data/keys.json")
    token = json.loads(keys.read_text(encoding="utf-8"))["hosts"][PRIMARY]["token"]
    request = Request(f"https://{PRIMARY}/api/v1/repos/{PROJECT}{path}",
                      headers={"Authorization": f"token {token}"})
    with build_opener(NoRedirect()).open(request, timeout=20) as response:
        return json.load(response)


def pulls(state):
    page = 1
    while True:
        result = forgejo(f"/pulls?state={state}&sort=recentupdate&limit=50&page={page}")
        if not result:
            return
        yield from result
        page += 1


def cleanup(since, state, apply):
    primary = forgejo("")
    if primary["full_name"] != PROJECT:
        raise ValueError("Unexpected primary repository")
    rows = []
    for pr in pulls("closed"):
        if datetime.fromisoformat(pr["updated_at"]) < since:
            break
        if (pr["merged"] and pr["merged_at"] and datetime.fromisoformat(pr["merged_at"]) >= since
                and pr["base"]["ref"] == "main" and (pr["head"].get("repo") or {}).get("id") == primary["id"]
                and not state.execute("SELECT 1 FROM processed WHERE pr=?", (pr["number"],)).fetchone()):
            rows.append(pr)
    if not rows:
        print("No new merged pull requests.")
        return
    mirror = github("")
    if mirror["full_name"] != PROJECT:
        raise ValueError("Unexpected mirror repository")
    reserved = {"main", primary["default_branch"], mirror["default_branch"]}
    for pr in pulls("open"):
        for ref in (pr["base"], pr["head"]):
            if (ref.get("repo") or {}).get("id") == primary["id"]:
                reserved.add(ref["ref"])
    for pr in rows:
        branch, head = pr["head"]["ref"], pr["head"]["sha"]
        merged = pr["merge_commit_sha"]
        if branch in reserved or not all(re.fullmatch("[0-9a-f]{40}", sha or "") for sha in (head, merged)):
            continue
        run("git", "check-ref-format", "refs/heads/" + branch)
        ref = "refs/heads/" + branch
        # Use the primary's exact ref and the mirror's exact ref, irrespective of local tracking refs.
        if run("git", "ls-remote", "--refs", PRIMARY_GIT, ref):
            continue
        tip = run("git", "ls-remote", "--refs", MIRROR, ref)
        if tip == f"{head}\t{ref}":
            if github(f"compare/{merged}...main")["status"] not in {"ahead", "identical"}:
                continue
            metadata = github("branches/" + quote(branch, safe=""))
            if metadata["protected"] or metadata["commit"]["sha"] != head:
                continue
            if any(github("pulls?" + urlencode({"state": "open", key: value, "per_page": 1}))
                   for key, value in (("base", branch), ("head", "UnlikeOtherAI:" + branch))):
                continue
            if not apply:
                print(f"Would remove {branch} at {head} (PR {pr['number']}).")
                continue
            run("git", "push", f"--force-with-lease={ref}:{head}", MIRROR, ":" + ref)
            if run("git", "ls-remote", "--refs", MIRROR, ref):
                raise RuntimeError(f"Mirror branch still exists after removal: {branch}")
            print(f"Removed {branch} at {head} (PR {pr['number']}).")
        # Once absent or advanced, the name belongs to any future branch with that name.
        if apply:
            state.execute("INSERT INTO processed VALUES (?)", (pr["number"],))
            state.commit()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--since", required=True, type=datetime.fromisoformat)
    parser.add_argument("--state", required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.since.tzinfo is None:
        parser.error("--since needs a UTC offset")
    with sqlite3.connect(args.state) as db:
        db.execute("CREATE TABLE IF NOT EXISTS processed(pr INTEGER PRIMARY KEY)")
        cleanup(args.since, db, args.apply)
