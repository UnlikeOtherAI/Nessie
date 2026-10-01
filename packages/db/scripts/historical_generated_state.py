"""Preserve original BEFORE guards when adding a generated reference sidecar."""
import hashlib
import json
import re
import subprocess
from schema_catalogue import ROOT

BASELINE = ROOT / 'packages/db/scripts/lineage/snapshot-before-trigger-functions.json'
TARGETS = {
    ('public', 'protect_archived_board_tasks'),
    ('security', 'capture_mcp_recovery_original_use'),
    ('security', 'capture_original_mcp_trigger_pause'),
    ('security', 'capture_prepared_editor_session'),
    ('security', 'guard_content_owner'),
    ('security', 'guard_mechanical_write'),
    ('security', 'guard_source_envelope'),
    ('security', 'guard_source_generation'),
    ('security', 'normalize_customer_import_source'),
}
FUNCTION = re.compile(
    r'CREATE(?: OR REPLACE)? FUNCTION (?:(security|public)\.)?(\w+)\s*\(\)\s*'
    r'RETURNS trigger\b[^$;]*(\$(?:\w+)?\$)([\s\S]*?)\3[^;]*;', re.I)


def freeze():
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip()
    paths = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', revision,
        'api/prisma/migrations'], cwd=ROOT).decode().splitlines()
    functions = {}
    for path in sorted(p for p in paths if p.endswith('/migration.sql')):
        source = subprocess.check_output(['git', 'show', revision + ':' + path], cwd=ROOT).decode()
        for match in FUNCTION.finditer(source):
            identity = (match[1] or 'public', match[2])
            if identity in TARGETS:
                functions[identity] = {'schema': identity[0], 'name': identity[1], 'producer': path,
                    'producerDigest': hashlib.sha256(source.encode()).hexdigest(),
                    'definition': match[0], 'body': match[4]}
    assert set(functions) == TARGETS, ('Missing original BEFORE guard', TARGETS - set(functions))
    return {'namespace': 'historical-generated-before-comparison-v1', 'revision': revision,
        'functions': [functions[identity] for identity in sorted(functions)]}


def compile_generated_guards(lit):
    if not BASELINE.exists():
        BASELINE.write_text(json.dumps(freeze(), indent=2) + '\n')
    baseline = json.loads(BASELINE.read_text())
    assert baseline['namespace'] == 'historical-generated-before-comparison-v1'
    assert {(f['schema'], f['name']) for f in baseline['functions']} == TARGETS
    statements = ['-- BEFORE NEW contains NULL for a stored generated column. Its value is not authority.']
    for entry in baseline['functions']:
        source = subprocess.check_output(['git', 'show', baseline['revision'] + ':' + entry['producer']], cwd=ROOT)
        assert hashlib.sha256(source).hexdigest() == entry['producerDigest'], 'Original guard producer changed'
        assert entry['definition'] in source.decode() and entry['body'] in entry['definition']
        assert 'to_jsonb(NEW)' in entry['body'] and 'to_jsonb(OLD)' in entry['body']
        identity = entry['schema'] + '.' + entry['name'] + '()'
        statements.append('DO $original_guard$ BEGIN IF (SELECT prosrc FROM pg_proc WHERE oid='
            + lit(identity) + '::regprocedure) IS DISTINCT FROM ' + lit(entry['body'])
            + " THEN RAISE EXCEPTION 'Original generated-column guard changed' USING ERRCODE='23514'; "
            + 'END IF; END $original_guard$;')
        definition = entry['definition'].replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
        for row in ('OLD', 'NEW'):
            definition = definition.replace('to_jsonb(' + row + ')',
                "(to_jsonb(" + row + ")-'active_reference_state')")
        # Retain the exact original sources, content/state checks, owner, ACL and call graph.
        statements.append(definition)
        statements.append('UPDATE security.protected_catalogue c SET '
            'definition_digest=security.function_contract_digest(p.oid), '
            "privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') "
            'FROM pg_proc p WHERE p.oid=' + lit(identity) + '::regprocedure '
            'AND c.schema_name=' + lit(entry['schema']) + ' AND c.object_name=' + lit(entry['name'])
            + " AND c.object_kind='function' AND c.signature=p.proargtypes::text;")
    return statements
