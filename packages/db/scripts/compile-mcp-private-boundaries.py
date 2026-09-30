"""Immutable core34: extend frozen typed lineage and compile fixed placement.

No JSON/content/credential SELECT is granted to a metadata owner. Publication
names, target tables, fields and audiences are constants, not caller inputs.
"""
from reference_sql import ROOT, function_registry, lit

base = (ROOT/'api/prisma/migrations/20260930103200_private_assistant_descendant_lineage/migration.sql').read_text()
start = base.index('CREATE FUNCTION security.private_pa_lineage_visible(')
end = base.index('\nALTER FUNCTION security.private_pa_lineage_visible', start)
closure = base[start:end].replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
for model, predicate in {
 'McpCatalogEntry': "(t.visibility='public' AND t.status='published' OR (s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId'))",
 'McpServerInstance': "(t.scope_type<>'user' OR (s->>'principalKind'='user' AND t.scope_id::text=s->>'principalId'))",
}.items():
 line = next(line for line in closure.splitlines() if line.startswith(' WHEN '+lit(model)+' THEN '))
 assert line.endswith(' AND true)')
 closure = closure.replace(line, line[:-len('true)')]+predicate+')')
sql = ['-- Core34: private MCP audiences, original OAuth state, and closed metadata publication.', closure]
for name in ['mcp-private-owner.sql','mcp-original-oauth-state.sql','mcp-secret-placement.sql','personal-assistant-binding.sql']:
 sql.append((ROOT/'packages/db/scripts/templates'/name).read_text())
# Metadata publication may update two scalar columns through this exact owner guard.
owner = (ROOT/'api/prisma/migrations/20260930101700_configured_authority_envelopes/migration.sql').read_text()
a = owner.index('CREATE OR REPLACE FUNCTION security.guard_content_owner()')
b = owner.index('\nREVOKE ALL ON FUNCTION security.guard_content_owner()', a)
owner = owner[a:b].replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ',1)
marker = "  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;"
assert owner.count(marker)==1
owner = owner.replace(marker,marker+"""
  IF TG_TABLE_NAME='mcp_oauth_secret' AND TG_OP='UPDATE' AND current_user='nessie_auth_broker_owner' THEN
   IF security.current_control()->>'operation' IN ('auth_publish_mcp_api_key_secret',
     'auth_publish_mcp_team_client_secret','auth_publish_hubspot_secret')
    AND (to_jsonb(NEW)-ARRAY['credential_audience','credential_placement_id'])
     IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['credential_audience','credential_placement_id']) THEN
    RETURN NEW;
   END IF;
  END IF;""")
sql.append(owner)
for method, fields, audience, source, predicate, role_required in [
 ('mcp_api_key_secret',['secretRef','instanceId'],'mcp_api_key','mcp_server_instances',
  "t.credential_ref=r.ref AND t.scope_type NOT IN ('user','system') AND EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=t.catalog_entry_id AND c.isolation_state='active' AND c.api_key_configuration_valid AND c.visibility='public' AND c.status='published')",True),
 ('mcp_team_client_secret',['secretRef','clientId'],'mcp_team_client','mcp_oauth_clients',
  "t.client_secret_ref=r.ref AND t.data_kind='TEAM_CLIENT' AND t.registration_metadata_safe",False),
 ('hubspot_secret',['secretRef','connectionId'],'hubspot','hubspot_sync_connections',
  "t.connection_ref=r.ref",True),
]:
 name='auth_publish_'+method
 roles = ("OR COALESCE(control->>'uoaOrganizationRole',original->>'localOrganizationRole','') NOT IN ('owner','admin') "
          if role_required else '')
 sql.append(f"""CREATE FUNCTION security.{name}(input jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $publish$
 DECLARE control jsonb:=security.require_control(input,'{name}','nessie_auth_control');
  original jsonb; r record; target_id uuid:=(input->>'{fields[1]}')::uuid;
 BEGIN
  IF jsonb_typeof(input)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k
   WHERE k NOT IN ({','.join(lit(f) for f in fields)},'_controlAssertion'))
   OR NOT input ?& ARRAY[{','.join(lit(f) for f in fields)}] THEN
   RAISE EXCEPTION 'Closed publication input required' USING ERRCODE='42501'; END IF;
  IF control->>'kind' IS DISTINCT FROM 'interactive_session' THEN
   RAISE EXCEPTION 'Original human placement required' USING ERRCODE='42501'; END IF;
  original:=security.inspect_current_session();
  IF original IS NULL {roles}THEN
   RAISE EXCEPTION 'Fresh placement authority refused' USING ERRCODE='42501'; END IF;
  SELECT ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id
   INTO r FROM public.mcp_oauth_secret WHERE ref=input->>'secretRef' FOR UPDATE;
  IF r.ref IS NULL OR r.isolation_state<>'active' OR r.owner_user_id::text IS DISTINCT FROM original->>'principalId'
   OR r.organization_id::text IS DISTINCT FROM original->>'organizationId' OR r.team_id::text IS DISTINCT FROM original->>'teamId'
   OR (r.credential_audience<>'private' AND (r.credential_audience<>{lit(audience)} OR r.credential_placement_id IS DISTINCT FROM target_id))
   OR NOT EXISTS(SELECT 1 FROM public.{source} t WHERE t.id=target_id AND t.organization_id=r.organization_id
    AND t.team_id=r.team_id AND t.isolation_state='active' AND {predicate}) THEN
   RAISE EXCEPTION 'Exact approved placement refused' USING ERRCODE='42501'; END IF;
  UPDATE public.mcp_oauth_secret SET credential_audience={lit(audience)},credential_placement_id=target_id WHERE ref=r.ref;
  RETURN jsonb_build_object('published',true);
 END $publish$;
 ALTER FUNCTION security.{name}(jsonb) OWNER TO nessie_auth_broker_owner;
 REVOKE ALL ON FUNCTION security.{name}(jsonb) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION security.{name}(jsonb) TO nessie_auth_control;""")
functions = ['capture_mcp_private_owner','mcp_secret_visible','capture_mcp_secret_owner',
 'mcp_api_key_catalog_valid','mcp_credential_reference_allowed','capture_mcp_credential_placement','capture_mcp_oauth_original',
 'mcp_oauth_original_visible','auth_publish_mcp_api_key_secret','auth_publish_mcp_team_client_secret','auth_publish_hubspot_secret']
changed = ['mcp_catalog_entries','mcp_server_instances','mcp_server_credential_overrides','mcp_oauth_states',
 'mcp_oauth_secret','mcp_oauth_clients','hubspot_sync_connections']
sql.append(function_registry(['private_pa_lineage_visible','guard_content_owner'], update=True))
sql.append(function_registry(functions))
sql.append("UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),"
 "privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') "
 "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' "
 "AND p.proname='reject_private_agent_binding' AND r.schema_name=n.nspname AND r.object_name=p.proname "
 "AND r.object_kind='function' AND r.signature=p.proargtypes::text;")
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in changed)+']);')
out = ROOT/'api/prisma/migrations/20260930103400_private_mcp_original_audiences/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled, 'Published migration is immutable; add a new correction.'
else:
 out.write_text(compiled)
print('Compiled original MCP privacy, OAuth state, and three fixed metadata publication commands.')
