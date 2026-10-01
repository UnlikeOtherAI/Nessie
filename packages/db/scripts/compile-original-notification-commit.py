"""AUTH221: private original-source locks, then one deferred recipient effect."""
import json
import re
import hashlib
from pathlib import Path
from schema_catalogue import ROOT, read_models
from reference_sql import function_registry, lit

templates = ROOT / 'packages/db/scripts/templates'
models = read_models()
tables = {model['table']: model for model in models.values()}
model_names = {model['table']: name for name, model in models.items()}
owner = 'nessie_notification_commit_owner'
base = (templates / 'original-notification-commit.sql').read_text()
source = (templates / 'original-notification-sources.sql').read_text()
execution = (templates / 'original-notification-execution.sql').read_text()
lineage = (templates / 'original-notification-lineage.sql').read_text()
frozen_execution = ROOT / 'api/prisma/migrations/20260930130030_mcp_credential_recovery_isolation/migration.sql'
assert hashlib.sha256(frozen_execution.read_bytes()).hexdigest() == '961b69245553488aa4b309c10c42ca4f0f29071e813381909bdab59369d5d963'
lineage_source = frozen_execution.read_text()
lineage_start = lineage_source.index('CREATE OR REPLACE FUNCTION security.private_pa_lineage_visible(')
lineage_end = lineage_source.index('\n$privacy$;', lineage_start) + len('\n$privacy$;')
canonical_lineage = lineage_source[lineage_start:lineage_end].replace(
    'CREATE OR REPLACE FUNCTION security.private_pa_lineage_visible(root_kind text,root_id uuid)',
    'CREATE FUNCTION security.private_pa_original_lineage_visible(root_kind text,root_id uuid,original_scope jsonb)', 1,
).replace('SELECT security.verified_scope() s', 'SELECT original_scope s', 1)
assert canonical_lineage in lineage
configured_sql = (ROOT / 'api/prisma/migrations/20260930120300_configured_source_metadata/migration.sql').read_text()
configured = dict(re.findall(r"WHEN '([^']+)' THEN '([^']+)'", configured_sql.split('$table$;')[0]))
assert len(configured) == 17
targets = json.loads((ROOT / 'packages/db/scripts/notification-baseline/configured-sweep-targets.json').read_text())['targets']
assert len(targets) == 23 and len({(t['kind'], t['variant']) for t in targets}) == 23

public = {
    'organizations': 'id external_org_id',
    'teams': 'id organization_id external_org_id external_team_id system_managed',
    'users': 'id token_version uoa_sub',
    'auth_sessions': 'id user_id selected_organization_id selected_team_id scope_generation revoked_at',
    'uoa_session_credentials': 'family_id user_id subject organization_id team_id token_version generation last_local_token_id refresh_token_expires_at',
    'refresh_tokens': 'id user_id session_id family_id expires_at revoked_at',
    'agent_access_credentials': 'id organization_id team_id user_id token_version expires_at revoked_at isolation_state',
    'voice_device_credentials': 'id organization_id team_id user_id session_id installation_id token_version expires_at revoked_at isolation_state',
    'voice_installations': 'id organization_id user_id revoked_at',
    'device_tokens': 'id organization_id user_id inactive_at',
    'web_push_subscriptions': 'id organization_id user_id',
    'queue_jobs': 'id organization_id team_id isolation_state data_kind status attempt claim_receipt_id claim_fence locked_until source_authority_ref source_authority_fence source_authority_kind topic payload authorizer_user_id',
    'user_alerts': 'id organization_id team_id isolation_state user_id read_at',
    'board_source_connections': 'id organization_id team_id isolation_state',
}
for table in configured.values():
    public[table] = public.get(table, '') + ' id organization_id team_id isolation_state source_authority_generation source_authority_ref source_authority_fence'
public['board_sources'] += ' connection_id'
for target in targets:
    public[target['table']] = public.get(target['table'], '') + ' ' + target['key']

