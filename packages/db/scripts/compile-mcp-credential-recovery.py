"""Core39, after both real130000 producers; original credential-use metadata."""
import json
from schema_catalogue import ROOT, read_models
from reference_sql import function_registry, lit

names = {'AgentTriggerMcpDependency': 'agent_trigger_mcp_dependencies', 'McpCredentialFailure': 'mcp_credential_failures'}
models = read_models()
catalogue_file = ROOT/'packages/db/scripts/isolation-catalogue.json'
catalogue = json.loads(catalogue_file.read_text())
typescript_file = ROOT/'packages/db/src/tenant-models.ts'
typescript = typescript_file.read_text()
for name, table in names.items():
    assert models[name]['table'] == table
    assert {'organizationId', 'teamId', 'isolationState', 'useReceiptId', 'credentialMintId', 'credentialEpoch'} <= models[name]['fields'].keys()
    entry = {'model': name, 'table': table, 'class': 'T', 'orgField': 'organizationId', 'orgColumn': 'organization_id',
             'teamField': 'teamId', 'teamColumn': 'team_id'}
    if not any(row['model'] == name for row in catalogue):
        catalogue.append(entry)
    if f'  {name}:' not in typescript:
        typescript = typescript.replace('\n})', '\n  '+name+': '+json.dumps({k: v for k, v in entry.items() if k != 'model'},
                                     separators=(',', ':'))+',\n})')
assert {row['model'] for row in catalogue} == set(models)
catalogue_file.write_text('[\n'+',\n'.join(json.dumps(row, separators=(',', ':')) for row in catalogue)+'\n]\n')
typescript_file.write_text(typescript)
sql = []
for name in ['mcp-original-execution-projection.sql','mcp-original-job-clock.sql','mcp-credential-generation.sql','mcp-original-use.sql',
             'mcp-recovery-boundary.sql','mcp-original-terminal-source.sql','personal-todo-original-scope.sql']:
    sql.append((ROOT/'packages/db/scripts/templates'/name).read_text())
base = (ROOT/'api/prisma/migrations/20260930103400_private_mcp_original_audiences/migration.sql').read_text()
a = base.index('CREATE OR REPLACE FUNCTION security.private_pa_lineage_visible(')
b = base.index('\nALTER TABLE public.mcp_catalog_entries', a)
closure = base[a:b]
for model in ['AgentTodoTemplate', 'AgentTodo']:
    line = next(line for line in closure.splitlines() if line.startswith(' WHEN '+lit(model)+' THEN '))
    assert line.endswith(' AND true)')
    private = """((t.principal_user_id IS NOT NULL AND s->>'principalKind'='user'
  AND t.principal_user_id::text=s->>'principalId') OR (t.principal_user_id IS NULL
  AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=t.agent_id AND a.organization_id=t.organization_id
   AND a.team_id=t.team_id AND a.isolation_state='active' AND a.agent_kind<>'personal_assistant' AND a.system_slug IS NULL)))"""
    closure = closure.replace(line, line[:-len('true)')]+private+')')
sql.append(closure)
a = base.index('CREATE FUNCTION security.mcp_secret_visible(')
b = base.index('\nALTER FUNCTION security.mcp_secret_visible', a)
secret = base[a:b].replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
marker = "AND t.isolation_state='active'"
assert secret.count(marker) == 1
secret = secret.replace(marker,marker+" AND t.credential_epoch IS NOT NULL AND EXISTS(SELECT 1 FROM security.mcp_credential_origins o WHERE o.ref=t.ref AND o.mint_id=t.credential_mint_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id AND o.owner_user_id=t.owner_user_id)")
sql.append(secret)
catalogue_baseline = (ROOT/'api/prisma/migrations/20260930101700_configured_authority_envelopes/migration.sql').read_text()
a = catalogue_baseline.index('CREATE OR REPLACE FUNCTION security.check_closed_catalogue(')
b = catalogue_baseline.index('\nALTER FUNCTION security.check_closed_catalogue', a)
closed = catalogue_baseline[a:b]
marker = "'nessie_catalogue_guard','nessie_audit_anchor_owner','nessie_reference_guard_owner')"
assert closed.count(marker) == 1
closed = closed.replace(marker, marker[:-1]+",'nessie_mcp_execution_projection_owner')")
marker = '  RETURN true;\nEND $catalogue$;'
assert closed.count(marker) == 1
closed = closed.replace(marker, """  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_mcp_execution_projection_owner' AND NOT rolinherit)
   OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles
    WHERE rolname='nessie_mcp_execution_projection_owner') OR member=(SELECT oid FROM pg_roles
    WHERE rolname='nessie_mcp_execution_projection_owner')) THEN RETURN false; END IF;
"""+marker)
sql.append(closed)
functions = {'mcp_original_use_source':'()', 'capture_mcp_credential_generation':'()',
             'mcp_original_mint_visible':'(text,uuid,uuid,uuid,uuid,uuid)',
             'mcp_selected_original_credential':'(uuid,text)', 'capture_original_mcp_credential_use':'(jsonb)',
             'original_mcp_use_receipt':'(uuid)', 'assert_original_mcp_credential_use':'(uuid)',
             'mcp_captured_credential_visible':'(uuid,uuid,text,uuid,uuid)', 'capture_mcp_recovery_original_use':'()',
             'prepare_original_mcp_trigger_pause':'(uuid)','capture_original_mcp_trigger_pause':'()',
             'pause_original_mcp_trigger':'(uuid)','recheck_original_mcp_terminal_commit':'()'}
