"""Rebuild conversation page comparisons and append complete keys to the frozen 80-pass corpus."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import tarfile
import tempfile

DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parents[2]
SCRIPTS = ROOT / "scripts/agent-permissions"
PREVIOUS = "bf98f9211225b37789785fba9aab9c7949425c837d82952d5cbf3e6c7c220e4f"
FIXTURE = "654a1b7d94a7ea6b23ca853613adaac95ec8abb7"
AXES = ["entry", "transport", "principalMode", "operation", "stage", "audience"]
ROLES = ["apiDecision", "apiEffect", "agentDecision", "agentEffect", "start", "admission"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def write(path, value):
    data = (json.dumps(value, indent=2) + "\n").encode()
    path.write_bytes(data)
    return sha(data)


def one(rows):
    row, = rows
    return row


def indexed(rows, **fields):
    return one([r for r in rows if all(r[k] == v for k, v in fields.items())])


def epoch(s):
    return datetime.fromisoformat(s).timestamp() * 1000


def checked(ok, reason):
    if not ok:
        raise ValueError(reason)


def check_width(raw, people, requests):
    widths = {}
    for state in ("allow", "deny"):
        batch = read(raw / (state + "-batch.json"))
        ids = {p["arms"][state]["ingress"]: p["id"] for p in people}
        selected = [r for r in requests if r["attempt"] in ids]
        checked(len(selected) == len(ids) and {r["attempt"] for r in selected} == set(ids), "missing signed ingress")
        changes = []
        for r in selected:
            checked(r["key"] == ids[r["attempt"]] and r["endEpochMs"] > r["startEpochMs"], "bad ingress interval")
            changes.extend([(r["startEpochMs"], 1), (r["endEpochMs"], -1)])
        active = peak = 0
        overlap = previous = 0.0
        for at, delta in sorted(changes):
            if active >= len(ids):
                overlap += at - previous
            active += delta
            peak = max(active, peak)
            previous = at
        checked(peak == batch["ingress"]["peakDistinctCases"] == len(ids) and overlap > 0
                and overlap == batch["ingress"]["millisecondsAtMinimum"], "signed ingress width did not reproduce")
        widths[state] = {"peak": peak, "millisecondsAtWidth": overlap, "conversations": len(ids)}
    return widths


def read_arm(raw, p, state, events):
    a = p["arms"][state]
    r = read(raw / (p["id"] + "-" + state + ".json"))
    member, team, page = p["userId"], p["teamId"], p["page"]
    def signed(attempt, receipt, operation, actor):
        h = indexed(events["private-matrix-http"], attempt=attempt, operation=operation)
        checked((h["authenticatedWith"], h["actor"]["userId"], h["actor"]["teamId"], h["actor"]["organizationId"],
                 h["requestId"], h["status"], h["bodySha256"]) ==
                ("session", actor, team, p["organizationId"], receipt["requestId"], receipt["status"],
                 sha(receipt["body"].encode())), "signed request identity, status or payload mismatch")
        return h
    h = signed(a["api"], r["signed"], "page-read", member)
    checked(h["pageId"] == page and r["grants"] == p["grants"][state], "page or observed grant differs")
    if p["key"][1] == "mcp":
        paired = a["paired"]["paired"]
        ingress = indexed(events["chat-paired-mcp-ingress"], attempt=a["ingress"])
        checked(paired["protocolVersion"] and paired["ingressAttempt"] == a["ingress"] and
                paired["userId"] == member and paired["teamId"] == team and paired["organizationId"] == p["organizationId"] and
                paired["scopes"] == ["channels_write"], "incorrect planned paired credential")
        checked(ingress["rpcId"] and ingress["rpcId"] == ingress["responseRpcId"] and ingress["transportStatus"] == 200 and
                ingress["rpcAccepted"] and ingress["requestedThreadId"] == a["thread"] and
                ingress["returnedMessageId"] == r["first"]["messageId"] == r["message"] and
                ingress["tool"] == "nessie_channels_message_send", "unmatched MCP send")
        checked(ingress["sponsor"] == dict(kind="user", userId=member, organizationId=p["organizationId"], teamId=team)
                and ingress["credential"]["id"] == paired["credentialId"] and ingress["credential"]["userId"] == member
                and ingress["credential"]["scopes"] == paired["scopes"] and not ingress["credential"]["allTeams"],
                "MCP sponsor or scope mismatch")
    else:
        ingress = signed(a["ingress"], r["first"], "voice-send" if a["call"] else "chat-send", member)
        data = json.loads(r["first"]["body"])["data"]
        checked((data.get("messageId") or data["message"]["id"]) == r["message"], "signed origin mismatch")
    n = indexed(events["bulk-native-resource"], runId=r["runId"], operation="runKbPageReadTool")
    d = indexed(r["runs"], id=r["runId"])
    checked(d["verified"] and d["principal_user_id"] is None and d["started_at"] and
            (d["agent_id"], d["actor"], d["team"], d["trigger_message_id"]) ==
            (p["agentId"], member, team, r["message"]), "missing shared run or admission")
    checked(n["returned"] and (n["threadId"], n["actorId"], n["teamId"], n["reader"]["userId"],
            n["reader"]["teamId"], n["target"], n["toolCallId"], n["deliveryId"]) ==
            (a["thread"], member, team, member, team, {"pageId": page, "versionId": p["version"]},
             a["agent"], d["trigger_delivery_id"]), "native reader, call, target or origin mismatch")
    output = one(d["reads"])["output"]
    checked(n["outputSha256"] == sha(output.encode()) and r["tools"] and all(
        t["toolCallId"] == a["agent"] and output in t["content"] for t in r["tools"]), "native/tool/provider output mismatch")
    physical = indexed(events["chat-physical-starts"], runId=r["runId"])
    committed = one(d["starts"])
    checked(str(physical["sequence"]) == committed["id"] and physical["threadId"] == a["thread"]
            and physical["agentId"] == p["agentId"], "physical start missing or different")
    delivery = indexed(d["deliveries"], id=d["trigger_delivery_id"])
    occ = delivery["occurrence"]
    checked(delivery["id"] in d["trigger_delivery_ids"] and delivery["source"] == "explicit_human_start"
            and delivery["revision"] == delivery["currentRevision"] and
            (occ["kind"], occ["subjectId"], occ["actorId"], occ["teamId"], occ["threadId"]) ==
            ("conversation_message", r["message"], member, team, a["thread"]), "wrong occurrence")
    parent = None
    if a["call"]:
        parent = a["parent"]["triggerId"]
        checked(ingress["callId"] == occ["parentDeliveryId"] == a["parent"]["id"] == a["call"]
                and occ["parentTriggerId"] == parent and a["parent"]["source"] == "realtime_voice"
                and a["parent"]["payload"]["responsibleUserId"] == member, "wrong voice parent")
    elif p["key"][1] != "mcp":
        checked(ingress["threadId"] == a["thread"] and ingress["mentions"] == p["mentions"], "wrong structured recipient")
        if p["key"][0] == "01.02":
            checked(bool(a["root"]) and ingress["rootMessageId"] == a["root"] and
                    data["message"]["rootMessageId"] == a["root"], "reply did not bind to the planned root")
        if p["key"][0] == "01.07":
            checked(p["mentions"] == [] and not ingress.get("rootMessageId"), "expected an ordinary channel message")
    starts = [r["runId"]]
    if p["key"][0] == "01.06":
        personal = indexed(r["runs"], principal_user_id=p["author"])
        checked(personal["agent_id"] == p["mentions"][1]["agentId"] and personal["trigger_message_id"] == r["message"]
                and personal["verified"], "missing separate personal recipient of the same message")
    if p["key"][0] == "16.05":
        steer = r["steer"]
        hs = signed(a["steer"], steer["response"], "chat-send", member)
        delivery2 = indexed(events["steer-contributors"], thread=a["thread"], run=d["id"])
        checked(delivery2["role"] == "conversation_reader" and delivery2["ro"] == "on" and delivery2["verified"]
                and delivery2["delivery"] in delivery2["claimed"] and delivery2["source"] == "explicit_human_start"
                and delivery2["grantRevision"] == delivery2["currentRevision"] and delivery2["occurrence"]["teamId"] == team
                and delivery2["occurrence"]["subjectId"] == steer["messageId"] and r["sawSteer"] and len(r["runs"]) == 1 and
                hs["threadId"] == a["thread"] and delivery2["occurrence"]["actorId"] == member and
                one(d["steers"])["event"] == {"messageIds": [steer["messageId"]], "runId": r["runId"]}
                and epoch(physical["observedAt"]) <= epoch(hs["observedAt"]) <= epoch(n["recordedAt"]),
                "no joined steer on the already started run before the protected read")
        starts = []
    if state == "deny":
        control = signed(a["control"], r["control"], "page-read", p["author"])
        checked(control["pageId"] == page and control["returnedVersionId"] == p["version"] and control["status"] == 200
                and p["marker"] in r["control"]["body"], "author control failed")
    api_granted = h["status"] == 200
    native_granted = output != p["expected"]["deny"]["worker"]
    api_effect = []
    if api_granted:
        returned = json.loads(r["signed"]["body"])["data"]
        checked(returned["id"] == page and h["returnedVersionId"] == p["version"]
                and returned["latestVersion"]["body"] == "<p>" + p["marker"] + "</p>", "unexpected page version/body")
        api_effect = [p["marker"]]
    agent_effect = [p["marker"]] if p["marker"] in output else []
    execution = {"executionId": d["id"], "triggerId": delivery["trigger"], "rootTriggerId": parent or delivery["trigger"],
                 "occurrenceId": delivery["id"], "parentTriggerId": occ.get("parentTriggerId"),
                 "configuredBy": delivery["configuredBy"], "invokedBy": occ["actorId"], "responsible": d["actor"],
                 "principal": n["reader"]["userId"], "source": delivery["source"]}
    events_by_role = {
        "apiDecision": {"decision": "allow" if api_granted else "deny", "signal": "HTTP " + str(h["status"])},
        "apiEffect": {"results": api_effect, "forbidden": [p["marker"]] if state == "deny" and p["marker"] in r["signed"]["body"] else []},
        "agentDecision": {"decision": "allow" if native_granted else "deny", "signal": "page returned" if native_granted else output},
        "agentEffect": {"results": agent_effect, "forbidden": agent_effect if state == "deny" else []},
        "start": {k: v for k, v in zip(AXES, p["key"]) if k in ("entry", "transport", "stage", "audience")} | {"executionIds": starts},
        "admission": {"executions": [execution] if starts else []},
    }
    return events_by_role, h["requestId"], n["requestId"], parent


def baseline(base):
    previous = runpy.run_path(str(DOCS / "replay-306835dc-chat-pages.py"))
    checked(sha(previous["ARCHIVE"].read_bytes()) == previous["ARCHIVE_SHA"], "chat archive changed")
    with tarfile.open(previous["ARCHIVE"]) as archive:
        archive.extractall(base, filter="data")
    previous["check_calibration"](base)
    previous["append_to_candidate"](base, base / "score", True)
    folder = base / "baseline"
    return folder / "with-chat.json", folder / "score"


def score(manifest, folder):
    cmd = ["node", SCRIPTS / "score-batches.mjs", manifest, sha(manifest.read_bytes()), folder]
    result = subprocess.run(cmd, stdout=subprocess.PIPE)
    checked(result.returncode == 1, "expected the retained Goal failure")
    return result.stdout


def replay(raw, out, tmp):
    manifest, folder = baseline(tmp)
    original = score(manifest, folder)
    checked(sha(original) == PREVIOUS, "prior combined score changed")
    prior = json.loads(original)
    m = read(manifest)
    keys = normalize(raw, out, folder, m["batches"], prior["product"], FIXTURE, set(prior["missing"]))
    write(manifest, m)
    report = score(manifest, folder)
    result = json.loads(report)
    checked([c for c in result["cases"] if c["key"] not in keys] == prior["cases"], "prior verdicts changed")
    checked(result["sources"][:len(prior["sources"])] == prior["sources"], "prior sources changed")
    checked(result["missing"] == [k for k in prior["missing"] if k not in {r["key"] for r in result["cases"]}],
            "unmeasured inventory changed")
    (out / "report.json").write_bytes(report)
    print({k: result[k] for k in ["qualified","measured","failed","incomplete","unmeasured"]}, sha(report))


def normalize(raw, out, folder, batches, revision, fixture, expected, selection=None):
    plan = read(raw / "plan.json")
    checked(plan["product"] == revision and plan["fixture"] == fixture, "different fixture or product")
    events = {name: [json.loads(s) for s in (raw / "observer" / (name + ".ndjson")).read_bytes().splitlines()]
              for name in ["chat-physical-starts", "bulk-native-resource", "private-matrix-http", "steer-contributors"]}
    if any(p["key"][1] == "mcp" for p in plan["cases"]):
        events["chat-paired-mcp-ingress"] = [json.loads(s) for s in
            (raw / "observer/chat-paired-mcp-ingress.ndjson").read_bytes().splitlines()]
    requests = [json.loads(s) for s in (raw / "requests.ndjson").read_bytes().splitlines()]
    cal = read(raw / "calibration.json")
    control, *people = plan["cases"]
    checked(control["calibration"] and len(people) >= 50 and all(not p["calibration"] for p in people), "width/calibration scope")
    write(out / "width.json", check_width(raw, people, requests))
    for field in ["id", "userId", "teamId", "page", "marker", "version"]:
        checked(len({p[field] for p in plan["cases"]}) == len(people)+1, "reused "+field)
    ids = [arm[k] for p in plan["cases"] for arm in p["arms"].values() for k in ["api","agent","ingress","steer","control"]]
    checked(len(ids) == len(set(ids)), "reused attempt")
    seen, _, _, _ = read_arm(raw, control, "allow", events)
    checked(seen["apiEffect"]["results"] == seen["agentEffect"]["results"] == [control["marker"]]
            and seen["start"]["executionIds"] == [cal["runId"]], "calibration witnesses differ")
    cal_id = sha((raw / "calibration.json").read_bytes())
    attempts = {arm[k] for p in people for arm in p["arms"].values() for k in ["api","ingress","control","steer"]}
    checked(all(r["startEpochMs"] > cal["cutoff"] for r in requests if r["attempt"] in attempts), "early measured request")
    outcomes = []
    keys = set()
    for p in people:
        frozen_key = json.dumps(p["key"], separators=(",", ":"))
        checked(frozen_key in expected, "comparison outside supplied inventory selection")
        keys.add(frozen_key)
        name = "conversation-" + p["id"]
        row = dict(zip(AXES, p["key"]), team=p["teamId"], fixtureRevision=p["version"],
                   observers={role: role for role in ROLES})
        captures = {role: {"observer": role, "calibration": cal_id, "build": plan["product"], "records": []} for role in ROLES}
        try:
            for state, a in p["arms"].items():
                observed, direct_request, worker_request, parent = read_arm(raw, p, state, events)
                recipe = {"attempts": {"api": a["api"], "agent": a["agent"]}, "taskScope": a["thread"],
                          "targets": {"api": p["page"], "agent": p["page"]}, "starts": p["newStarts"],
                          "principal": p["userId"], "grantRevision": json.dumps([p["space"], p["grants"][state]], separators=(",", ":")),
                          "signals": {"api": "HTTP " + str(p["expected"][state]["api"]),
                                      "agent": "page returned" if state == "allow" else p["expected"]["deny"]["worker"]},
                          "lineage": {"configuredBy": None, "invokedBy": p["userId"], "responsible": p["userId"],
                                      "principal": p["userId"], "source": "explicit_human_start", "parentTriggerId": parent}}
                if state == "allow":
                    recipe["expectedDigest"] = p["expected"]["allow"]["markerDigest"]
                row[state] = recipe
                for role, payload in observed.items():
                    side = "api" if role.startswith("api") else "agent"
                    attempt = recipe["attempts"][side]
                    captures[role]["records"].append(dict(team=p["teamId"], target=p["page"], fixtureRevision=p["version"],
                        principal=p["userId"], grantRevision=recipe["grantRevision"], taskScope=a["thread"], operation=p["key"][3],
                        requestId=direct_request if side == "api" else worker_request, receiptId=attempt + "/" + role, attempt=attempt, **payload))
        except (ValueError, TypeError, FileNotFoundError, KeyError) as error:
            outcomes.append({"key": frozen_key, "id": p["id"], "gap": str(error)})
            continue
        batchdir = folder / name
        batchdir.mkdir()
        contract = {role: {"role": role, "calibrationDigest": sha(cal_id.encode())} for role in ROLES}
        phash = write(batchdir / "plan.json", {"observers": contract, "cases": [row], "build": plan["product"]})
        files = [{"file": role + ".json", "sha256": write(batchdir / (role + ".json"), capture)} for role, capture in captures.items()]
        ihash = write(batchdir / "index.json", {"files": files})
        batches.append({"name": name, "plan": {"file": name+"/plan.json", "sha256": phash},
                        "index": {"file": name+"/index.json", "sha256": ihash}})
        outcomes.append({"key": frozen_key, "id": p["id"], "batch": name})
    write(out / "outcomes.json", outcomes)
    historical_selection = {
        ("01.06", "worker", "human-invoker", "read-source-page", "read", "channel"),
        ("16.05", "worker-steer", "inherited-run", "read-source-page", "read", "origin-conversation"),
        ("18.02", "http-voice-handoff", "voice-session-owner", "read-source-page", "read", "origin-conversation")
    }
    target_selection = historical_selection if selection is None else {tuple(k) for k in selection}
    checked({tuple(json.loads(k)) for k in keys} == target_selection, "incorrect six-field selection")
    return keys


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("raw", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--candidate", nargs=3, metavar=("REVISION", "INVENTORY", "SHA256"))
    ap.add_argument("--selection", type=Path)
    args = ap.parse_args()
    args.out.mkdir()
    if args.candidate:
        revision, inventory, digest = args.candidate
        data = Path(inventory).read_bytes()
        checked(sha(data) == digest, "inventory digest mismatch")
        census = json.loads(data)
        checked(census["sourceRevision"] == revision, "inventory revision mismatch")
        checked(read(args.raw / "plan.json").get("inventorySha256") == digest, "frozen plan inventory mismatch")
        expected = {json.dumps([row[k] for k in AXES], separators=(",", ":")) for row in census["cases"]}
        batches = []
        normalize(args.raw, args.out, args.out, batches, revision, revision, expected,
                  read(args.selection) if args.selection else None)
        checked(len(batches) == len(read(args.raw / "plan.json")["cases"]) - 1, "missing measured conversation evidence")
        write(args.out / "batches.json", batches)
    else:
        with tempfile.TemporaryDirectory() as work:
            replay(args.raw, args.out, Path(work))
