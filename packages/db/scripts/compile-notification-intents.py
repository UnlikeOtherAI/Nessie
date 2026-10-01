"""Compile the closed five-parent notification outbox and actual endpoint lifecycle."""
import hashlib
import re
from schema_catalogue import ROOT, read_models
from reference_sql import function_registry, lit

templates = ROOT / 'packages/db/scripts/templates'
owner = 'nessie_notification_commit_owner'
models = {m['table']: m for m in read_models().values()}


def template(name):
    return (templates / ('notification-' + name + '.sql')).read_text()


def registry(sql, changed=()):
    names = set(re.findall(r'CREATE(?: OR REPLACE)? FUNCTION security\.([a-z_]+)\(', sql)) | set(changed)
    record = function_registry(sorted(names))
    return record[:-1] + (' ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET '
                         'definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;\n')


def contracts(schema, names):
    return f'SELECT security.record_table_contracts({lit(schema)},ARRAY[' + ','.join(lit(n) for n in sorted(set(names))) + ']);\n'


def private_tables(names, roles):
    result = []
    for name in names:
        result += [f'ALTER TABLE security.{name} OWNER TO nessie_data_owner;',
                   f'ALTER TABLE security.{name} ENABLE ROW LEVEL SECURITY;',
                   f'ALTER TABLE security.{name} FORCE ROW LEVEL SECURITY;',
                   f'REVOKE ALL ON security.{name} FROM PUBLIC;',
                   f"INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)"
                   f" VALUES('security',{lit(name)},'table','PRIVATE_AUTHORITY');"]
        for role, privileges in roles.items():
            result += [f'GRANT {privileges} ON security.{name} TO {role};',
                       f'CREATE POLICY original_notification_metadata_{role} ON security.{name} TO {role}'
                       ' USING(true) WITH CHECK(true);']
    return '\n'.join(result) + '\n'


def metadata_grants(columns):
    result = []
    for table, fields in sorted(columns.items()):
        actual = {f['column'] for f in models[table]['fields'].values()}
        selected = sorted(set(fields.split()))
        assert set(selected) <= actual, (table, set(selected) - actual)
        result += [f'GRANT SELECT({",".join(selected)}),UPDATE(id) ON public.{table} TO {owner};',
                   f'CREATE POLICY original_intent_metadata ON public.{table} FOR SELECT TO {owner} USING(true);',
                   f'CREATE POLICY original_intent_lock ON public.{table} FOR UPDATE TO {owner} USING(true) WITH CHECK(false);']
    return '\n'.join(result) + '\n'


frozen_locks = ROOT / 'api/prisma/migrations/20260930170045_original_notification_sources/migration.sql'
assert hashlib.sha256(frozen_locks.read_bytes()).hexdigest() == '6d0920a2c96c7a92ec4e140305758223b57f5420df3376986eccab188e5bff40'
locked_source = frozen_locks.read_text()
begin = locked_source.index('CREATE FUNCTION security.lock_original_notification_author(')
end = locked_source.index('\nALTER FUNCTION security.lock_original_notification_author(', begin)
original_lock = locked_source[begin:end]
original_lock = original_lock.replace('lock_original_notification_author(receipt_id uuid,receipt_fence text)',
                                      'lock_notification_author_control(c jsonb)', 1)
original_lock = original_lock.replace('DECLARE r security.uoa_family_use_receipts; c jsonb;', 'DECLARE', 1)
begin = original_lock.index(' SELECT a.* INTO r FROM security.uoa_family_use_receipts')
end = original_lock.index(' c:=r.request_control;', begin) + len(' c:=r.request_control;')
original_lock = original_lock[:begin] + original_lock[end:]
original_lock = original_lock.replace('r.organization_id', "(c->>'organizationId')::uuid").replace(
    'r.team_id', "(c->>'teamId')::uuid").replace('r.external_org_id', "c->>'externalOrganizationId'").replace(
    'r.external_team_id', "c->>'externalTeamId'").replace('security.auth_family_request_active(c)',
                                                          'security.notification_request_active(c)')