for name, signature in functions.items():
    sql.extend([f'ALTER FUNCTION security.{name}{signature} OWNER TO nessie_reference_guard_owner;',
                f'REVOKE ALL ON FUNCTION security.{name}{signature} FROM PUBLIC;'])
for name in ['capture_original_mcp_credential_use','assert_original_mcp_credential_use','mcp_captured_credential_visible',
             'mcp_original_mint_visible','prepare_original_mcp_trigger_pause','pause_original_mcp_trigger']:
    sql.append(f'GRANT EXECUTE ON FUNCTION security.{name}{functions[name]} TO nessie_runtime;')
sql.append(function_registry(list(functions)+['mcp_original_execution_context','mcp_original_job_wall_clock',
                                            'configured_source_terminal_commit_permitted']))
sql.append(function_registry(['mcp_secret_visible','private_pa_lineage_visible','require_team_scope','verified_scope',
                             'source_authority_active','verified_team_frame','check_closed_catalogue']+
                             ['private_pa_'+x+'_visible' for x in ['runs','tasks','agents','threads','channels','projects']], update=True))
sql.append("INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'public',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='assert_agent_todo_principal_scope';")
public = list(names.values())+['mcp_oauth_secret','mcp_server_credential_overrides','agent_triggers',
                            'agent_app_connection_requests','agent_todo_templates','agent_todos',
                            'queue_jobs','runs','tasks','agents','threads','channels','projects','agent_bindings']
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(x) for x in public)+']);')
sql.append("SELECT security.record_table_contracts('security',ARRAY['mcp_credential_origins','mcp_credential_use_receipts','mcp_health_terminal_permits','source_authority_grants']);")
compiled = '\n'.join(sql)+'\n'
destination = ROOT/'api/prisma/migrations/20260930130030_mcp_credential_recovery_isolation/migration.sql'
if destination.exists():
    assert destination.read_text() == compiled, 'Published core39 bytes must remain immutable.'
else:
    destination.parent.mkdir(exist_ok=True)
    destination.write_text(compiled)
keys = [{'model': 'AgentTriggerMcpDependency','table': 'agent_trigger_mcp_dependencies','index':'agent_trigger_mcp_dependencies_pkey',
         'columns':['id'],'contract':'globally_generated_private_row_uuid'},
        {'model':'AgentTriggerMcpDependency','table':'agent_trigger_mcp_dependencies','index':'mcp_trigger_dependency_original_epoch',
         'columns':['trigger_id','instance_id','credential_epoch'],'contract':'immutable_original_trigger_selected_credential_epoch'},
        {'model':'McpCredentialFailure','table':'mcp_credential_failures','index':'mcp_credential_failures_pkey',
         'columns':['id'],'contract':'globally_generated_private_row_uuid'},
        {'model':'McpCredentialFailure','table':'mcp_credential_failures','index':'mcp_failure_original_epoch',
         'columns':['instance_id','credential_ref','credential_epoch'],'contract':'immutable_original_credential_mint_epoch_namespace'},
        {'model':'AgentAppConnectionRequest','table':'agent_app_connection_requests','index':'mcp_recovery_card_original_epoch',
         'columns':['organization_id','team_id','origin_run_id','mcp_instance_id','recovery_credential_epoch'],
         'contract':'one_active_original_run_selected_credential_epoch_recovery_card'}]
(ROOT/'packages/db/scripts/mcp-recovery-unique-index-coverage.json').write_text(json.dumps(keys,indent=2)+'\n')
print('Compiled exact original MCP use, per-epoch recovery and private personal todo lineage.')
