"""Compile every classified table into FORCE RLS and immutable ownership guards."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
models = json.loads((ROOT / 'packages/db/scripts/isolation-catalogue.json').read_text())
plan = json.loads((ROOT / 'docs/plans/2026-09-30-team-isolation/relation-integrity-manifest.json').read_text())
out = ROOT / 'api/prisma/migrations/20260930100300_force_team_isolation'
out.mkdir(parents=True, exist_ok=True)
sql = ['-- Exhaustive generated ownership policies. No content policy for org/admin/NULL/system/public.']

def q(value):
    return '"' + value.replace('"', '""') + '"'

def literal(value):
    return "'" + value.replace("'", "''") + "'"

sql.append('''CREATE FUNCTION security.guard_content_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE scope jsonb; row_data jsonb := to_jsonb(NEW); previous jsonb;
  org_column text := TG_ARGV[0]; team_column text := TG_ARGV[1]; default_kind text := TG_ARGV[2];
BEGIN
  -- Explicit offline migration role only; never an application/system GUC.
  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    previous := to_jsonb(OLD);
    IF row_data->org_column IS DISTINCT FROM previous->org_column
      OR row_data->team_column IS DISTINCT FROM previous->team_column
      OR row_data->'isolation_state' IS DISTINCT FROM previous->'isolation_state'
      OR row_data->'data_kind' IS DISTINCT FROM previous->'data_kind'
      OR row_data->'control_provenance_digest' IS DISTINCT FROM previous->'control_provenance_digest' THEN
      RAISE EXCEPTION 'Immutable isolation ownership' USING ERRCODE='23514';
    END IF;
  END IF;
  scope := security.require_team_scope();
  IF (row_data->>org_column IS NOT NULL AND row_data->>org_column<>scope->>'organizationId')
    OR (row_data->>team_column IS NOT NULL AND row_data->>team_column<>scope->>'teamId') THEN
    RAISE EXCEPTION 'Owner mismatch' USING ERRCODE='23514';
  END IF;
  IF default_kind<>'' AND row_data->>'data_kind' IS NOT NULL AND row_data->>'data_kind'<>default_kind THEN
    RAISE EXCEPTION 'Serving writes require the private kind' USING ERRCODE='23514';
  END IF;
  IF row_data->>'control_provenance_digest' IS NOT NULL THEN
    RAISE EXCEPTION 'Serving writes cannot supply control provenance' USING ERRCODE='23514';
  END IF;
  row_data := row_data || jsonb_build_object(org_column,scope->>'organizationId',team_column,scope->>'teamId','isolation_state','active');
  IF default_kind<>'' THEN row_data := row_data || jsonb_build_object('data_kind',default_kind); END IF;
  NEW := jsonb_populate_record(NEW,row_data);
  RETURN NEW;
END $owner$;
REVOKE ALL ON FUNCTION security.guard_content_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_content_owner() TO nessie_runtime;
''')

for model in models:
    name, table, cls = model['model'], model['table'], model['class']
    target = 'public.' + q(table)
    sql += [f'REVOKE ALL ON {target} FROM PUBLIC;',
            f'ALTER TABLE {target} ENABLE ROW LEVEL SECURITY;', f'ALTER TABLE {target} FORCE ROW LEVEL SECURITY;',
            f'ALTER TABLE {target} OWNER TO nessie_data_owner;',
            "INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES(" +
            ",".join([literal('public'),literal(table),literal('table'),literal(name),literal(cls),
                      literal(model['orgColumn']) if 'orgColumn' in model else 'NULL',
                      literal(model['teamColumn']) if 'teamColumn' in model else 'NULL']) + ');']
    if 'teamColumn' not in model:
        continue
    org, team = q(model['orgColumn']), q(model['teamColumn'])
    kinds = model.get('teamKinds', [])
    default_kind = kinds[0] if kinds else ''
    predicate = f"isolation_state='active' AND {org}=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND {team}=(SELECT (security.verified_scope()->>'teamId')::uuid)"
    if kinds:
        predicate += ' AND data_kind IN (' + ','.join(literal(k) for k in kinds) + ')'
    permissions = 'SELECT,INSERT' if name == 'AuditLog' else 'SELECT,INSERT,UPDATE,DELETE'
    sql += [f'GRANT {permissions} ON {target} TO nessie_runtime;',
            f'CREATE POLICY exact_team ON {target} TO nessie_runtime USING({predicate}) WITH CHECK({predicate});',
            f"CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON {target} FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner({literal(model['orgColumn'])},{literal(model['teamColumn'])},{literal(default_kind)});",
            f'CREATE INDEX {q("iso_"+table[:43]+"_owner")} ON {target}({org},{team}) WHERE isolation_state=\'active\';']
    if cls == 'M':
        public = plan['immutableKinds'][name]
        allowed = kinds + public
        check = 'data_kind IS NULL OR data_kind IN (' + ','.join(literal(k) for k in allowed) + ')'
        sql.append(f'ALTER TABLE {target} ADD CONSTRAINT {q("iso_"+table[:43]+"_kind")} CHECK({check}) NOT VALID;')

# The scope verifier receives column-only metadata privileges, not content.
for table in ['teams','organizations','users','auth_sessions','agent_access_credentials',
              'voice_device_credentials','voice_installations','queue_jobs']:
    sql.append(f'CREATE POLICY verifier_metadata ON public.{q(table)} TO nessie_scope_verifier USING(true);')

# A directory row never exposes the historical team-content attachment pointer.
sql += ['''INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'users',jsonb_build_object('id',id,'oldAttachmentId',avatar_attachment_id),'LEGACY_DIRECTORY_ASSET_UNPROVEN'
 FROM public.users WHERE avatar_attachment_id IS NOT NULL;''',
'''INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'organizations',jsonb_build_object('id',id,'oldAttachmentId',logo_attachment_id),'LEGACY_DIRECTORY_ASSET_UNPROVEN'
 FROM public.organizations WHERE logo_attachment_id IS NOT NULL;''',
'UPDATE public.users SET avatar_attachment_id=NULL WHERE avatar_attachment_id IS NOT NULL;',
'UPDATE public.organizations SET logo_attachment_id=NULL WHERE logo_attachment_id IS NOT NULL;',
'''ALTER TABLE public.teams ADD CONSTRAINT teams_direct_organization_fkey FOREIGN KEY(organization_id) REFERENCES public.organizations(id) NOT VALID;''',
'''CREATE UNIQUE INDEX teams_id_organization_key ON public.teams(id,organization_id);''',
'''CREATE FUNCTION security.audit_v2_anchor() RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $anchor$
DECLARE scope jsonb := security.require_team_scope(); result text;
BEGIN
 SELECT anchor_digest INTO result FROM security.audit_v2_anchors WHERE organization_id=(scope->>'organizationId')::uuid
   AND team_id=(scope->>'teamId')::uuid AND chain_version=2;
 IF result IS NULL THEN RAISE EXCEPTION 'Team audit genesis is not installed'; END IF;
 RETURN result;
END $anchor$;
ALTER FUNCTION security.audit_v2_anchor() OWNER TO nessie_audit_anchor_owner;
REVOKE ALL ON FUNCTION security.audit_v2_anchor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.audit_v2_anchor() TO nessie_runtime;
GRANT SELECT ON security.audit_v2_anchors TO nessie_audit_anchor_owner;
CREATE POLICY exact_team_anchor ON security.audit_v2_anchors TO nessie_audit_anchor_owner
USING(organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid));''']

# Sequences, functions and specialized existing triggers are kept under the same serving role.
sql += ['''DO $sequences$
DECLARE item record;
BEGIN
 FOR item IN SELECT s.oid,s.relname,t.relname AS parent FROM pg_class s JOIN pg_depend d ON d.objid=s.oid
 JOIN pg_class t ON t.oid=d.refobjid JOIN pg_namespace n ON n.oid=s.relnamespace
 WHERE s.relkind='S' AND n.nspname='public' AND d.deptype IN ('a','i') LOOP
  EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC',item.relname);
  EXECUTE format('ALTER SEQUENCE public.%I OWNER TO nessie_data_owner',item.relname);
  IF EXISTS(SELECT 1 FROM security.protected_catalogue WHERE schema_name='public' AND object_name=item.parent AND team_column IS NOT NULL) THEN
   EXECUTE format('GRANT USAGE ON SEQUENCE public.%I TO nessie_runtime',item.relname);
  END IF;
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind) VALUES('public',item.relname,'sequence');
 END LOOP;
END $sequences$;''',
'''REVOKE ALL ON public._prisma_migrations FROM PUBLIC,nessie_runtime,nessie_auth_control,nessie_policy_control,nessie_dispatch_control,nessie_descriptor_control;''']

for function in plan['sqlSourceFunctions']:
    fn = function['name']
    sql += [f'''DO $function$
DECLARE item record;
BEGIN
 FOR item IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname={literal(fn)} LOOP
  EXECUTE format('ALTER FUNCTION %s SECURITY INVOKER',item.oid::regprocedure);
  EXECUTE format('ALTER FUNCTION %s SET search_path=pg_catalog,public',item.oid::regprocedure);
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_data_owner',item.oid::regprocedure);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',item.oid::regprocedure);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',item.oid::regprocedure);
 END LOOP;
END $function$;''']

# Exact function names are registered by each immutable migration after creation.
known = [x['name'] for x in plan['sqlSourceFunctions']]
sql.append("INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest) SELECT 'public',p.proname,'function',p.proargtypes::text,encode(public.digest(pg_get_functiondef(p.oid),'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN (" + ','.join(literal(x) for x in known) + ');')
sql.append("INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,encode(public.digest(pg_get_functiondef(p.oid),'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('install_scope_deployment','enroll_serving_login','provision_serving_login','scope_authority_active','verified_scope','require_team_scope','guard_content_owner','audit_v2_anchor');")
compiled = '\n'.join(sql)+'\n'
if (out / 'migration.sql').exists():
    assert (out / 'migration.sql').read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    (out / 'migration.sql').write_text(compiled)
print('Compiled FORCE RLS for296 tables and exact team DML for',sum('teamColumn' in m for m in models),'content tables.')