metadata = []
for table, columns in sorted(public.items()):
    actual = {field['column'] for field in tables[table]['fields'].values()}
    selected = sorted(set(columns.split()))
    assert set(selected) <= actual, (table, set(selected) - actual)
    key = 'family_id' if table == 'uoa_session_credentials' else 'seq' if table == 'run_thread_pending_messages' else 'id'
    metadata.extend([
        f'GRANT SELECT({",".join(selected)}),UPDATE({key}) ON public.{table} TO {owner};',
        f'CREATE POLICY notification_source_metadata ON public.{table} FOR SELECT TO {owner} USING(true);',
        f'CREATE POLICY notification_source_lock ON public.{table} FOR UPDATE TO {owner} USING(true) WITH CHECK(false);',
    ])
private_keys = {'uoa_family_use_receipts': 'id', 'push_registration_bindings': 'endpoint_id',
                'session_authority_bindings': 'session_id', 'credential_authority_bindings': 'credential_id',
                'source_authority_grants': 'id', 'worker_boot_receipts': 'id', 'job_claim_receipts': 'id',
                'sweep_claim_receipts': 'id', 'sweep_target_refs': 'id', 'scope_deployments': 'singleton'}
for table, key in private_keys.items():
    metadata.extend([
        f'GRANT SELECT,UPDATE({key}) ON security.{table} TO {owner};',
        f'CREATE POLICY notification_source_metadata ON security.{table} FOR SELECT TO {owner} USING(true);',
        f'CREATE POLICY notification_source_lock ON security.{table} FOR UPDATE TO {owner} USING(true) WITH CHECK(false);',
    ])
metadata.extend([
    f'GRANT SELECT(key_id,not_before,expires_at,revoked_at),UPDATE(key_id) ON security.scope_signing_keys TO {owner};',
    f'CREATE POLICY notification_source_metadata ON security.scope_signing_keys FOR SELECT TO {owner} USING(true);',
    f'CREATE POLICY notification_source_lock ON security.scope_signing_keys FOR UPDATE TO {owner} USING(true) WITH CHECK(false);',
])

locks = ['CASE sweep.kind||\':\'||sweep.source_variant']
for target in targets:
    assert not target['joins']
    key_type = 'bigint' if target['key'] == 'seq' else 'uuid'
    locks.append(f" WHEN {lit(target['kind']+':'+target['variant'])} THEN PERFORM 1 FROM public.{target['table']}"
                 f" WHERE {target['key']}=sweep.target_key::{key_type} FOR SHARE;")
locks += [" ELSE RAISE EXCEPTION 'Original notification target kind refused' USING ERRCODE='42501'; END CASE;",
          "IF NOT FOUND THEN RAISE EXCEPTION 'Original notification target missing' USING ERRCODE='42501'; END IF;"]
source = source.replace('-- @NOTIFICATION_SWEEP_TARGET_LOCKS@', '\n'.join(locks))

parent_policies = []
for table in ['runs', 'tasks', 'agents', 'threads', 'channels', 'projects', 'agent_bindings', 'channel_members']:
    privacy_kind, privacy_key = ('Agent', 'agent_id') if table == 'agent_bindings' else (
        ('Channel', 'channel_id') if table == 'channel_members' else (model_names[table], 'id'))
    visible = f"security.private_pa_{'agents' if table == 'agent_bindings' else 'channels' if table == 'channel_members' else table}_visible({privacy_key})"
    predicate = ("security.original_notification_execution_permit() AND organization_id::text=security.verified_scope()->>'organizationId'"
                 " AND team_id::text=security.verified_scope()->>'teamId' AND isolation_state='active' AND "
                 + f"security.original_notification_parent_visible('{privacy_kind}',{privacy_key})")
    original_job = ("security.verified_scope()->>'authorityKind'='job_claim' AND security.verified_scope()->>'principalKind'='user'"
                    " AND organization_id::text=security.verified_scope()->>'organizationId'"
                    " AND team_id::text=security.verified_scope()->>'teamId' AND isolation_state='active' AND " + visible)
    parent_policies.extend([
        f'GRANT UPDATE(id) ON public.{table} TO nessie_mcp_execution_projection_owner;',
        f'CREATE POLICY notification_executable_parent ON public.{table} FOR SELECT TO nessie_mcp_execution_projection_owner USING({predicate});',
        f'CREATE POLICY notification_executable_lock ON public.{table} FOR UPDATE TO nessie_mcp_execution_projection_owner USING({predicate}) WITH CHECK(false);',
        f'CREATE POLICY original_executable_parent_lock ON public.{table} FOR UPDATE TO nessie_mcp_execution_projection_owner USING({original_job}) WITH CHECK(false);',
    ])
    if table == 'channel_members':
        # The original projector did not read membership metadata. Both its
        # original-source snapshot and recipient recheck must see the same
        # canonical members, never an absent initial snapshot adopted later.
        parent_policies.append(
            f'CREATE POLICY original_executable_member_metadata ON public.{table} FOR SELECT '
            f'TO nessie_mcp_execution_projection_owner USING({original_job});')
