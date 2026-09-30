"""Compile exact configured-source envelopes and mandatory fixed broker effects."""
import json
from schema_catalogue import ROOT, read_models
from reference_sql import q, lit, function_registry

models = read_models()
contract = json.loads((ROOT / 'packages/db/scripts/configured-source-authority.json').read_text())
old_generations = json.loads((ROOT / 'packages/db/scripts/source-generation-contracts.json').read_text())
anchors = contract['anchors']
snapshots = contract['snapshots']
tables = []
anchor_tables = [models[n]['table'] for n in anchors]
sql = ['-- Original source capture is separate from configuration generation and scheduling progress.']
for model, columns in anchors.items():
    table = models[model]['table']
    assert set(columns) <= {f['column'] for f in models[model]['fields'].values()}, model
    if model not in old_generations:
        sql.append(f'ALTER TABLE public.{q(table)} ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;')
        sql.append(f'CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public.{q(table)} '
                   'FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('
                   + ','.join(lit(c) for c in columns) + ');')
for model in list(anchors) + snapshots:
    table = models[model]['table']
    tables.append(table)
    sql.append(f'ALTER TABLE public.{q(table)} ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);')
    sql.append(f'ALTER TABLE public.{q(table)} ADD CONSTRAINT {q("iso_"+table[:35]+"_source_envelope")} '
               'CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) '
               "AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;")

sql.append('''CREATE FUNCTION security.guard_source_envelope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $source$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.source_authority_ref IS NULL THEN RETURN NEW; END IF;
  IF TG_ARGV[0]='anchor' THEN
   RAISE EXCEPTION 'Configured source requires fixed capture after creation' USING ERRCODE='23514';
  END IF;
  IF to_regprocedure('security.source_snapshot_permitted(text,jsonb)') IS NULL THEN
   RAISE EXCEPTION 'Source snapshot proof is missing' USING ERRCODE='42501';
  END IF;
  IF NOT security.source_snapshot_permitted(TG_TABLE_NAME,incoming) THEN
   RAISE EXCEPTION 'Source snapshot refused' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
 END IF;
 previous := to_jsonb(OLD);
 IF incoming->'source_authority_ref' IS NOT DISTINCT FROM previous->'source_authority_ref'
  AND incoming->'source_authority_fence' IS NOT DISTINCT FROM previous->'source_authority_fence' THEN RETURN NEW; END IF;
 IF TG_ARGV[0]<>'anchor' OR NOT pg_has_role(session_user,'nessie_auth_control','MEMBER')
  OR incoming-ARRAY['source_authority_ref','source_authority_fence']
    IS DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
  RAISE EXCEPTION 'Source snapshot is immutable' USING ERRCODE='23514';
 END IF;
 IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
 END IF;
 IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,incoming) THEN
  RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $source$;
ALTER FUNCTION security.guard_source_envelope() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.guard_source_envelope() FROM PUBLIC;
''')
for model in list(anchors) + snapshots:
    table = models[model]['table']
    kind = 'anchor' if model in anchors else 'snapshot'
    sql.append(f'CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public.{q(table)} '
               f'FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope({lit(kind)});')

owner_sql = (ROOT / 'api/prisma/migrations/20260930101500_fixed_dispatch_queue_transition/migration.sql').read_text()
owner_sql = owner_sql[owner_sql.index('CREATE OR REPLACE FUNCTION'):owner_sql.index('REVOKE ALL ON FUNCTION')]
needle = '  scope := security.require_team_scope();'
policy = {
 'inference_providers': 'ORG_PROVIDER_POLICY', 'inference_credential_bindings': 'ORG_BROKER_CREDENTIAL',
 'inference_models': 'ORG_MODEL_POLICY', 'inference_routing_profiles': 'ORG_ROUTING_POLICY',
 'inference_routing_profile_revisions': 'ORG_POLICY_REVISION', 'policy_rules': 'ORG_ACCESS_POLICY',
 'policy_bindings': 'ORG_ACCESS_BINDING', 'budgets': 'ORG_CAP_POLICY',
 'model_pricing_profiles': 'APPROVED_RATE_POLICY', 'email_domains': 'ORG_DOMAIN_AUTHORITY',
 'scoped_settings': 'ORG_ACCESS_SETTING', 'local_inference_policy_versions': 'ORG_POLICY_VERSION',
}
descriptor = {'tool_registry_entries': 'PLATFORM_DESCRIPTOR', 'mcp_catalog_entries': 'PLATFORM_DESCRIPTOR',
              'mcp_server_health': 'PUBLIC_DESCRIPTOR_HEALTH', 'mcp_oauth_clients': 'ISSUER_REGISTRATION'}
hooks = ''
for class_name, kinds in [('policy', policy), ('descriptor', descriptor)]:
    conditions = ' OR '.join('(TG_TABLE_NAME='+lit(t)+' AND row_data->>\'data_kind\'='+lit(k)+')' for t, k in kinds.items())
    hook = class_name+'_control_write_permitted'
    hooks += f'''  IF current_user={lit('nessie_'+class_name+'_broker_owner')} AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ({conditions}) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{{64}}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure({lit('security.'+hook+'(text,text,jsonb,jsonb)')}) IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.{hook}(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{{}}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{{"isolation_state":"active"}}'::jsonb); END IF;
    RETURN NEW;
  END IF;
'''
hooks += '''  IF current_user='nessie_auth_broker_owner' AND TG_TABLE_SCHEMA='public' AND TG_OP='UPDATE'
    AND TG_TABLE_NAME IN ('''+','.join(lit(t) for t in anchor_tables)+''')
    AND row_data-ARRAY['source_authority_ref','source_authority_fence']
      IS NOT DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
    IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,row_data) THEN
      RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
'''
assert needle in owner_sql
sql.append(owner_sql.replace(needle, hooks+needle, 1))
sql.append('''REVOKE ALL ON FUNCTION security.guard_content_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_content_owner() TO nessie_runtime,nessie_dispatch_broker_owner,
 nessie_auth_broker_owner,nessie_policy_broker_owner,nessie_descriptor_broker_owner;''')
# The version-only mixed model had no private team branch/trigger in the base.
sql.append('''CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.local_inference_policy_versions
 FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','','');''')
tables.append('local_inference_policy_versions')
sql.append(function_registry(['guard_source_envelope']))
sql.append(function_registry(['guard_content_owner'], update=True))
catalogue_sql = (ROOT / 'api/prisma/migrations/20260930101300_structural_catalogue_attestation/migration.sql').read_text()
start = catalogue_sql.index('CREATE OR REPLACE FUNCTION security.check_closed_catalogue(')
end = catalogue_sql.index('ALTER FUNCTION security.check_closed_catalogue(', start)
catalogue_sql = catalogue_sql[start:end].replace("'nessie_audit_anchor_owner')", "'nessie_audit_anchor_owner','nessie_reference_guard_owner')")
assert 'nessie_reference_guard_owner' in catalogue_sql
sql.append(catalogue_sql)
sql.append('ALTER FUNCTION security.check_closed_catalogue(text) OWNER TO nessie_catalogue_guard;')
sql.append(function_registry(['check_closed_catalogue'], update=True))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(set(tables)))+']);')
out = ROOT / 'api/prisma/migrations/20260930101700_configured_authority_envelopes/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
    assert out.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    out.write_text(compiled)
print(f'Compiled {len(anchors)} configured anchors, {len(snapshots)} immutable child snapshots and16 fixed mixed control branches.')
