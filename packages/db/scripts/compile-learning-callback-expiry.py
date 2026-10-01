"""Append AUTH220's fixed expiry lane without changing any published migration."""
from dispatch_selectors import ROOT, OPERATIONS, compile_selectors
from reference_sql import function_registry

kind = 'learning_callback_expiry'
OPERATIONS[:] = [operation for operation in OPERATIONS if operation['kind'] == kind]
assert len(OPERATIONS) == 1 and OPERATIONS[0]['maxLimit'] == 20
selectors, selected = compile_selectors()
assert selected == ['learning_source_grants']
boundary = next(i for i, sql in enumerate(selectors) if sql.startswith('CREATE FUNCTION security.dispatch_candidate_current'))
rows = '\n'.join(selectors[:boundary]).replace('BEGIN', '''BEGIN
 IF input_kind<>'learning_callback_expiry' THEN
  RETURN QUERY SELECT * FROM security.dispatch_candidate_rows_before_learning_expiry(input_kind,input_variant,target_key,eligible);
  RETURN;
 END IF;''', 1).replace('SET search_path=pg_catalog,security AS', "SET search_path=pg_catalog,security SET timezone='UTC' AS", 1)
parts = []
for name, signature, types in [('dispatch_candidate_rows', '(text,text,text,boolean)', '25 25 25 16'),
                               ('dispatch_variant_names', '(text)', '25')]:
    parts.extend([f'ALTER FUNCTION security.{name}{signature} RENAME TO {name}_before_learning_expiry;',
                  f"UPDATE security.protected_catalogue SET object_name='{name}_before_learning_expiry'"
                  f" WHERE schema_name='security' AND object_name='{name}' AND object_kind='function' AND signature='{types}';"])
parts.extend([rows, selectors[boundary].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1),
              '''CREATE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
 LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE WHEN $1='learning_callback_expiry' THEN ARRAY['primary']::text[]
  ELSE security.dispatch_variant_names_before_learning_expiry($1) END
$variants$;'''])
for name, signature in [('dispatch_candidate_rows', '(text,text,text,boolean)'),
                        ('dispatch_candidate_current', '(text,text,text)'), ('dispatch_variant_names', '(text)')]:
    parts.extend([f'ALTER FUNCTION security.{name}{signature} OWNER TO nessie_dispatch_broker_owner;',
                  f'REVOKE ALL ON FUNCTION security.{name}{signature} FROM PUBLIC;'])
parts.extend(selectors[boundary+1:])
parts.append((ROOT/'packages/db/scripts/templates/learning-callback-expiry.sql').read_text())
parts.append(function_registry(['dispatch_candidate_rows', 'dispatch_variant_names', 'learning_expiry_receipt',
                                'learning_expiry_row_permitted', 'learning_expiry_replay_permitted',
                                'dispatch_prune_original_learning_callback',
                                'recheck_learning_expiry_commit']))
parts.append(function_registry(['dispatch_candidate_rows_before_learning_expiry',
                                'dispatch_variant_names_before_learning_expiry', 'dispatch_candidate_current',
                                'dispatch_maintenance_begin', 'dispatch_maintenance_finish', 'current_control'], update=True))
parts.append("SELECT security.record_table_contracts('public',ARRAY['learning_source_grants','learning_authority_requests']);")
parts.append("SELECT security.record_table_contracts('security',ARRAY['learning_callback_sources']);")
compiled = '\n'.join(parts)+'\n'
assert len(compiled.splitlines()) < 500, 'Split by responsibility before exceeding the migration line limit.'
output = ROOT/'api/prisma/migrations/20260930170062_original_learning_callback_expiry/migration.sql'
if output.exists() and '-- AUTH220 EXPIRY DRAFT' not in output.read_text():
    assert output.read_text() == compiled, 'Published expiry migration is immutable.'
else:
    output.parent.mkdir(exist_ok=True)
    output.write_text('-- AUTH220 EXPIRY DRAFT\n'+compiled)
print('Compiled fixed source-backed learning callback expiry.')