queue_predicate = """security.original_notification_execution_permit() AND EXISTS(
 SELECT 1 FROM security.notification_producer_commits p JOIN security.uoa_family_use_receipts r ON r.id=p.receipt_id
 JOIN security.job_claim_receipts c ON c.id=(r.request_control->>'authorityRef')::uuid
  AND c.fence=r.request_control->>'authorityFence' WHERE p.backend_pid=pg_backend_pid()
  AND p.full_xid=pg_current_xact_id()::text AND c.queue_job_id=queue_jobs.id
  AND c.organization_id=queue_jobs.organization_id AND c.team_id=queue_jobs.team_id
  AND queue_jobs.claim_receipt_id=c.id AND queue_jobs.claim_fence=c.fence)"""
parent_policies.extend([
    'GRANT UPDATE(id) ON public.queue_jobs TO nessie_mcp_execution_projection_owner;',
    f'CREATE POLICY notification_original_queue ON public.queue_jobs FOR SELECT TO nessie_mcp_execution_projection_owner USING({queue_predicate});',
    f'CREATE POLICY notification_original_queue_lock ON public.queue_jobs FOR UPDATE TO nessie_mcp_execution_projection_owner USING({queue_predicate}) WITH CHECK(false);',
    "CREATE POLICY original_notification_queue_metadata ON public.queue_jobs FOR SELECT TO nessie_mcp_execution_projection_owner"
    " USING(security.verified_scope()->>'authorityKind'='job_claim' AND security.verified_scope()->>'principalKind'='user'"
    " AND organization_id::text=security.verified_scope()->>'organizationId'"
    " AND team_id::text=security.verified_scope()->>'teamId' AND claim_receipt_id::text=security.verified_scope()->>'authorityRef'"
    " AND claim_fence=security.verified_scope()->>'authorityFence' AND status='processing'"
    " AND locked_until>clock_timestamp() AND topic IN ('attention.dispatch','run.execute'));",
    "CREATE POLICY original_notification_queue_metadata_lock ON public.queue_jobs FOR UPDATE TO nessie_mcp_execution_projection_owner"
    " USING(security.verified_scope()->>'authorityKind'='job_claim' AND security.verified_scope()->>'principalKind'='user'"
    " AND organization_id::text=security.verified_scope()->>'organizationId'"
    " AND team_id::text=security.verified_scope()->>'teamId' AND claim_receipt_id::text=security.verified_scope()->>'authorityRef'"
    " AND claim_fence=security.verified_scope()->>'authorityFence' AND status='processing'"
    " AND locked_until>clock_timestamp() AND topic IN ('attention.dispatch','run.execute')) WITH CHECK(false);",
    "CREATE POLICY original_executable_queue_lock ON public.queue_jobs FOR UPDATE TO nessie_mcp_execution_projection_owner"
    " USING(security.verified_scope()->>'authorityKind'='job_claim' AND organization_id::text=security.verified_scope()->>'organizationId'"
    " AND team_id::text=security.verified_scope()->>'teamId' AND claim_receipt_id::text=security.verified_scope()->>'authorityRef'"
    " AND claim_fence=security.verified_scope()->>'authorityFence' AND status='processing' AND topic='run.execute') WITH CHECK(false);",
    'GRANT UPDATE(id) ON security.job_claim_receipts TO nessie_mcp_execution_projection_owner;',
    'CREATE POLICY notification_original_claim_lock ON security.job_claim_receipts FOR UPDATE TO nessie_mcp_execution_projection_owner USING(true) WITH CHECK(false);',
])
parent_metadata = json.loads((ROOT / 'packages/db/scripts/notification-baseline/execution-parent-metadata.json').read_text())
assert set(parent_metadata) == {'runs', 'tasks', 'agents', 'threads', 'channels', 'projects', 'agent_bindings', 'channel_members'}
where = {'runs': 'x.id=parents.run_id', 'tasks': 'x.id=parents.task_id', 'threads': 'x.id=parents.thread_id',
         'channels': 'x.id=parents.channel_id', 'projects': 'x.id=parents.project_id',
         'agents': 'x.id=ANY(ancestor_ids)',
         'agent_bindings': 'x.agent_id=ANY(ancestor_ids) AND x.channel_id=parents.channel_id',
         'channel_members': 'x.channel_id=parents.channel_id'}