original_lock += f'\nALTER FUNCTION security.lock_notification_author_control(jsonb) OWNER TO {owner};\n'
original_lock += 'REVOKE ALL ON FUNCTION security.lock_notification_author_control(jsonb) FROM PUBLIC;\n'
original_lock += 'GRANT EXECUTE ON FUNCTION security.lock_notification_author_control(jsonb) TO nessie_auth_broker_owner;\n'

intents = ['notification_intents', 'notification_intent_prepares', 'notification_intent_effects']
source = template('intents').replace('-- @INTENT_TABLES@', private_tables(intents, {owner: 'SELECT,INSERT,UPDATE'}))
source += template('original-source').replace('-- @ORIGINAL_SOURCE_LOCK@', original_lock)
source += f'''GRANT EXECUTE ON FUNCTION security.current_control(),security.control_frame(text),security.control_metadata(jsonb),
 security.require_team_scope(),security.capture_queue_source_authority(),security.source_authority_record(uuid,text),
 security.private_pa_original_lineage_visible(text,uuid,jsonb) TO {owner};
GRANT EXECUTE ON FUNCTION security.current_control(),security.notification_request_active(jsonb),
 security.notification_transaction_control(jsonb,text) TO nessie_scope_verifier;
GRANT INSERT ON security.control_use_receipts TO nessie_scope_verifier;
CREATE POLICY original_notification_transaction ON security.control_use_receipts FOR INSERT TO nessie_scope_verifier WITH CHECK(true);
GRANT SELECT ON security.notification_intents TO nessie_auth_broker_owner;
CREATE POLICY original_notification_intent_source ON security.notification_intents FOR SELECT TO nessie_auth_broker_owner USING(true);
GRANT INSERT ON public.queue_jobs TO {owner};
CREATE POLICY original_notification_prepare_job ON public.queue_jobs FOR INSERT TO {owner}
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND topic='notification.materialize'
  AND security.verified_scope()->>'principalKind'='user'
  AND authorizer_user_id::text=security.verified_scope()->>'principalId');
'''
source += registry(source, ['current_control', 'control_frame', 'control_metadata', 'require_team_scope',
                           'capture_queue_source_authority', 'source_authority_record', 'private_pa_original_lineage_visible'])
source += contracts('security', intents + ['control_use_receipts']) + contracts('public', ['queue_jobs'])

parent_columns = {
    'messages': 'id organization_id team_id isolation_state thread_id user_id agent_id on_behalf_of_user_id root_message_id '
                'created_at edited_at is_announcement deleted_at',
    'threads': 'id organization_id team_id isolation_state channel_id',
    'channels': 'id organization_id team_id isolation_state project_id type visibility system_channel_type deleted_at',
    'channel_members': 'id organization_id team_id isolation_state channel_id user_id',
    'tasks': 'id organization_id team_id isolation_state project_id assignee_user_id updated_at status archived_at',
    'task_events': 'id organization_id team_id isolation_state task_id event_type payload created_at',
    'approval_requests': 'id organization_id team_id isolation_state project_id channel_id task_id run_id agent_id '
                         'agent_access_credential_id required_approver_user_id required_approver_role updated_at expires_at status',
    'knowledge_pages': 'id organization_id team_id isolation_state space_id project_id published_version_id revision updated_at deleted_at status',
    'knowledge_page_versions': 'id organization_id team_id isolation_state page_id version_number created_at',
    'knowledge_spaces': 'id organization_id team_id isolation_state project_id owner_agent_id visibility created_by updated_at deleted_at',
    'knowledge_space_members': 'id organization_id team_id isolation_state space_id user_id',
    'projects': 'id organization_id team_id isolation_state visibility deleted_at',
    'project_members': 'id organization_id team_id isolation_state project_id user_id',
    'agents': 'id organization_id team_id isolation_state owner_user_id parent_agent_id visibility system_managed deleted_at',
    'agent_bindings': 'id organization_id team_id isolation_state agent_id channel_id',
    'message_basis_scopes': 'id organization_id team_id isolation_state message_id scope_type scope_id',
    'message_disclosure_sources': 'id organization_id team_id isolation_state message_id source_channel_id source_author_user_id',
    'knowledge_page_version_basis_scopes': 'id organization_id team_id isolation_state version_id scope_type scope_id',
    'knowledge_page_version_disclosure_sources': 'id organization_id team_id isolation_state version_id source_channel_id source_author_user_id',
}
revision_tables = {
    'messages': 'Message', 'tasks': 'Task', 'task_events': 'TaskEvent', 'approval_requests': 'ApprovalRequest',
    'knowledge_pages': 'KnowledgePage', 'knowledge_page_versions': 'KnowledgePageVersion',
}
revision_ingress = 'LOCK TABLE ' + ','.join('public.' + name for name in revision_tables) + ' IN SHARE ROW EXCLUSIVE MODE;\n'
for table, kind in revision_tables.items():
    revision_ingress += f'''INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT {lit(kind)},id,organization_id,team_id,'historical' FROM public.{table};
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.{table}
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();
'''
parents = template('parent-revisions').replace('-- @PARENT_REVISION_TABLE@', private_tables(
    ['notification_parent_revisions'], {owner: 'SELECT,INSERT,UPDATE'})).replace('-- @PARENT_REVISION_INGRESS@', revision_ingress)
