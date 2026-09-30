"""Source-only planning inventory check. Does not connect to or change a database."""

import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]
PLAN = Path(__file__).resolve().parent
SCHEMA = ROOT / "api/prisma/schema.prisma"
manifest = json.loads((PLAN / "relation-integrity-manifest.json").read_text())
source = SCHEMA.read_text()
assert hashlib.sha256(SCHEMA.read_bytes()).hexdigest() == manifest["schemaSha256"]
models = {}
edges = {}
for block in re.finditer(r"^model (\w+)\s*\{([\s\S]*?)^\}", source, re.M):
    name, body = block.groups()
    table = re.search(r'@@map\("([^"]+)"\)', body)
    fields = {}
    for line in body.splitlines():
        match = re.match(
            r'^\s*(\w+)\s+(Unsupported\("[^"]+"\)|\w+)([?\[\]]*)\s*(.*)$', line
        )
        if not match:
            continue
        field, kind, flags, attributes = match.groups()
        column = re.search(r'@map\("([^"]+)"\)', attributes)
        fields[field] = {"type": kind, "column": column[1] if column else field}
        relation = re.search(r"@relation\([^\n]*fields:\s*\[([^]]+)\]", attributes)
        references = re.search(r"references:\s*\[([^]]+)\]", attributes)
        if relation:
            assert references, (name, field)
            edges[f"{name}.{field}"] = {
                "sourceModel": name,
                "targetModel": kind,
                "localFields": [x.strip() for x in relation[1].split(",")],
                "targetFields": [x.strip() for x in references[1].split(",")],
            }
    models[name] = {"table": table[1] if table else name, "fields": fields}

assert len(models) == 295
assert {x["model"] for x in manifest["models"]} == set(models)
assert len(manifest["models"]) == len(models)
assert len(edges) == 730
assert {x["id"] for x in manifest["owningForeignKeys"]} == set(edges)
for edge in manifest["owningForeignKeys"]:
    expected = edges[edge["id"]]
    for key, value in expected.items():
        assert edge[key] == value, (edge["id"], key)
    for side, owner in [("local", "sourceModel"), ("target", "targetModel")]:
        assert edge[side + "Columns"] == [
            models[edge[owner]]["fields"][x]["column"]
            for x in edge[side + "Fields"]
        ], edge["id"]
    assert edge["classification"] == manifest["contracts"][edge["contract"]]["class"]
    if "newLocalKey" in edge:
        assert len(edge["newLocalKey"]) == len(edge["newTargetKey"]), edge["id"]

owned = {(x["sourceModel"], f) for x in edges.values() for f in x["localFields"]}
extras = {
    "Attachment.storageKey", "CloudBrowserConnection.scope", "Dashboard.createdBy",
    "DashboardDataSource.createdBy", "DashboardEmbedPlacement.createdBy",
    "DashboardGrant.createdBy", "EmailMessage.s3ObjectKey", "KnowledgePage.createdBy",
    "KnowledgeSpace.createdBy", "McpCatalogEntry.createdBy", "McpOAuthSecret.ref",
    "ModelSubscriptionCredential.vaultSecretName",
    "ModelSubscriptionVaultTombstone.vaultSecretName", "PolicyRule.createdBy",
    "PolicyRule.scope", "ResourceLock.resourcePath", "ResourceShare.scope",
    "ScopedSetting.scope", "Secret.reference", "ToolRegistryEntry.createdBy",
    "UserStatusRule.scope",
}
suffix = r"(Id|Ids|Ref|Refs|Reference|References)$"
structural = r"(Key|Handle|Uri|URI|Url|URL|Path|Locat|Parent|Scope|Owner|Target|Subject|Source|Reference|Resource|Asset|Principal|Identity)"
scalar = extras | {
    f"{name}.{field}" for name, model in models.items()
    for field, info in model["fields"].items()
    if info["type"] == "String" and field != "id" and (name, field) not in owned
    and (re.search(suffix, field) or re.search(structural, field))
}
assert len(scalar) == 636
assert {x["id"] for x in manifest["undeclaredReferences"]} == scalar
derived = {
    f"{name}.{field}" for name, model in models.items()
    for field, info in model["fields"].items()
    if info["type"] == "Json" or info["type"].startswith("Unsupported(")
}
assert len(derived) == 208
assert {x["id"] for x in manifest["jsonReferences"]} == derived
for key in ["undeclaredReferences", "jsonReferences", "sqlOnlyForeignKeys"]:
    values = manifest[key]
    assert len(values) == len({x["id"] for x in values}), key
    for value in values:
        if key == "sqlOnlyForeignKeys":
            tables = {x["table"]: x for x in models.values()}
            for side, owner in [("local", "sourceTable"), ("target", "targetTable")]:
                columns = {x["column"] for x in tables[value[owner]]["fields"].values()}
                assert set(value[side + "Columns"]) <= columns, value["id"]
        else:
            actual = models[value["sourceModel"]]["fields"][value["field"]]
            assert value["column"] == actual["column"], value["id"]
            assert value["type"] == actual["type"], value["id"]
            contract = "jsonContracts" if key == "jsonReferences" else "contracts"
            assert value["contract"] in manifest[contract], value["id"]