snapshot = []
for table, target in sorted(parent_metadata.items()):
    actual = {field['column'] for field in tables[table]['fields'].values()}
    assert target['model'] == model_names[table] and set(target['columns']) <= actual
    parent_policies.append(f'GRANT SELECT({",".join(target["columns"])}),UPDATE(id) ON public.{table} TO nessie_mcp_execution_projection_owner;')
    values = ','.join(f'x."{column}"' for column in target['columns'])
    snapshot.append(f"'{table}',(SELECT jsonb_agg(jsonb_build_array({values}) ORDER BY x.id) FROM public.{table} x WHERE {where[table]})")
snapshot.append("'queuePayloadDigest',encode(public.digest(p::text,'sha256'),'hex')")
execution = execution.replace('-- @NOTIFICATION_EXECUTION_PARENT_POLICIES@', '\n'.join(parent_policies))

# Refactor the already published canonical projection into a private common
# implementation. Its two wrappers keep their distinct actual-source doors.
original = (ROOT / 'api/prisma/migrations/20260930130030_mcp_credential_recovery_isolation/migration.sql').read_text()
begin = original.index('CREATE FUNCTION security.mcp_original_execution_context() RETURNS jsonb')
end = original.index('\nALTER FUNCTION security.mcp_original_execution_context()', begin)
projection = original[begin:end]
projection = projection.replace('security.mcp_original_execution_context()',
                                'security.mcp_original_execution_projection_for_claim(original_claim_id uuid,original_claim_fence text)', 1)
declaration = 'DECLARE s jsonb:=security.require_team_scope(); p jsonb; actor uuid; parents record;'
assert projection.count(declaration) == 1
projection = projection.replace(declaration, '''DECLARE installed jsonb:=security.require_team_scope(); s jsonb; p jsonb; actor uuid; parents record;
 original_claim security.job_claim_receipts; original_receipt security.uoa_family_use_receipts;
 ancestor_ids uuid[];''')