parents += metadata_grants(parent_columns) + template('intent-parents') + template('intent-disclosure')
parents += registry(parents) + contracts('public', parent_columns) + contracts('security', ['notification_parent_revisions'])

effects = template('intent-materialize') + template('intent-effects')
effects += f'''GRANT EXECUTE ON FUNCTION security.materialize_original_notification_intent(jsonb) TO nessie_runtime;
GRANT SELECT(event_key,kind,task_id,knowledge_page_id),INSERT,UPDATE(read_at) ON public.user_alerts TO {owner};
CREATE POLICY original_notification_alert_write ON public.user_alerts TO {owner}
 USING(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND user_id::text=security.verified_scope()->>'principalId'
  AND security.original_notification_execution_permit())
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND user_id::text=security.verified_scope()->>'principalId'
  AND security.original_notification_execution_permit());
CREATE POLICY original_notification_attention_child ON public.queue_jobs FOR INSERT TO {owner}
 WITH CHECK(security.notification_intent_child_permitted(to_jsonb(queue_jobs)));
GRANT INSERT ON public.realtime_events TO {owner};
GRANT SELECT(id) ON public.realtime_events TO {owner};
GRANT USAGE,SELECT ON SEQUENCE public.realtime_events_id_seq TO {owner};
CREATE POLICY original_notification_fixed_outbox ON public.realtime_events FOR INSERT TO {owner}
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND recipient_user_id::text=security.verified_scope()->>'principalId'
  AND event_type='alert.created' AND security.original_notification_execution_permit());
'''
effects += registry(effects) + registry('', ['auth_registered_endpoint_active', 'queue_source_before_notification_intents'])
effects += contracts('public', ['user_alerts', 'queue_jobs', 'realtime_events'])

endpoint_template = template('endpoint-binding')
tables_end = endpoint_template.index('CREATE FUNCTION security.notification_recipient_binding(')
binding_begin = endpoint_template.index('CREATE FUNCTION security.bind_original_notification_endpoint(')
local_tables = ['local_notification_receipts', 'local_notification_commits', 'notification_local_role_reads']
endpoint_table_end = endpoint_template.index('CREATE TABLE security.local_notification_receipts')
local = endpoint_template[endpoint_table_end:tables_end].replace('-- @ENDPOINT_TABLES@', private_tables(
    local_tables, {owner: 'SELECT,INSERT', 'nessie_auth_broker_owner': 'SELECT,INSERT', 'nessie_mcp_execution_projection_owner': 'SELECT'}))
