"""Core37: durable original pre-publication vault addresses and fixed erasure."""
from collections import defaultdict
import json
from dispatch_selectors import ROOT, OPERATIONS, GRAPHS, compile_selectors, variants, literal, quote
from reference_sql import function_registry

# A later replay correction changes the live manifest. This published pair
# remains reproducible from its own sealed source union.
baseline = ROOT/'packages/db/scripts/maintenance-baseline'
OPERATIONS[:] = json.loads((baseline/'dispatch313-operations.json').read_text())['operations']
GRAPHS[:] = json.loads((baseline/'dispatch313-graphs.json').read_text())['graphs']
sql = []
for name in ['subscription-mint-ledger.sql', 'subscription-mint-publication.sql']:
    sql.append((ROOT/'packages/db/scripts/templates'/name).read_text())
functions = ['subscription_original_mint_scope', 'reserve_model_subscription_credential_mint',
             'publish_model_subscription_credential_mint', 'retire_deleted_subscription_credential',
             'subscription_mint_erasure_due']
changed = ['subscription_credential_origin_visible', 'capture_subscription_credential_origin',
           'capture_subscription_retirement_source', 'require_team_scope']
signatures = {name: '()' for name in functions}
signatures.update({name: '(jsonb)' for name in functions if name.startswith(('reserve_', 'publish_'))})
signatures['subscription_mint_erasure_due'] = '(uuid,uuid)'
for name in functions:
    sql.append(f'ALTER FUNCTION security.{name}{signatures[name]} OWNER TO nessie_reference_guard_owner;')
    sql.append(f'REVOKE ALL ON FUNCTION security.{name}{signatures[name]} FROM PUBLIC;')
for name in ['reserve_model_subscription_credential_mint', 'publish_model_subscription_credential_mint']:
    sql.append(f'GRANT EXECUTE ON FUNCTION security.{name}(jsonb) TO nessie_runtime;')
erasure = (ROOT/'packages/db/scripts/templates/subscription-mint-erasure.sql').read_text()
marker = 'CREATE FUNCTION security.retire_subscription_mint_for_original_erasure()'
a = erasure.index(marker)
sql.insert(2, erasure[:a])
sql.append('GRANT EXECUTE ON FUNCTION security.subscription_mint_erasure_due(uuid,uuid) TO nessie_dispatch_broker_owner;')
sql.append(function_registry(functions))
sql.append(function_registry(changed, update=True))
sql.append("SELECT security.record_table_contracts('security',ARRAY['subscription_credential_origins']);")
sql.append("SELECT security.record_table_contracts('public',ARRAY['model_subscriptions','model_subscription_credentials','model_subscription_vault_tombstones']);")


def write_migration(name, statements):
    out = ROOT/'api/prisma/migrations'/name/'migration.sql'
    out.parent.mkdir(exist_ok=True)
    compiled = '\n'.join(statements)+'\n'
    if out.exists():
        assert out.read_text() == compiled, 'Published migration is immutable; add a correction.'
    else:
        out.write_text(compiled)


write_migration('20260930103700_original_subscription_mint_intents', sql)
sql = [erasure[a:],
 'ALTER FUNCTION security.retire_subscription_mint_for_original_erasure() OWNER TO nessie_reference_guard_owner;',
 'REVOKE ALL ON FUNCTION security.retire_subscription_mint_for_original_erasure() FROM PUBLIC;',
 'GRANT EXECUTE ON FUNCTION security.retire_subscription_mint_for_original_erasure() TO nessie_dispatch_broker_owner;',
 'GRANT EXECUTE ON FUNCTION security.dispatch_maintenance_receipt() TO nessie_reference_guard_owner;',
 'GRANT EXECUTE ON FUNCTION security.session_source_metadata(jsonb) TO nessie_reference_guard_owner;',
 'GRANT EXECUTE ON FUNCTION security.current_control() TO nessie_reference_guard_owner;']
sql.append('GRANT UPDATE(last_erased_at,next_erasure_at) ON public.model_subscription_vault_tombstones '
           'TO nessie_dispatch_broker_owner;')
sql.append('GRANT SELECT(reservation_state) ON security.subscription_credential_origins '
           'TO nessie_dispatch_broker_owner;')

