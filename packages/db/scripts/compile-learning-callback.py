"""Compile only AUTH220's fixed original-source continuation, never generic admission."""
import re
from reference_sql import ROOT, function_registry

original = ROOT / 'api/prisma/migrations/20260930120000_auth_control_assertions/migration.sql'
text = original.read_text()
start = text.index('CREATE FUNCTION security.control_frame(wire text)')
end = text.index('CREATE FUNCTION security.control_metadata(fields jsonb)')
frame = text[start:end].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)
frame = frame.replace("'deployment_service','worker_boot','sweep_receipt','policy_source')", 
                      "'deployment_service','worker_boot','sweep_receipt','policy_source','remember_source_request')")
guard = """  IF fields->>9='remember_source_request' AND (fields->>21<>'nessie.remember.source-request.v1'
    OR fields->>14 !~ '^[0-9a-f-]{36}$' OR fields->>15=''
    OR EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,13,16,17,18,19,20]) i WHERE fields->>i<>'')) THEN RETURN NULL; END IF;
"""
frame = frame.replace('  RETURN fields;', guard + '  RETURN fields;')
templates = ROOT / 'packages/db/scripts/templates'
names = ['learning_lock_original_issuer', 'learning_original_job_record', 'learning_original_callback_record', 'capture_original_learning_callback',
         'learning_callback_request', 'auth_begin_learning_callback', 'auth_inspect_learning_callback',
         'auth_confirm_learning_callback', 'recheck_learning_callback_commit']
# The immutable configured-source map is a closed compile-time allowlist, never a caller-selected table.
configured_sql = (ROOT / 'api/prisma/migrations/20260930120300_configured_source_metadata/migration.sql').read_text()
tables = sorted(set(re.findall(r"WHEN '[^']+' THEN '([^']+)'", configured_sql.split('$table$;')[0])) | {'board_source_connections'})
assert len(tables) == 18
locks = []
for table in tables:
    locks.extend([
        f'GRANT UPDATE(id) ON public.{table} TO nessie_scope_verifier;',
        f'CREATE POLICY learning_original_source_lock ON public.{table} FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);',
    ])
parts = [frame, '\n'.join(locks), (templates / 'learning-callback-original.sql').read_text(),
         (templates / 'learning-callback-broker.sql').read_text(), function_registry(names),
         function_registry(['control_frame'], update=True),
         "SELECT security.record_table_contracts('security',ARRAY['learning_callback_sources','source_authority_grants']);",
         "SELECT security.record_table_contracts('public',ARRAY['learning_source_grants','learning_authority_requests','auth_sessions','users','agent_access_credentials','voice_device_credentials','voice_installations']);",
         "SELECT security.record_table_contracts('public',ARRAY[" + ','.join("'"+table+"'" for table in tables) + ']);']
compiled = '\n'.join(parts) + '\n'
assert len(compiled.splitlines()) < 500, 'Split AUTH220 by responsibility before exceeding the migration line limit.'
output = ROOT / 'api/prisma/migrations/20260930170040_original_learning_callback_continuation/migration.sql'
if output.exists() and '-- AUTH220 DRAFT' not in output.read_text():
    assert output.read_text() == compiled, 'Published AUTH220 migration is immutable.'
else:
    output.parent.mkdir(exist_ok=True)
    # Removed only after fresh lexical migration, serving-role and original-source proof.
    output.write_text('-- AUTH220 DRAFT\n' + compiled)
print('Compiled fixed original learning capture, replay and confirmation.')