local += endpoint_template[tables_end:binding_begin] + template('local-recipient')
# Keep the published dual-source receipt checks byte-for-byte except for the
# endpoint-before-binding order shared by actual registration and retirement.
frozen_commit = ROOT / 'api/prisma/migrations/20260930170050_original_notification_commit/migration.sql'
assert hashlib.sha256(frozen_commit.read_bytes()).hexdigest() == '458b5b12d690cce587026a07fd2653f89a657401d47267474beb7b113197fe33'
commit_source = frozen_commit.read_text()
begin = commit_source.index('CREATE FUNCTION security.original_notification_pins(')
end = commit_source.index('\nALTER FUNCTION security.original_notification_pins(', begin)
pins = commit_source[begin:end].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)
pins_binding_begin = pins.index(' SELECT b.* INTO registration FROM security.push_registration_bindings b')
endpoint_begin = pins.index(" IF r.endpoint_kind='native' THEN", pins_binding_begin)
endpoint_end = pins.index('\n IF NOT FOUND OR family.family_id', endpoint_begin)
binding = pins[pins_binding_begin:endpoint_begin]
endpoint = pins[endpoint_begin:endpoint_end]
endpoint += "\n IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint retired' USING ERRCODE='42501';END IF;\n"
pins = pins[:pins_binding_begin] + endpoint + binding + pins[endpoint_end:]
local += pins + f'\nALTER FUNCTION security.original_notification_pins(uuid,text) OWNER TO {owner};\n'
local += '''GRANT SELECT,INSERT ON security.notification_local_role_reads TO nessie_scope_verifier;
CREATE POLICY original_local_role_pin ON security.notification_local_role_reads TO nessie_scope_verifier USING(true) WITH CHECK(true);
GRANT UPDATE(user_id) ON public.organization_members,public.team_members TO nessie_scope_verifier;
GRANT UPDATE(id) ON public.organizations,public.teams TO nessie_scope_verifier;
CREATE POLICY original_local_notification_structure_lock ON public.organizations FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.organization_id=organizations.id)) WITH CHECK(false);
CREATE POLICY original_local_notification_structure_lock ON public.teams FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.organization_id=teams.organization_id AND p.team_id=teams.id)) WITH CHECK(false);
CREATE POLICY original_local_notification_role ON public.organization_members FOR SELECT TO nessie_scope_verifier USING(
 security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.organization_id=organization_members.organization_id AND p.user_id=organization_members.user_id));
CREATE POLICY original_local_notification_role ON public.team_members FOR SELECT TO nessie_scope_verifier USING(
 security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.team_id=team_members.team_id AND p.user_id=team_members.user_id));
CREATE POLICY original_local_notification_role_lock ON public.organization_members FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled()) WITH CHECK(false);
CREATE POLICY original_local_notification_role_lock ON public.team_members FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled()) WITH CHECK(false);
GRANT SELECT(preferences) ON public.users TO nessie_auth_broker_owner;
GRANT EXECUTE ON FUNCTION security.notification_endpoint_active(security.push_registration_bindings) TO nessie_auth_broker_owner;
'''
local += registry(local) + registry('', ['notification_request_active', 'notification_transaction_control'])
local += contracts('security', local_tables) + contracts('public', ['organization_members', 'team_members', 'users',
                                                                  'organizations', 'teams'])

routes = ['notification_route_tombstones', 'notification_endpoint_routes']
endpoints = template('endpoint-ingress').replace('-- @ENDPOINT_INGRESS_TABLE@', private_tables(
    ['notification_endpoint_writes'], {owner: 'SELECT,INSERT,UPDATE'}))
endpoints += template('endpoint-routes').replace('-- @ROUTE_TABLES@', private_tables(routes, {owner: 'SELECT,INSERT,UPDATE'}))
endpoints += endpoint_template[:endpoint_table_end] + private_tables(['notification_endpoint_commits'], {owner: 'SELECT,INSERT'})
endpoints += endpoint_template[binding_begin:]
endpoints += template('endpoint-generations').replace('-- @GENERATION_TABLE@', private_tables(
    ['notification_session_generations'], {'nessie_auth_broker_owner': 'SELECT,INSERT', owner: 'SELECT'}))
