"""Verify the archived 09.05 observations without starting Nessie or a database."""

import hashlib
import json
import tarfile
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_member_reads(packet):
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled to verify the evidence")
    with tarfile.open(packet) as archive:
        index_bytes = archive.extractfile("index.json").read()
        assert digest(index_bytes) == "acf352122bb50fb657b36bb06d3cc0807bece8754bea4e12366b96c3b53f51c2"
        index = json.loads(index_bytes)
        files = {}
        for entry in index["files"]:
            raw = archive.extractfile(entry["file"]).read()
            assert digest(raw) == entry["sha256"], entry["file"]
            files[entry["file"]] = json.loads(raw)
        assert sorted(archive.getnames()) == sorted(["index.json", *files])

    plan = files["plan.json"]
    observation = files["observation.json"]
    assert plan["product"] == index["product"] == "306835dc1b3dde6e9c6f98a96f9c1f415e5934d4"
    assert observation["before"] == observation["after"] == 1
    phases = {phase["name"]: phase for phase in plan["phases"]}
    assert set(phases) == {"direct", "withdrawn", "legacy-grant-only", "unaffected"}
    assert phases["direct"]["userId"] == phases["withdrawn"]["userId"]
    assert phases["direct"]["userId"] != phases["unaffected"]["userId"]
    direct_reply = json.loads(files["direct-wire.json"]["reply"]["body"])["data"]["message"]["content"]
    assert digest(direct_reply.encode()) == plan["expectedReplySha256"]
    results = []
    for name, phase in phases.items():
        wire = files[name + "-wire.json"]
        snapshot = files[name + "-sql.json"]
        assert wire["phase"] == snapshot["phase"] == phase
        storage = snapshot["storage"]
        assert storage["storageSha256"] == plan["expectedReplySha256"]
        allowed = phase["permitted"]
        assert storage["exactSpaceMembership"] is allowed
        page = wire["page"]
        reply = wire["reply"]
        for response in [page, reply]:
            assert response["principal"] == phase["userId"] and response["team"] == plan["teamId"]
        assert page["pageId"] == plan["pageId"] and page["status"] == (200 if allowed else 403)
        assert storage["page"]["spaceId"] == plan["exactSpaceId"]
        assert storage["page"]["versionId"] == plan["versionId"]
        native = wire["nativeSource"]
        if allowed:
            current = json.loads(page["body"])["data"]
            version = current["latestVersion"]
            assert current["spaceId"] == plan["exactSpaceId"] and version["id"] == plan["versionId"]
            assert digest(version["body"].encode()) == storage["page"]["bodySha256"]
            # The seeded page is one HTML paragraph. The Knowledge tool returns its plain text.
            assert version["body"] == "<p>" + native["output"].split("\n\n")[-1] + "</p>"
            (admitted,) = native["admittedVersions"]
            assert admitted["id"] == plan["versionId"] and admitted["knowledgeSpaceId"] == plan["exactSpaceId"]
        else:
            assert native["output"] == "You do not have access to this knowledge page."
            assert native["admittedVersions"] == []
        message = json.loads(reply["body"])["data"]["message"]
        assert reply["status"] == 200 and message["id"] == observation["replyId"]
        assert message["content"] == (direct_reply if allowed else "")
        assert wire["history"]["toolName"] == "message_history"
        assert direct_reply not in wire["history"]["outputPreview"]
        results.append({"phase": name, "signedPageStatus": page["status"],
                        "admittedVersions": len(native["admittedVersions"]), "historyReturnedReply": False})
    return {"product": plan["product"], "indexedFilesVerified": len(files), "observations": results}


if __name__ == "__main__":
    packet = Path(__file__).with_name("306835dc-member-read-evidence.tar.gz")
    print(json.dumps(verify_member_reads(packet), indent=2))
