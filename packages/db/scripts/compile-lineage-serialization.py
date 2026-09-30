"""Token-bound reverse statements and pre-row-lock structural serialization."""
import json
import re
from reference_sql import ROOT, MODELS, OWNERS, PLAN, GRANTS, column, lit, q, function_registry
from parent_current_references import PRIMARY, BASE_FIELDS, REVERSE, projection, active
from parent_equations import EQUATIONS, CYCLES
from parent_paths import equality
from parent_purposes import CUSTOM_FIELDS, custom_predicates

families = PLAN['parentConsistencyRules']
fields = {m: set(f) for m, f in BASE_FIELDS.items()}
for model in families:
 fields[model].update(CUSTOM_FIELDS.get(model,set()))
 custom_predicates(model)
 for equation in EQUATIONS.get(model,'').split(';'):
  if not equation:
   continue
  _, dependencies, roots = equality(model,equation)
  fields[model].update(roots)
  for target,value,_ in dependencies:
   if 'id' in MODELS[target]['fields']:
    REVERSE[target].add((model,'('+value+") IS NOT DISTINCT FROM anchor->>'id'"))
 if model in CYCLES:
  fields[model].add(CYCLES[model])
 for edge in PLAN['owningForeignKeys']:
  if edge['sourceModel']==model and edge['classification']=='approved_immutable_descriptor_kind':
   fields[model].update(edge['localFields'])
   if edge.get('allowedSourceKinds') and OWNERS[model]['class']=='M':
    fields[model].add('dataKind')
 for name in ('organizationId','teamId','sourceOrganizationId'):
  if name in MODELS[model]['fields']:
   fields[model].add(name)


def projected(model):
 return projection(model,fields[model])


def valid(model,row):
 terms = ['security.valid_'+MODELS[model]['table']+'_references('+row+')']
 if model in families:
  terms.append('security.valid_'+MODELS[model]['table']+'_parents('+row+')')
 return '('+' AND '.join(terms)+')'


sql, updated, proof = [], [], []
for target,dependents in sorted(REVERSE.items()):
 table = MODELS[target]['table']; name = 'recheck_'+table+'_current_dependents'
 checks = []
 for child,condition in sorted(dependents):
  # Replace the exact SQL row-variable token. The anchor token remains intact.
  selected = re.sub(r'\br(?=\s*->)',lambda _: '('+projected(child)+')',condition)
  assert 'ancho(' not in selected
  query = 'SELECT 1 FROM public.'+q(MODELS[child]['table'])+' x WHERE '+active(child)
  query += ' AND ('+selected+') AND NOT '+valid(child,projected(child))+' LIMIT 1'
  proof.append({'target':target,'child':child,'query':query.replace('anchor->','($1::jsonb)->')})
  checks.append("IF EXISTS("+query+") THEN RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514'; END IF;")
 sql.append(f'''CREATE OR REPLACE FUNCTION security.{name}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $reverse$
DECLARE anchor jsonb;
BEGIN
 IF TG_OP='DELETE' THEN anchor := to_jsonb(OLD); ELSE anchor := to_jsonb(NEW); END IF;
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 {chr(10).join(checks)}
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $reverse$;''')
 updated.append(name)

sql.append('''CREATE FUNCTION security.serialize_scoped_structure_statement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $statement$
DECLARE scope jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NULL; END IF;
 scope := security.verified_scope();
 IF scope IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
   (scope->>'organizationId')||':'||(scope->>'teamId'),2300));
 END IF;
 RETURN NULL;
END $statement$;
ALTER FUNCTION security.serialize_scoped_structure_statement() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.serialize_scoped_structure_statement() FROM PUBLIC;
''')
touched = set()
for model,spec in MODELS.items():
 table = spec['table']
 if not OWNERS[model].get('teamColumn') and model!='Team':
  continue
 columns = GRANTS[table] | {column(model,f) for f in fields[model]}
 sql.append('CREATE TRIGGER isolation_080_structural_insert_delete BEFORE INSERT OR DELETE ON public.'+q(table)
  +' FOR EACH STATEMENT EXECUTE FUNCTION security.serialize_scoped_structure_statement();')
 sql.append('CREATE TRIGGER isolation_081_structural_update BEFORE UPDATE OF '+','.join(q(c) for c in sorted(columns))
  +' ON public.'+q(table)+' FOR EACH STATEMENT EXECUTE FUNCTION security.serialize_scoped_structure_statement();')
 touched.add(table)