endpoints += f'''GRANT SELECT(token,registration_version),UPDATE(inactive_at,registration_version) ON public.device_tokens TO {owner};
GRANT SELECT(endpoint),DELETE ON public.web_push_subscriptions TO {owner};
CREATE POLICY original_notification_endpoint_native_write ON public.device_tokens FOR UPDATE TO {owner}
 USING(organization_id::text=security.verified_scope()->>'organizationId' AND user_id::text=security.verified_scope()->>'principalId')
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId' AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_notification_endpoint_web_retire ON public.web_push_subscriptions FOR DELETE TO {owner}
 USING(organization_id::text=security.verified_scope()->>'organizationId' AND user_id::text=security.verified_scope()->>'principalId');
GRANT INSERT,UPDATE ON security.push_registration_bindings TO {owner};
CREATE POLICY original_notification_endpoint_binding_write ON security.push_registration_bindings TO {owner}
 USING(true) WITH CHECK(true);
GRANT SELECT,INSERT,UPDATE ON public.push_registration_generations TO nessie_auth_broker_owner;
CREATE POLICY original_notification_native_clock ON public.push_registration_generations TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_get_directory_binding','auth_bind_notification_endpoint','auth_retire_notification_endpoint'))
 WITH CHECK(security.current_control()->>'operation' IN ('auth_get_directory_binding','auth_bind_notification_endpoint','auth_retire_notification_endpoint'));
'''
endpoints += registry(endpoints) + registry('', ['notification_recipient_binding', 'lock_notification_author_control',
                                               'auth_directory_before_notification_generation'])
endpoints += contracts('security', routes + ['notification_session_generations', 'notification_endpoint_commits',
                                           'notification_endpoint_writes', 'push_registration_bindings'])
endpoints += contracts('public', ['device_tokens', 'web_push_subscriptions', 'push_registration_generations'])

continuation = template('local-execution')
frozen_lineage = ROOT / 'api/prisma/migrations/20260930170044_original_notification_lineage/migration.sql'
assert hashlib.sha256(frozen_lineage.read_bytes()).hexdigest() == 'a0042b6ebadd1465f2f53575b91bb98a59c60a39335704c2224881f1a30065da'
lineage_source = frozen_lineage.read_text()
lineage_edges = {}
lineage_tables = {}
for line in lineage_source.splitlines():
    match = re.match(r'''SELECT p.kind,p.node_id FROM public\."([^"]+)" t .* WHERE n.kind='([^']+)' ''', line)
    if match:
        lineage_edges[match[2]] = (line, set(re.findall(r"\('([^']+)'::text,", line)))
        lineage_tables[match[2]] = match[1]
    match = re.match(r''' WHEN '([^']+)' THEN EXISTS\(SELECT 1 FROM public\."([^"]+)" t ''', line)
    if match:
        lineage_tables[match[1]] = match[2]
closed_kinds = {'Message', 'Task', 'ApprovalRequest', 'KnowledgePage', 'KnowledgePageVersion'}
while True:
    expanded = closed_kinds | {target for kind in closed_kinds for target in lineage_edges.get(kind, ('', set()))[1]}
    if expanded == closed_kinds:
        break
    closed_kinds = expanded
