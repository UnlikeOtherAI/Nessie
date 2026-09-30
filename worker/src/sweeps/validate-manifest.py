"""Source closure only. Real broker privileges, claims and RLS require PostgreSQL tests."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = ROOT / "worker/src/sweeps/manifest.json"


def validate() -> None:
    schema = (ROOT / "api/prisma/schema.prisma").read_text()
    tables = {}
    for _, body in re.findall(r"^model (\w+) \{(.*?)^\}", schema, re.M | re.S):
        table = re.search(r'@@map\("(.*?)"\)', body)
        if not table:
            continue
        columns = {}
        for line in body.splitlines():
            words = line.split()
            if len(words) < 2 or words[0].startswith(("/", "@")) or "@relation" in line:
                continue
            if words[1].rstrip("?").endswith("[]"):
                continue
            mapped = re.search(r'@map\("(.*?)"\)', line)
            columns[mapped[1] if mapped else words[0]] = words[1].rstrip("?")
        tables[table[1]] = columns

    plan = (ROOT / "docs/plans/2026-09-30-team-isolation/control-plane-contracts.md").read_text()
    section = plan.split("This is the exhaustive startup/timer operation list")[1].split(
        "The table includes background")[0]
    expected = set(re.findall(r"^\| ([a-z_]+) [A-Z/]+ \|", section, re.M))
    manifest = json.loads(MANIFEST.read_text())
    entries = manifest["operations"]
    kinds = [entry["kind"] for entry in entries]
    assert manifest["version"] == 1
    assert len(kinds) == len(set(kinds))
    assert set(kinds) == expected

    def check_columns(table: str, names: list[str]) -> None:
        assert table in tables, f"Unknown sweep table: {table}"
        for name in names:
            assert name in tables[table], f"Unknown sweep column: {table}.{name}"
            assert tables[table][name] not in {"Json", "Bytes"}, f"Payload projection: {table}.{name}"

    for entry in entries:
        assert entry["lane"] in {"team", "organization", "identity", "descriptor", "control"}
        assert 1 <= entry["defaultLimit"] <= entry["maxLimit"] <= 50
        authority = entry["authority"]
        assert authority["mode"] in {
            "mechanical", "configured_human", "worker_boot", "organization_identity",
            "organization_policy_service", "identity_service", "public_descriptor_service",
            "vault_service", "deployment_configuration", "install_capability", "local_directory_service",
        }
        if entry["table"] is None:
            assert entry.get("noDatabaseRead") and entry.get("noTargetPage")
            continue
        names = [entry["key"], *entry["candidateColumns"], *authority["sourceFenceColumns"],
                 *entry.get("targetRevisionColumns", [])]
        if authority["authorizerColumn"]:
            names.append(authority["authorizerColumn"])
        check_columns(entry["table"], names)
        for join in entry["joins"]:
            check_columns(join["table"], join["columns"])
        for source in [entry, *entry.get("sourceVariants", [])]:
            for read in source.get("fixedStructuralReads", []):
                check_columns(read["table"], read["columns"])
                check_columns(source["table"], [read["key"]])
        variants = entry.get("sourceVariants", [])
        assert len({variant["variant"] for variant in variants}) == len(variants)
        for variant in variants:
            assert re.fullmatch(r"[a-z][a-z_]+", variant["variant"])
            variant_authority = variant["authority"]
            columns = [variant["key"], *variant["candidateColumns"], *variant_authority["sourceFenceColumns"],
                       *variant.get("targetRevisionColumns", [])]
            if variant_authority["authorizerColumn"]:
                columns.append(variant_authority["authorizerColumn"])
            check_columns(variant["table"], columns)
            check_columns(variant["table"], ["organization_id", "team_id", "isolation_state"])
            assert variant_authority["mode"] in {"configured_human", "mechanical"}
            if variant_authority["mode"] == "configured_human":
                assert variant_authority["requiresAuthorizerEnvelope"]
        if entry["lane"] == "team":
            check_columns(entry["table"], ["organization_id", "team_id", "isolation_state"])
        if authority["mode"] == "configured_human":
            assert authority["requiresAuthorizerEnvelope"], f"Unproven configured authorizer: {entry['kind']}"
            for source in [entry, *entry.get("sourceVariants", [])]:
                if source["authority"]["mode"] != "configured_human":
                    continue
                capture = source["authority"]["capturedSource"]
                assert capture["storage"] in {"anchor", "child_snapshot", "queue_snapshot"}
                check_columns(source["table"], [capture["referenceColumn"], capture["fenceColumn"]])
                if capture["storage"] == "anchor":
                    check_columns(source["table"], [capture["generationColumn"]])
        for pending in entry.get("requiredStructuralEnvelope", []):
            assert re.fullmatch(r"[a-z][a-z0-9_]+", pending)

    graphs = json.loads((ROOT / "worker/src/sweeps/mechanical-graphs.json").read_text())["graphs"]
    graph_keys = {(graph['kind'], graph['sourceVariant']) for graph in graphs}
    assert len(graph_keys) == len(graphs), 'Duplicate mechanical graph'
    worker_mechanical = set(re.findall(r"kind: '([a-z_]+)'", (ROOT / 'worker/src/sweeps/mechanical.ts').read_text()))
    compiled_sources = {}
    for entry in entries:
        compiled_sources[(entry['kind'], entry.get('defaultSourceVariant', 'primary'))] = (entry['table'], entry['key'])
        for variant in entry.get('sourceVariants', []):
            compiled_sources[(entry['kind'], variant['variant'])] = (variant['table'], variant['key'])
    for entry in entries:
        api_mechanical = entry['kind'].startswith('api_') and entry['lane'] == 'team'
        if entry['kind'] not in worker_mechanical and not api_mechanical:
            continue
        assert entry['lane'] == 'team' and entry['authority']['mode'] == 'mechanical'
        variants = [entry.get('defaultSourceVariant', 'primary'),
                    *[variant['variant'] for variant in entry.get('sourceVariants', [])]]
        assert all((entry['kind'], variant) in graph_keys for variant in variants), entry['kind']
    for graph in graphs:
        assert graph["kind"] in expected
        root_table = graph["root"]["table"]
        assert compiled_sources[(graph['kind'], graph['sourceVariant'])] == (root_table, graph['root']['key'])
        assert graph["root"]["key"] in tables[root_table]
        for grant in graph["grants"]:
            assert grant["table"] in tables
            assert set(grant["verbs"]) <= {"select", "insert", "update", "delete"}
            for column in grant["writeColumns"]:
                assert column in tables[grant["table"]], f"Unknown effect column: {grant['table']}.{column}"
            for left, left_column, right, right_column in grant["equalityPath"]:
                left_table = root_table if left == "root" else left
                right_table = root_table if right == "root" else right
                assert left_column in tables[left_table], f"Unknown graph edge: {left_table}.{left_column}"
                assert right_column in tables[right_table], f"Unknown graph edge: {right_table}.{right_column}"


if __name__ == "__main__":
    validate()
    print("Sweep source closure passed: exact reviewed kinds and schema columns; no JSON/byte projections.")
