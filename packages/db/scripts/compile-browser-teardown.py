"""Original temporary-browser source, private intent, effects and successor gate."""
from schema_catalogue import ROOT
from reference_sql import function_registry, lit

parts = [
    ('20260930131200_original_browser_grant_sources', 'browser-teardown-source.sql',
     ['browser_original_human_record', 'browser_original_parent_digest', 'capture_original_browser_grant',
      'recheck_original_browser_grant_commit'],
     ['browser_grant_origins', 'browser_teardown_intents', 'source_authority_grants', 'session_authority_bindings'],
     ['auth_sessions', 'users', 'browser_personal_access_grants', 'agents', 'threads', 'tasks', 'channels',
      'projects', 'agent_bindings', 'channel_members', 'cloud_browser_sessions', 'cloud_browser_connections']),
    ('20260930131210_original_browser_teardown_admission', 'browser-teardown-control.sql',
     ['browser_teardown_metadata_matches', 'browser_teardown_bound_intent',
      'dispatch_prepare_original_browser_teardown', 'auth_admit_original_browser_teardown',
      'dispatch_confirm_original_browser_teardown_admission'],
     ['browser_teardown_intents', 'mcp_credential_origins'],
     ['agent_cards', 'browser_personal_access_grants', 'runs', 'cloud_browser_sessions',
      'cloud_browser_connections', 'mcp_oauth_secret']),
    ('20260930131220_original_browser_teardown_effects', 'browser-teardown-effects.sql',
     ['browser_teardown_receipt_live', 'read_original_browser_teardown_target', 'browser_teardown_effect_begin',
      'dispatch_reduce_original_browser_teardown', 'dispatch_assert_original_browser_teardown',
      'dispatch_complete_original_browser_teardown', 'recheck_original_browser_teardown_commit'],
     ['browser_teardown_intents'], ['cloud_browser_sessions']),
    ('20260930180030_original_browser_teardown_effect_gate', 'browser-teardown-effect-gate.sql',
     ['browser_teardown_write_permitted', 'dispatch_maintenance_write_permitted'], [], []),
]
for name, template, functions, private, public in parts:
    sql = (ROOT / 'packages/db/scripts/templates' / template).read_text()
    for function in functions:
        if function.startswith(('dispatch_', 'auth_')) and function != 'dispatch_maintenance_write_permitted':
            role = function.split('_')[0]
            sql += f'\nALTER FUNCTION security.{function}(jsonb) OWNER TO nessie_{role}_broker_owner;\n'
            sql += f'REVOKE ALL ON FUNCTION security.{function}(jsonb) FROM PUBLIC;\n'
            sql += f'GRANT EXECUTE ON FUNCTION security.{function}(jsonb) TO nessie_{role}_control;\n'
    sql += '\n' + function_registry(functions) + '\n'
    if name == '20260930131200_original_browser_grant_sources':
        sql += function_registry(['valid_browser_personal_access_grants_parents'], update=True) + '\n'
    if name == '20260930131210_original_browser_teardown_admission':
        sql += function_registry(['dispatch_exact_input'], update=True) + '\n'
    if name == '20260930131220_original_browser_teardown_effects':
        sql += function_registry(['browser_teardown_metadata_matches'], update=True) + '\n'
    if name == '20260930180030_original_browser_teardown_effect_gate':
        sql += function_registry(['dispatch_maintenance_write_before_browser'], update=True) + '\n'
    for schema, tables in [('security', private), ('public', public)]:
        if tables:
            sql += f'SELECT security.record_table_contracts({lit(schema)},ARRAY[' + ','.join(lit(t) for t in tables) + ']);\n'
    path = ROOT / 'api/prisma/migrations' / name / 'migration.sql'
    path.parent.mkdir(exist_ok=True)
    # This owned draft is regenerated explicitly until publication. Once
    # committed, reproduction verifies its exact bytes instead of rewriting.
    if path.exists() and path.read_text() != sql:
        import subprocess
        tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', str(path.relative_to(ROOT))],
                                 cwd=ROOT, capture_output=True).returncode == 0
        assert not tracked, 'Published browser correction is immutable.'
    path.write_text(sql)
    assert len(sql.splitlines()) <= 500, f'{name} exceeds the cohesive source cap'
print('Compiled four original browser source/admission/effect correction seams.')