assert len(closed_kinds) == 47
edge_sql = '\n UNION ALL '.join(lineage_edges[kind][0] for kind in sorted(closed_kinds) if kind in lineage_edges)
continuation += '''CREATE FUNCTION security.notification_parent_lineage_nodes(root_kind text,root_id uuid,original_scope jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $nodes$
 WITH RECURSIVE original AS (SELECT original_scope s),lineage(kind,node_id) AS (SELECT root_kind,root_id UNION
 SELECT p.kind,p.node_id FROM lineage n CROSS JOIN original CROSS JOIN LATERAL (
''' + edge_sql + ''') p WHERE p.node_id IS NOT NULL)
 SELECT CASE WHEN count(*)<=10000 THEN jsonb_agg(jsonb_build_object('kind',kind,'id',node_id) ORDER BY kind,node_id)
 ELSE NULL END FROM lineage
$nodes$;
ALTER FUNCTION security.notification_parent_lineage_nodes(text,uuid,jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.notification_parent_lineage_nodes(text,uuid,jsonb) FROM PUBLIC;
CREATE FUNCTION security.lock_notification_parent_lineage(root_kind text,root_id uuid,original_scope jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $locks$
DECLARE nodes jsonb;node jsonb;table_name text;locked uuid;s jsonb:=security.require_team_scope();
BEGIN
 IF root_kind NOT IN ('Message','Task','ApprovalRequest','KnowledgePage','KnowledgePageVersion','Agent')
  OR original_scope->>'principalKind' IS DISTINCT FROM 'user'
  OR original_scope->>'organizationId' IS DISTINCT FROM s->>'organizationId'
  OR original_scope->>'teamId' IS DISTINCT FROM s->>'teamId' THEN RETURN false;END IF;
 nodes:=security.notification_parent_lineage_nodes(root_kind,root_id,original_scope);
 IF nodes IS NULL THEN RETURN false;END IF;
 FOR node IN SELECT n FROM jsonb_array_elements(nodes) n LOOP
  table_name:=CASE node->>'kind'
''' + '\n'.join(' WHEN ' + lit(kind) + ' THEN ' + lit(lineage_tables[kind]) for kind in sorted(closed_kinds)) + ''' ELSE NULL END;
  IF table_name IS NULL THEN RETURN false;END IF;
  -- The table is compiled from the frozen canonical graph; neither SQL nor a
  -- table selector is supplied by a caller, and only its identifier is read.
  EXECUTE format('SELECT id FROM public.%I WHERE id=$1 FOR UPDATE',table_name) INTO locked USING (node->>'id')::uuid;
  IF locked IS NULL THEN RETURN false;END IF;
 END LOOP;
 RETURN nodes=security.notification_parent_lineage_nodes(root_kind,root_id,original_scope)
  AND security.private_pa_original_lineage_visible(root_kind,root_id,original_scope);
END $locks$;
ALTER FUNCTION security.lock_notification_parent_lineage(text,uuid,jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.lock_notification_parent_lineage(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_notification_parent_lineage(text,uuid,jsonb) TO nessie_notification_commit_owner;
GRANT EXECUTE ON FUNCTION security.require_team_scope() TO nessie_reference_guard_owner;
'''
lock_tables = sorted({lineage_tables[kind] for kind in closed_kinds})
continuation += 'GRANT UPDATE(id) ON ' + ','.join('public.' + table for table in lock_tables) + ' TO nessie_reference_guard_owner;\n'
for table in lock_tables:
    continuation += f'''CREATE POLICY notification_canonical_lock ON public.{table} FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.{table} AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
'''
frozen_projection = ROOT / 'api/prisma/migrations/20260930170061_original_notification_projection_purpose/migration.sql'
assert hashlib.sha256(frozen_projection.read_bytes()).hexdigest() == '1dfa1ec76c32b89474bd1c57bac52d68ff82208e8c25c906b7724d187eab7a18'
projection_source = frozen_projection.read_text()
begin = projection_source.index('CREATE FUNCTION security.mcp_original_execution_projection_for_purpose(')
end = projection_source.index('\nALTER FUNCTION security.mcp_original_execution_projection_for_purpose(', begin)
projection = projection_source[begin:end].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)
projection = projection.replace('original_receipt security.uoa_family_use_receipts;', 'original_receipt jsonb;', 1)
begin = projection.index('  SELECT r.* INTO original_receipt FROM security.uoa_family_use_receipts')
end = projection.index('  s:=original_receipt.request_control', begin)
projection = projection[:begin] + '''  original_receipt:=security.notification_original_producer();
  IF original_receipt IS NULL OR original_receipt->'requestControl'->>'kind' IS DISTINCT FROM 'job_receipt'
   OR original_receipt->'requestControl'->>'authorityRef' IS DISTINCT FROM original_claim_id::text
   OR original_receipt->'requestControl'->>'authorityFence' IS DISTINCT FROM original_claim_fence
   OR original_receipt->'requestControl'->>'principalId' IS DISTINCT FROM original_claim.principal_id
   OR original_receipt->'requestControl'->>'subjectVersion' IS DISTINCT FROM original_claim.subject_version::text
   OR original_receipt->>'organizationId' IS DISTINCT FROM original_claim.organization_id::text
   OR original_receipt->>'teamId' IS DISTINCT FROM original_claim.team_id::text THEN
   RAISE EXCEPTION 'Original notification claim changed' USING ERRCODE='42501'; END IF;
''' + projection[end:]
projection = projection.replace('original_receipt.request_control||', "(original_receipt->'requestControl')||", 1)
continuation += projection + '\n'
queue_predicate = '''security.original_notification_execution_permit() AND EXISTS(SELECT 1 FROM security.job_claim_receipts c
 WHERE c.id=(security.notification_original_producer()->'requestControl'->>'authorityRef')::uuid
  AND c.fence=security.notification_original_producer()->'requestControl'->>'authorityFence'
  AND c.queue_job_id=queue_jobs.id AND c.organization_id=queue_jobs.organization_id AND c.team_id=queue_jobs.team_id
  AND queue_jobs.claim_receipt_id=c.id AND queue_jobs.claim_fence=c.fence)'''
