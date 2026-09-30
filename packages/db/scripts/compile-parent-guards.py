"""Conjunctive current-row lineage checks and reverse metadata guards."""
import json
import re
from collections import defaultdict
from schema_catalogue import ROOT
from reference_sql import MODELS, OWNERS, PLAN, GRANTS, column, lit, q, val, function_registry
from parent_equations import EQUATIONS, CYCLES
from parent_paths import equality, resolve
from parent_purposes import custom_predicates, CUSTOM_FIELDS

source = (ROOT / 'api/prisma/schema.prisma').read_text()
bodies = dict(re.findall(r'^model (\w+)\s*\{([\s\S]*?)^\}', source, re.M))
primary = {}
for model, spec in MODELS.items():
 fields = [f for f, v in spec['fields'].items() if re.search(r'@id\b', v['attrs'])]
 compound = re.search(r'@@id\(\[([^\]]+)\]', bodies[model])
 if compound:
  fields = [x.strip() for x in compound[1].split(',')]
 assert fields, model+' has no primary key'
 primary[model] = fields

families = PLAN['parentConsistencyRules']
predicates, fields, reverse = {}, {}, defaultdict(list)
coverage, functions, tables = [], [], set()
for model in families:
 table = MODELS[model]['table']
 conditions = custom_predicates(model)
 used = set(primary[model]) | CUSTOM_FIELDS.get(model, set())
 equations = [e for e in EQUATIONS.get(model, '').split(';') if e]
 for equation in equations:
  predicate, dependencies, roots = equality(model, equation)
  conditions.append(predicate)
  used.update(roots)
  for target, value, _ in dependencies:
   # The selected value is the actual referenced stable key, including every
   # composite parent predicate. Revalidation reads the final row, not NEW.
   reverse[target].append((model, value))
 if model in CYCLES:
  parent = CYCLES[model]
  c = column(model, parent)
  used.add(parent)
  GRANTS[table].update(['id', c, 'isolation_state'])
  conditions.append(f"""r->>{lit(c)} IS NULL OR NOT EXISTS(
   WITH RECURSIVE lineage(id,parent,path,cycle) AS (
    SELECT p.id,p.{q(c)},ARRAY[p.id],p.id::text=r->>'id' FROM public.{q(table)} p
     WHERE p.id::text=r->>{lit(c)} AND p.isolation_state='active'
    UNION ALL SELECT p.id,p.{q(c)},l.path||p.id,p.id=ANY(l.path) OR p.id::text=r->>'id'
     FROM lineage l JOIN public.{q(table)} p ON p.id=l.parent AND p.isolation_state='active'
     WHERE NOT l.cycle AND cardinality(l.path)<=10000
   ) SELECT 1 FROM lineage WHERE cycle OR cardinality(path)>10000)""")
  reverse[model].append((model, "r->>"+lit(c)))
 # Exact immutable descriptor compatibility is additional to existence/RLS.
 descriptors = []
 for edge in PLAN['owningForeignKeys']:
  if edge['sourceModel'] != model or edge['classification'] != 'approved_immutable_descriptor_kind':
   continue
  target = edge['targetModel']
  local, remote = edge['localFields'], edge['targetFields']
  used.update(local)
  target_table = MODELS[target]['table']
  target_rule = OWNERS[target]
  descriptors.append(edge['id'])
  if target_rule['class'] != 'M':
   continue  # G descriptors have no fabricated org/team/kind columns.
  for f in remote:
   GRANTS[target_table].add(column(target, f))
  GRANTS[target_table].update([target_rule['orgColumn'], target_rule['teamColumn'],
                              'data_kind','control_provenance_digest','isolation_state'])
  key = ' AND '.join('t.'+q(column(target, b))+'::text='+val(model, a) for a, b in zip(local, remote))
  org, team = target_rule['orgColumn'], target_rule['teamColumn']
  own_org, own_team = OWNERS[model].get('orgColumn'), OWNERS[model].get('teamColumn')
  private = 'false'
  if own_team:
   private = ('t.'+q(org)+'::text=r->>'+lit(own_org)+' AND t.'+q(team)+'::text=r->>'+lit(own_team)
              +' AND t.data_kind IN ('+','.join(lit(k) for k in target_rule.get('teamKinds', []))+')')
  allowed = edge.get('allowedTargetKinds', PLAN['immutableKinds'][target])
  public_org = ('t.'+q(org)+'::text=r->>'+lit(own_org)) if own_org else 'false'
  if set(allowed) <= {'PLATFORM_DESCRIPTOR', 'PUBLIC_DESCRIPTOR_HEALTH'}:
   public_org = '('+public_org+' OR t.'+q(org)+' IS NULL)'
  public = ('t.'+q(team)+' IS NULL AND '+public_org+' AND t.data_kind IN ('
            +','.join(lit(k) for k in allowed)+") AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'")
  source_kinds = edge.get('allowedSourceKinds')
  if source_kinds and OWNERS[model]['class']=='M':
   used.add('dataKind')
   private = "r->>'data_kind' IN ("+','.join(lit(k) for k in OWNERS[model].get('teamKinds',[]))+') AND '+private
   public = "r->>'data_kind' IN ("+','.join(lit(k) for k in source_kinds)+') AND '+public
  conditions.append('('+' OR '.join(val(model,f)+' IS NULL' for f in local)+' OR EXISTS(SELECT 1 FROM public.'
                    +q(target_table)+" t WHERE t.isolation_state='active' AND "+key+' AND (('+private+') OR ('+public+'))))')
 for f in ('isolationState','organizationId','teamId','sourceOrganizationId'):
  if f in MODELS[model]['fields']:
   used.add(f)
 predicates[model] = conditions
 fields[model] = used
 coverage.append({'model':model,'table':table,'baseReferenceGuard':'security.valid_'+table+'_references',
  'currentRowGuard':'security.valid_'+table+'_parents','equations':equations,'purposeJoin':model in CUSTOM_FIELDS,
  'descriptorEdges':descriptors,'cycleField':CYCLES.get(model),'planContract':families[model]})