admission = '''
 SELECT c.* INTO original_claim FROM security.job_claim_receipts c WHERE c.id=claim_id AND c.fence=claim_fence
  AND c.principal_kind='user' AND c.settled_at IS NULL FOR SHARE;
 IF original_claim.id IS NULL OR original_claim.admission_expires_at IS NULL
  OR original_claim.admission_expires_at<=clock_timestamp() OR original_claim.lease_expires_at<=clock_timestamp()
  OR original_claim.admission_digest<>original_claim.nonce_digest THEN
  RAISE EXCEPTION 'Original executable claim retired' USING ERRCODE='42501'; END IF;
 IF installed->>'authorityKind'='job_claim' THEN
  IF installed->>'authorityRef' IS DISTINCT FROM claim_id::text OR installed->>'authorityFence' IS DISTINCT FROM claim_fence
   OR installed->>'principalId' IS DISTINCT FROM original_claim.principal_id
   OR installed->>'subjectVersion' IS DISTINCT FROM original_claim.subject_version::text
   OR installed->>'organizationId' IS DISTINCT FROM original_claim.organization_id::text
   OR installed->>'teamId' IS DISTINCT FROM original_claim.team_id::text THEN
   RAISE EXCEPTION 'Original executable scope changed' USING ERRCODE='42501'; END IF;
  s:=installed;
 ELSE
  IF security.original_notification_execution_permit() IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Original notification projection refused' USING ERRCODE='42501'; END IF;
  SELECT r.* INTO original_receipt FROM security.uoa_family_use_receipts r
   JOIN security.notification_producer_commits p ON p.receipt_id=r.id AND p.receipt_fence=r.fence
   WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
    AND r.request_control->>'kind'='job_receipt' AND r.request_control->>'authorityRef'=claim_id::text
    AND r.request_control->>'authorityFence'=claim_fence AND r.organization_id=original_claim.organization_id
    AND r.team_id=original_claim.team_id AND r.request_control->>'principalId'=original_claim.principal_id
    AND r.request_control->>'subjectVersion'=original_claim.subject_version::text;
  IF original_receipt.id IS NULL THEN
   RAISE EXCEPTION 'Original notification claim changed' USING ERRCODE='42501'; END IF;
  s:=original_receipt.request_control||jsonb_build_object('authorityKind','job_claim','principalKind','user',
   'sourceAuthorityRef',original_claim.source_authority_ref,'sourceAuthorityFence',original_claim.source_authority_fence);
 END IF;
'''
admission = re.sub(r'\bclaim_id\b', 'original_claim_id', admission)
admission = re.sub(r'\bclaim_fence\b', 'original_claim_fence', admission)
projection = projection.replace('BEGIN\n', 'BEGIN\n' + admission, 1)
marker = "AND source_authority_ref::text=s->>'sourceAuthorityRef' AND source_authority_fence=s->>'sourceAuthorityFence';"
assert projection.count(marker) == 1
projection = projection.replace(marker, marker[:-1]+' FOR SHARE;')
assert projection.count('FOR SHARE OF r;') == 1
projection = projection.replace('FOR SHARE OF r;', 'FOR UPDATE OF r,t,a,h,c,j;')
privacy = 'AND security.private_pa_runs_visible(r.id) AND security.private_pa_tasks_visible(t.id)'
assert projection.count(privacy) == 1
projection = projection.replace(privacy, """AND CASE WHEN installed->>'authorityKind'='job_claim'
   THEN security.private_pa_runs_visible(r.id) AND security.private_pa_tasks_visible(t.id)
   ELSE security.original_notification_parent_visible('Run',r.id)
    AND security.original_notification_parent_visible('Task',t.id) END""")
parent_locks = '''
 WITH RECURSIVE ancestry AS (
  SELECT a.id,a.parent_agent_id,ARRAY[a.id] AS seen FROM public.agents a WHERE a.id=parents.agent_id
  UNION ALL SELECT a.id,a.parent_agent_id,x.seen||a.id FROM ancestry x JOIN public.agents a ON a.id=x.parent_agent_id
   WHERE cardinality(x.seen)<16 AND NOT a.id=ANY(x.seen)
    AND a.organization_id=original_claim.organization_id AND a.team_id=original_claim.team_id
    AND a.isolation_state='active' AND a.deleted_at IS NULL)
 SELECT array_agg(id ORDER BY id) INTO ancestor_ids FROM ancestry;
 PERFORM 1 FROM public.agents WHERE id=ANY(ancestor_ids) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.agent_bindings WHERE agent_id=ANY(ancestor_ids) AND channel_id=parents.channel_id
  AND organization_id=original_claim.organization_id AND team_id=original_claim.team_id
  AND isolation_state='active' ORDER BY id FOR UPDATE;
 IF NOT FOUND OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original executable binding retired' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.channel_members WHERE channel_id=parents.channel_id
  AND organization_id=original_claim.organization_id AND team_id=original_claim.team_id
  AND isolation_state='active' ORDER BY id FOR UPDATE;
'''
projection = projection.replace(" RETURN jsonb_build_object('agentId'", parent_locks + " RETURN jsonb_build_object('agentId'", 1)
projection += '''
ALTER FUNCTION security.mcp_original_execution_projection_for_claim(uuid,text) OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.mcp_original_execution_projection_for_claim(uuid,text) FROM PUBLIC;
'''
result_marker = "'executorDigest',parents.executor_digest);"
assert projection.count(result_marker) == 1
projection = projection.replace(result_marker, "'executorDigest',parents.executor_digest,'_origin',jsonb_build_object(\n"
                                + ',\n'.join(snapshot) + '));')