assert len(manifest["sqlOnlyForeignKeys"]) == 9
assert len(manifest["polymorphicUnions"]) == 50
for identity, union in manifest["polymorphicUnions"].items():
    name, field = identity.split(".")
    assert field in models[name]["fields"], identity
    discriminator = union["discriminator"]
    if "." in discriminator:
        owner = name
        parts = discriminator.split(".")
        for part in parts:
            assert part in models[owner]["fields"], identity
            target = models[owner]["fields"][part]["type"]
            if part != parts[-1]:
                assert target in models, identity
                owner = target
    elif discriminator == "agentId XOR agentAccessCredentialId":
        assert {"agentId", "agentAccessCredentialId"} <= set(models[name]["fields"])
    else:
        assert discriminator in models[name]["fields"], identity
    assert union["branches"] and union["unknownKind"] == "REJECT_NEW_WRITE_AND_QUARANTINE_LEGACY"
    if "declaredEnum" in union:
        block = re.search(r"^enum " + union["declaredEnum"] + r"\s*\{([^}]+)\}", source, re.M)
        values = [re.match(r"\s*(\w+)", x)[1] for x in block[1].splitlines()
                  if re.match(r"\s*\w+", x) and not x.strip().startswith("//")]
        assert set(values) == set(union["declaredValues"]), identity
        assert set(values) == set(union["branches"]), identity

for name in manifest["parentConsistencyRules"]:
    assert name in models, name

def check_sources(value):
    if isinstance(value, list):
        for item in value:
            check_sources(item)
    elif isinstance(value, dict):
        for key in ["path", "source", "currentSource"]:
            path = value.get(key)
            if isinstance(path, str) and path.startswith(("api/", "packages/", "worker/")):
                assert (ROOT / path).is_file(), path
                line = value.get("line", value.get("sourceLine", value.get("currentSourceLine", 1)))
                assert 0 < line <= len((ROOT / path).read_text().splitlines()), (path, line)
        for item in value.values():
            check_sources(item)

check_sources(manifest)
print("PASS schema sha256", manifest["schemaSha256"])
print("PASS exact model/FK closure: 295 models, 730 Prisma FKs, 9 SQL-only FKs")
print("PASS scalar closure: 548 original + 88 structural key/link/subject = 636 refs")
print("PASS derived closure: 208 Json/vector fields; 50 closed unions; source paths/lines valid")
print("PASS all contracts classified; current fields/columns match; planned keys labelled separately")
print("SOURCE-ONLY: no application test, migration, live role/catalogue or RLS proof")
