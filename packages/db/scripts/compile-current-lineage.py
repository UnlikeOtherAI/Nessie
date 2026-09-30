"""Final-row deferred checks, immutable keys and serialized structural edits."""
from collections import defaultdict
from reference_sql import ROOT, MODELS, OWNERS, PLAN, GRANTS, column, lit, q, function_registry
from parent_current_references import PRIMARY, BASE_FIELDS, REVERSE, projection, active
from parent_equations import EQUATIONS, CYCLES
from parent_paths import equality
from parent_purposes import CUSTOM_FIELDS, custom_predicates

families = PLAN['parentConsistencyRules']
fields = {m: set(f) for m, f in BASE_FIELDS.items()}
for model in families:
 fields[model].update(CUSTOM_FIELDS.get(model, set()))
 custom_predicates(model)  # Register the exact fixed purpose-join columns.
 for equation in EQUATIONS.get(model, '').split(';'):
  if not equation:
   continue
  _, dependencies, roots = equality(model, equation)
  fields[model].update(roots)
  for target, value, pairs in dependencies:
   if 'id' in MODELS[target]['fields']:
    REVERSE[target].add((model, '('+value+") IS NOT DISTINCT FROM anchor->>'id'"))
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


def projected(model, alias='x'):
 return projection(model, fields[model], alias)


def valid(model, row):
 expression = 'security.valid_'+MODELS[model]['table']+'_references('+row+')'
 if model in families:
  expression += ' AND security.valid_'+MODELS[model]['table']+'_parents('+row+')'
 return '('+expression+')'


sql = ['''-- Published parent checks are supplemented, never rewritten.
CREATE FUNCTION security.guard_stable_primary_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $identity$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb := to_jsonb(OLD); item text;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 FOREACH item IN ARRAY string_to_array(TG_ARGV[0],',') LOOP
  IF incoming->item IS DISTINCT FROM previous->item THEN
   RAISE EXCEPTION 'Stable scoped identity cannot change' USING ERRCODE='23514';
  END IF;
 END LOOP;
 RETURN NEW;
END $identity$;
ALTER FUNCTION security.guard_stable_primary_key() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.guard_stable_primary_key() FROM PUBLIC;

CREATE FUNCTION security.serialize_parent_metadata() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $serial$
DECLARE row_data jsonb; incoming jsonb; previous jsonb; item text; changed boolean := false;
BEGIN
 IF TG_OP='DELETE' THEN row_data := to_jsonb(OLD); ELSE row_data := to_jsonb(NEW); END IF;
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  incoming := to_jsonb(NEW); previous := to_jsonb(OLD);
  FOREACH item IN ARRAY string_to_array(TG_ARGV[0],',') LOOP
   changed := changed OR incoming->item IS DISTINCT FROM previous->item;
  END LOOP;
  IF NOT changed THEN RETURN NEW; END IF;
 END IF;
 IF TG_TABLE_NAME='teams' THEN row_data := row_data||jsonb_build_object('team_id',row_data->'id'); END IF;
 IF row_data->>'organization_id' IS NOT NULL AND row_data->>'team_id' IS NOT NULL THEN
  -- Every structural writer takes the same exact-team lock before its effect.
  -- No UPDATE grants, long external-I/O transaction or cross-team lock is needed.
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
   (row_data->>'organization_id')||':'||(row_data->>'team_id'),2300));
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $serial$;
ALTER FUNCTION security.serialize_parent_metadata() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.serialize_parent_metadata() FROM PUBLIC;
''']
new_functions = ['guard_stable_primary_key','serialize_parent_metadata']
updated_functions, touched = [], set()
for model, spec in MODELS.items():
 table = spec['table']
 key = ' AND '.join('x.'+q(column(model,f))+' IS NOT DISTINCT FROM NEW.'+q(column(model,f)) for f in PRIMARY[model])
 name = 'enforce_'+table+'_references'
 sql.append(f'''CREATE OR REPLACE FUNCTION security.{name}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $current$
DECLARE current_row jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT {projected(model)} INTO current_row FROM public.{q(table)} x WHERE {key};
 IF current_row IS NULL THEN RETURN NEW; END IF;
 {'IF current_row->>\'isolation_state\'<>\'active\' THEN RETURN NEW; END IF;' if 'isolationState' in spec['fields'] else ''}
 IF NOT security.valid_{table}_references(current_row) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $current$;''')
 updated_functions.append(name)
 if model in families:
  name = 'enforce_'+table+'_parents'
  sql.append(f'''CREATE OR REPLACE FUNCTION security.{name}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $current$
DECLARE current_row jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT {projected(model)} INTO current_row FROM public.{q(table)} x WHERE {key};
 IF current_row IS NULL THEN RETURN NEW; END IF;
 {'IF current_row->>\'isolation_state\'<>\'active\' THEN RETURN NEW; END IF;' if 'isolationState' in spec['fields'] else ''}
 IF NOT security.valid_{table}_parents(current_row) THEN
  RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $current$;''')
  updated_functions.append(name)
 sql.append('CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public.'+q(table)
  +' FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('
  +lit(','.join(column(model,f) for f in PRIMARY[model]))+');')
 for f in fields[model]:
  GRANTS[table].add(column(model,f))
 touched.add(table)

