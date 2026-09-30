"""Compile closed per-operation scope policies without modifying published SQL."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
templates = ROOT / 'packages/db/scripts/templates'
models = json.loads((ROOT / 'packages/db/scripts/isolation-catalogue.json').read_text())


def literal(value):
    return "'" + value.replace("'", "''") + "'"


def quoted(value):
    return '"' + value.replace('"', '""') + '"'


sql = [(templates / 'fenced-source-scope.sql').read_text().rstrip()]
tables = []
for model in models:
    if 'teamColumn' not in model:
        continue
    table = model['table']
    tables.append(table)
    target = 'public.' + quoted(table)
    predicate = ("isolation_state='active' AND " + quoted(model['orgColumn'])
                 + "=(SELECT (security.verified_scope()->>'organizationId')::uuid)\n  AND "
                 + quoted(model['teamColumn']) + "=(SELECT (security.verified_scope()->>'teamId')::uuid)")
    if model.get('teamKinds'):
        predicate += ' AND data_kind IN (' + ','.join(literal(x) for x in model['teamKinds']) + ')'
    sql.append(f'DROP POLICY exact_team ON {target};')
    operations = ['select', 'insert'] if model['model'] == 'AuditLog' else ['select', 'insert', 'update', 'delete']
    for operation in operations:
        guard = predicate + f" AND security.scope_row_permitted({literal(table)},to_jsonb({table}),{literal(operation)})"
        using = f'USING({guard})' if operation != 'insert' else ''
        check = f' WITH CHECK({guard})' if operation in ['insert', 'update'] else ''
        sql.append(f'CREATE POLICY exact_team_{operation} ON {target} FOR {operation.upper()} '
                   f'TO nessie_runtime {using}{check};')
sql.append((templates / 'fenced-source-catalogue.sql').read_text().rstrip())
sql.append("SELECT security.record_table_contracts('public',ARRAY[" + ','.join(literal(x) for x in tables) + ']);')
compiled = '\n'.join(sql) + '\n'
destination = ROOT / 'api/prisma/migrations/20260930101200_fenced_source_scope_effects/migration.sql'
assert destination.read_text() == compiled, 'Published migration is immutable; add a new migration.'
print(f'Verified {len(tables)} exact per-operation content policies; mechanical effects default deny.')