# Closed Boolean routing from the already verified current QueueJob claim.
# No serving LOGIN receives a payload column or arbitrary projection function.
sql.append('''GRANT SELECT(id,organization_id,team_id,isolation_state,topic,payload,status,claim_receipt_id,claim_fence)
 ON public.queue_jobs TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state) ON public.calls,public.execution_environment_instances
 TO nessie_reference_guard_owner;
GRANT SELECT(call_id,user_id,organization_id,team_id,isolation_state) ON public.call_invites TO nessie_reference_guard_owner;
CREATE FUNCTION security.queue_payload_target_permitted(job_id uuid,expected_topic text,expected_refs jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $target$
DECLARE scope jsonb := security.verified_scope(); required text[]; matched boolean;
BEGIN
 IF scope IS NULL OR scope->>'authorityKind'<>'job_claim' OR scope->>'queueJobId' IS DISTINCT FROM job_id::text
  OR jsonb_typeof(expected_refs) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF expected_topic='call.ring-cancel' THEN required := ARRAY['callId','userId'];
 ELSIF expected_topic='workflow.environment.finish' THEN required := ARRAY['instanceId'];
 ELSE RETURN false; END IF;
 IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(expected_refs) k) IS DISTINCT FROM required
  OR EXISTS(SELECT 1 FROM jsonb_each(expected_refs) p WHERE jsonb_typeof(p.value)<>'string'
   OR p.value#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN RETURN false; END IF;
 SELECT EXISTS(SELECT 1 FROM public.queue_jobs job WHERE job.id=job_id AND job.topic=expected_topic
  AND job.organization_id::text=scope->>'organizationId' AND job.team_id::text=scope->>'teamId'
  AND job.isolation_state='active' AND job.status='processing' AND job.payload=expected_refs
  AND job.claim_receipt_id::text=scope->>'authorityRef' AND job.claim_fence=scope->>'authorityFence') INTO matched;
 IF NOT matched THEN RETURN false; END IF;
 IF expected_topic='call.ring-cancel' THEN
  RETURN EXISTS(SELECT 1 FROM public.calls c JOIN public.call_invites i ON i.call_id=c.id
   WHERE c.id=(expected_refs->>'callId')::uuid AND i.user_id=(expected_refs->>'userId')::uuid
   AND c.organization_id::text=scope->>'organizationId' AND c.team_id::text=scope->>'teamId'
   AND c.isolation_state='active' AND i.organization_id=c.organization_id AND i.team_id=c.team_id AND i.isolation_state='active');
 END IF;
 RETURN EXISTS(SELECT 1 FROM public.execution_environment_instances i WHERE i.id=(expected_refs->>'instanceId')::uuid
  AND i.organization_id::text=scope->>'organizationId' AND i.team_id::text=scope->>'teamId' AND i.isolation_state='active');
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $target$;
ALTER FUNCTION security.queue_payload_target_permitted(uuid,text,jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.queue_payload_target_permitted(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.queue_payload_target_permitted(uuid,text,jsonb) TO nessie_dispatch_broker_owner;
''')
touched.update(['queue_jobs','calls','call_invites','execution_environment_instances'])
sql.append(function_registry(updated,update=True))
sql.append(function_registry(['serialize_scoped_structure_statement','queue_payload_target_permitted']))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(touched))+']);')
out = ROOT/'api/prisma/migrations/20260930102400_structural_statement_serialization/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled,'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
(ROOT/'packages/db/scripts/reverse-lineage-queries.json').write_text(json.dumps(proof,separators=(',',':'))+'\n')
print(f'{len(updated)} reverse functions / {len(proof)} literal statements / 2 closed job target branches.')
