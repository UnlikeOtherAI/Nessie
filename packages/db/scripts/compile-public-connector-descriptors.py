"""Compile complete native rows; no current database row may mint provenance."""
import hashlib
import json
from schema_catalogue import ROOT, read_models
from reference_sql import function_registry, lit

manifest_path = ROOT / 'packages/config/src/public-connector-descriptors.json'
manifest = json.loads(manifest_path.read_text())
rows = manifest['connectors']
assert manifest['version'] == 'nessie.public-connectors.v1'
assert len(rows) == 3
assert [row['id'] for row in rows] == [
    'b0c7e6d2-7e2a-4f1a-9c3e-000000000001',
    'b0c7e6d2-7e2a-4f1a-9c3e-000000000002',
    'b0c7e6d2-7e2a-4f1a-9c3e-000000000003',
]
# Every stored scalar field is fixed, except original provenance and DB-maintained timestamps/vector.
models = read_models()
model = models['McpCatalogEntry']
excluded = {'control_provenance_digest', 'created_at', 'updated_at', 'search_vector'}
expected = {field['column'] for field in model['fields'].values() if field['type'] not in models} - excluded
for row in rows:
    assert set(row) == expected, (set(row) - expected, expected - set(row))
    assert row['organization_id'] is None and row['team_id'] is None
    assert row['owner_user_id'] is None and row['reviewed_by'] is None
    assert row['created_by'] == '00000000-0000-0000-0000-000000000000'
encoded = json.dumps(manifest, ensure_ascii=False, separators=(',', ':'))
digest = hashlib.sha256(encoded.encode()).hexdigest()
functions = ['public_connector_manifest', 'install_public_connector_deployment', 'public_connector_source_visible',
             'lock_public_connector_seed', 'descriptor_control_write_permitted',
             'descriptor_install_public_connector_descriptors', 'check_public_connector_seed_commit']
source = (ROOT / 'packages/db/scripts/templates/public-connector-descriptors.sql').read_text()
for key, value in {
    '@MANIFEST@': lit(encoded), '@VERSION@': lit(manifest['version']), '@DIGEST@': lit(digest),
    '@IDS@': ','.join(lit(row['id']) for row in rows), '@REGISTRY@': function_registry(functions),
    '@PREREQUISITE_REGISTRY@': function_registry(['dispatch_exact_input'], update=True),
}.items():
    source = source.replace(key, value)
assert len(source.splitlines()) <= 500
out = ROOT / 'api/prisma/migrations/20260930132100_native_public_connector_descriptors/migration.sql'
out.parent.mkdir(exist_ok=True)
if out.exists():
    assert out.read_text() == source, 'Published migrations are immutable; add a correction.'
else:
    out.write_text(source)
print('Compiled fixed public connector rows and original native producer; no legacy adoption.')