execution = execution.replace('-- @NOTIFICATION_CANONICAL_EXECUTION_PROJECTION@', projection)

role_end = base.index('ALTER TABLE security.uoa_family_use_receipts ADD COLUMN')
ledger_begin = base.index('CREATE TABLE security.notification_producer_commits')
ledger_end = base.index('-- Capture handoff before')
guard_begin = base.index('ALTER FUNCTION security.check_closed_catalogue(text) RENAME')
source_sql = base[:role_end] + base[ledger_begin:ledger_end] + '\n'.join(metadata) + '\n' + source
source_sql += base[guard_begin:].replace('-- @NOTIFICATION_CATALOGUE_REGISTRATION@', '')
source_names = ['lock_notification_issuer', 'lock_original_notification_author', 'original_notification_attention_target',
                'check_before_notification_commit_catalogue', 'check_closed_catalogue']
source_sql += function_registry(source_names) + '\n'
changed = ['require_team_scope', 'verified_scope', 'verified_team_frame', 'auth_family_request_active',
           'auth_recipient_session_binding', 'source_authority_active', 'configured_source_table', 'configured_source_metadata',
           'mcp_original_job_wall_clock']
source_sql += function_registry(changed, update=True) + '\n'
def table_contracts(schema, names):
    return 'SELECT security.record_table_contracts(' + lit(schema) + ',ARRAY[' + ','.join(lit(x) for x in sorted(names)) + ']);\n'

source_sql += table_contracts('public', public)
source_sql += table_contracts('security', list(private_keys) + ['scope_signing_keys', 'notification_producer_commits'])
lineage += function_registry(['private_pa_original_lineage_visible']) + '\n'
lineage += function_registry(['private_pa_lineage_visible'], update=True) + '\n'
execution += function_registry(['original_notification_execution_permit', 'original_notification_parent_visible',
                                'capture_original_notification_execution_origin', 'mcp_original_execution_projection_for_claim',
                                'lock_original_notification_execution']) + '\n'
execution += function_registry(['mcp_original_execution_context'], update=True) + '\n'
execution += table_contracts('public', list(parent_metadata) + ['queue_jobs'])
execution += table_contracts('security', ['notification_execution_origins', 'notification_producer_commits', 'uoa_family_use_receipts', 'job_claim_receipts'])
commit_sql = base[role_end:ledger_begin] + base[ledger_end:guard_begin]
for marker in ['-- @NOTIFICATION_METADATA_GRANTS@', '-- @NOTIFICATION_SOURCE_LOCKS@', '-- @NOTIFICATION_EXECUTION_LOCKS@']:
    commit_sql = commit_sql.replace(marker, '')
commit_sql += function_registry(['auth_begin_before_notification_commit', 'auth_begin_purpose_capability',
                                 'original_notification_pins', 'capture_original_notification_commit',
                                 'recheck_original_notification_commit']) + '\n'
commit_sql += table_contracts('security', ['notification_producer_commits', 'uoa_family_use_receipts'])
assert '@NOTIFICATION_' not in source_sql + execution + commit_sql
audience_sql = (ROOT / 'packages/db/scripts/templates/original-notification-audience.sql').read_text()
for name, sql in [('20260930170044_original_notification_lineage', lineage),
                  ('20260930170045_original_notification_sources', source_sql),
                  ('20260930170046_original_notification_execution', execution),
                  ('20260930170050_original_notification_commit', commit_sql),
                  ('20260930170060_original_notification_audience', audience_sql)]:
    assert len(sql.splitlines()) <= 500, (name, len(sql.splitlines()))
    path = ROOT / 'api/prisma/migrations' / name / 'migration.sql'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(sql)
    print(name, len(sql.splitlines()), 'lines')