def projection(model, alias='x'):
 return 'jsonb_build_object('+','.join(lit(column(model,f))+','+alias+'.'+q(column(model,f)) for f in sorted(fields[model]))+')'


sql = ['-- Explicit current-row equations supplement the exhaustive owning-reference guards.']
for model in families:
 table = MODELS[model]['table']
 valid, enforce = 'valid_'+table+'_parents', 'enforce_'+table+'_parents'
 body = ' AND\n '.join('('+c+')' for c in predicates[model]) or 'true'
 sql.append(f"""CREATE FUNCTION security.{valid}(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE({body},false) $parents$;
 ALTER FUNCTION security.{valid}(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.{valid}(jsonb) FROM PUBLIC;""")
 key = ' AND '.join('x.'+q(column(model,f))+' IS NOT DISTINCT FROM NEW.'+q(column(model,f)) for f in primary[model])
 sql.append(f"""CREATE FUNCTION security.{enforce}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT {projection(model)} INTO current_row FROM public.{q(table)} x WHERE {key};
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.{valid}(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.{enforce}() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.{enforce}() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public.{q(table)}
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.{enforce}();""")
 functions.extend([valid,enforce]); tables.add(table)
 for f in fields[model]:
  GRANTS[table].add(column(model,f))

# Parent field edits revalidate final active dependents. Stable IDs cannot be
# changed to evade this check. Sealed historical rows are preserved separately.
for target, dependents in sorted(reverse.items()):
 if target not in MODELS or 'id' not in MODELS[target]['fields']:
  continue
 table = MODELS[target]['table']; name = 'recheck_'+table+'_parent_dependents'
 checks = []
 for child, value in sorted(set(dependents)):
  child_table = MODELS[child]['table']
  selected = value.replace('r->>', projection(child)+'->>')
  # Nested metadata subqueries use the complete source projection too.
  selected = re.sub(r'\br\b', '('+projection(child)+')', selected)
  checks.append(f"""IF EXISTS(SELECT 1 FROM public.{q(child_table)} x
   WHERE x.isolation_state='active' AND ({selected})=NEW.id::text
    AND NOT security.valid_{child_table}_parents({projection(child)}) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;""")
 sql.append(f"""CREATE FUNCTION security.{name}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  {chr(10).join(checks)}
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.{name}() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.{name}() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public.{q(table)}
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.{name}();""")
 functions.append(name); tables.add(table)

# Structural metadata only. No body, secret, payload, signing key or private
# function execution is exposed to a serving class.
for table, columns in sorted(GRANTS.items()):
 sql.append('GRANT SELECT('+','.join(q(c) for c in sorted(columns))+') ON public.'+q(table)+' TO nessie_reference_guard_owner;')
 sql.append('CREATE POLICY parent_metadata_read ON public.'+q(table)+' FOR SELECT TO nessie_reference_guard_owner USING(true);')
 tables.add(table)
sql.append(function_registry(functions))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(tables))+']);')
out = ROOT / 'api/prisma/migrations/20260930102200_conjunctive_parent_lineage/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled, 'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
(ROOT/'packages/db/scripts/parent-guard-coverage.json').write_text(json.dumps(coverage,indent=2)+'\n')
print(f'{len(coverage)} parent families / {sum(len(c["equations"]) for c in coverage)} equations / {len(reverse)} reverse table graphs compiled.')