# New marker is a private fixed-ledger reservation, not a product parent or a caller scope.
# Recompile the entire closed source union without changing any committed migration.
selectors, selected = compile_selectors()
for table in selected:
    sql.append(f'DROP POLICY IF EXISTS fixed_sweep_metadata ON public.{quote(table)};')
sql.extend(s.replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
           if s.startswith('CREATE FUNCTION ') else s for s in selectors)
grouped = defaultdict(list)
for operation in variants():
    grouped[operation['kind']].append(operation['variant'])
sql.append('''CREATE OR REPLACE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE kind '''+' '.join('WHEN '+literal(k)+' THEN ARRAY['+','.join(literal(v) for v in values)+']::text[]'
                              for k, values in sorted(grouped.items()))+''' ELSE NULL END $variants$;''')
read = (ROOT/'api/prisma/migrations/20260930131100_original_metadata_maintenance/migration.sql').read_text()
a = read.index('CREATE FUNCTION security.dispatch_read_vault_tombstone_erasure(')
b = read.index('\nEND $read$;', a)+len('\nEND $read$;')
read = read[a:b].replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
read = read.replace('BEGIN\n', '''BEGIN
 IF NOT security.retire_subscription_mint_for_original_erasure() THEN RETURN 'null'::jsonb; END IF;
''', 1)
sql.append(read)
sql.append((ROOT/'packages/db/scripts/templates/subscription-erasure-completion.sql').read_text())
source = (ROOT/'api/prisma/migrations/20260930131100_original_metadata_maintenance/migration.sql').read_text()
start = source.index('CREATE FUNCTION security.dispatch_maintenance_write_permitted(')
end = source.index('\nEND $write$;', start)+len('\nEND $write$;')
guard = source[start:end].replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
lines = guard.splitlines()
original = [line for line in lines if "control->>'operation'='dispatch_complete_vault_tombstone_erasure'" in line]
assert len(original) == 1
fields = ['deleted_at', 'attempts', 'last_error', 'updated_at', 'last_erased_at', 'next_erasure_at']
unchanged = 'old_row-ARRAY['+','.join(literal(f) for f in fields)+']::text[]=new_row-ARRAY['+\
            ','.join(literal(f) for f in fields)+']::text[]'
replacement = """IF control->>'operation'='dispatch_complete_vault_tombstone_erasure'
 AND receipt.kind='model_subscription_vault_erasure' AND target_table='model_subscription_vault_tombstones'
 AND verb='update' AND old_row->>'id'=receipt.target_key AND old_row->>'retirement_captured'='true'
 AND old_row->>'deleted_at' IS NULL AND new_row->>'deleted_at' IS NULL
 AND (new_row->>'attempts')::integer=(old_row->>'attempts')::integer+1
 AND (new_row->>'updated_at')::timestamp(3)>=statement_timestamp()::timestamp(3)
 AND (new_row->>'updated_at')::timestamp(3)<=clock_timestamp()::timestamp(3)
 AND (new_row->>'next_erasure_at')::timestamp(3)=(new_row->>'updated_at')::timestamp(3)+interval '10 minutes'
 AND ((new_row->>'last_error' IS NULL AND new_row->'last_erased_at'=new_row->'updated_at')
  OR (new_row->>'last_error'='Vault erasure deferred' AND new_row->'last_erased_at'=old_row->'last_erased_at'))
 AND ("""+unchanged+") THEN RETURN true; END IF;"
sql.append(guard.replace(original[0], replacement))
sql.append(function_registry(['retire_subscription_mint_for_original_erasure']))
sql.append(function_registry(['dispatch_candidate_rows', 'dispatch_candidate_current', 'dispatch_variant_names',
 'dispatch_read_vault_tombstone_erasure', 'dispatch_complete_vault_tombstone_erasure', 'dispatch_maintenance_receipt',
 'dispatch_maintenance_write_permitted', 'session_source_metadata', 'current_control'], update=True))
sql.append("SELECT security.record_table_contracts('security',ARRAY['subscription_credential_origins']);")
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(literal(t) for t in sorted(set(selected)|{
 'model_subscriptions', 'model_subscription_credentials', 'model_subscription_vault_tombstones'}))+']);')
write_migration('20260930131300_original_mint_erasure_receipts', sql)
print('Compiled original durable mint intents and ordered receipt-bound erasure companion.')