continuation += f'ALTER POLICY notification_original_queue ON public.queue_jobs USING({queue_predicate});\n'
continuation += f'ALTER POLICY notification_original_queue_lock ON public.queue_jobs USING({queue_predicate});\n'
for suffix in ['', '_lock']:
    continuation += f'''ALTER POLICY original_notification_queue_metadata{suffix} ON public.queue_jobs USING(
 security.verified_scope()->>'authorityKind'='job_claim' AND security.verified_scope()->>'principalKind'='user'
 AND organization_id::text=security.verified_scope()->>'organizationId' AND team_id::text=security.verified_scope()->>'teamId'
 AND claim_receipt_id::text=security.verified_scope()->>'authorityRef' AND claim_fence=security.verified_scope()->>'authorityFence'
 AND status='processing' AND locked_until>clock_timestamp() AND topic IN ('attention.dispatch','run.execute','notification.materialize'));
'''
continuation += f'''GRANT SELECT ON security.local_notification_receipts,security.local_notification_commits TO nessie_mcp_execution_projection_owner;
GRANT EXECUTE ON FUNCTION security.notification_request_active(jsonb),security.lock_notification_author_control(jsonb)
 TO nessie_auth_broker_owner;
'''
continuation += registry(continuation, ['auth_begin_before_local_notification', 'auth_endpoint_before_notification_intents',
                                      'auth_registered_endpoint_active', 'require_team_scope'])
continuation += contracts('public', ['queue_jobs'] + lock_tables)

for name, sql in [
    ('20261001090000_original_notification_intents', source),
    ('20261001090001_original_notification_materialization', effects),
    ('20261001090002_original_notification_parent_metadata', parents),
    ('20261001090004_original_local_notification_recipient', local),
    ('20261001090005_original_notification_endpoint_lifecycle', endpoints),
    ('20261001090006_original_local_notification_continuation', continuation),
]:
    assert '@' not in sql, name
    assert len(sql.splitlines()) <= 500, (name, len(sql.splitlines()))
    path = ROOT / 'api/prisma/migrations' / name / 'migration.sql'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(sql)
    print(name, len(sql.splitlines()), hashlib.sha256(sql.encode()).hexdigest())