# Any changed parent key/placement, or removed scalar target, rechecks only its
# actual final dependents. Native CASCADE remains possible when the child is gone.
for target, dependents in sorted(REVERSE.items()):
 table = MODELS[target]['table']; name = 'recheck_'+table+'_current_dependents'
 checks = []
 for child, condition in sorted(dependents):
  child_table = MODELS[child]['table']
  selected = condition.replace('r->>', '('+projected(child)+')->>').replace('r->', '('+projected(child)+')->')
  checks.append(f'''IF EXISTS(SELECT 1 FROM public.{q(child_table)} x
   WHERE {active(child)} AND ({selected}) AND NOT {valid(child, projected(child))} LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;''')
 sql.append(f'''CREATE FUNCTION security.{name}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $reverse$
DECLARE anchor jsonb;
BEGIN
 IF TG_OP='DELETE' THEN anchor := to_jsonb(OLD); ELSE anchor := to_jsonb(NEW); END IF;
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 {chr(10).join(checks)}
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $reverse$;
ALTER FUNCTION security.{name}() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.{name}() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_112_current_dependents AFTER UPDATE OR DELETE ON public.{q(table)}
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.{name}();''')
 new_functions.append(name); touched.add(table)

# Recompute private-DM cache admission at read time. Adding another participant
# remains valid product behavior and immediately makes old suggestions unreadable.
sql.append('''CREATE FUNCTION security.suggestion_row_permitted(org uuid,team uuid,subject uuid,agent uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $cache$
DECLARE scope jsonb := security.verified_scope();
BEGIN
 IF scope IS NULL OR org::text IS DISTINCT FROM scope->>'organizationId'
  OR team::text IS DISTINCT FROM scope->>'teamId' OR subject::text IS DISTINCT FROM scope->>'principalId'
  OR scope->>'principalKind'<>'user' THEN RETURN false; END IF;
 RETURN security.valid_agent_conversation_suggestions_parents(jsonb_build_object(
  'organization_id',org,'team_id',team,'agent_id',agent,'user_id',subject));
END $cache$;
ALTER FUNCTION security.suggestion_row_permitted(uuid,uuid,uuid,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.suggestion_row_permitted(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.suggestion_row_permitted(uuid,uuid,uuid,uuid) TO nessie_runtime;
CREATE POLICY private_dm_suggestions ON public.agent_conversation_suggestions AS RESTRICTIVE
 FOR SELECT TO nessie_runtime USING(security.suggestion_row_permitted(organization_id,team_id,user_id,agent_id));
''')
new_functions.append('suggestion_row_permitted'); touched.add('agent_conversation_suggestions')

for table, columns in sorted(GRANTS.items()):
 model = next(m for m, s in MODELS.items() if s['table']==table)
 assert columns <= {f['column'] for f in MODELS[model]['fields'].values()}, table
 if OWNERS[model].get('teamColumn') or model=='Team':
  # Include all target metadata scalars in addition to source key/discriminators.
  columns.update(column(model, f) for f in fields[model])
  sql.append('CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.'+q(table)
   +' FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('+lit(','.join(sorted(columns)))+');')
 sql.append('GRANT SELECT('+','.join(q(c) for c in sorted(columns))+') ON public.'+q(table)+' TO nessie_reference_guard_owner;')
 sql.append('CREATE POLICY current_reference_metadata ON public.'+q(table)+' FOR SELECT TO nessie_reference_guard_owner USING(true);')
 touched.add(table)
sql.append(function_registry(updated_functions, update=True))
sql.append(function_registry(new_functions))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(touched))+']);')
out = ROOT / 'api/prisma/migrations/20260930102300_final_row_reference_lineage/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled, 'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
print(f'{len(MODELS)} final reference guards; {len(families)} parent families; {len(REVERSE)} reverse target graphs; immutable keys and exact-team metadata locks.')
