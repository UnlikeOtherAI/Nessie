"""Resolve a closed field path to metadata SQL and its exact reverse dependencies."""
import re
from collections import defaultdict
from reference_sql import MODELS, OWNERS, PLAN, GRANTS, column, lit, q, val, owner

GRAPH = defaultdict(dict)
for source, model in MODELS.items():
 for relation in model['fields'].values():
  target = relation['type']
  if target not in MODELS:
   continue
  local = re.search(r'fields:\s*\[([^\]]+)\]', relation['attrs'])
  remote = re.search(r'references:\s*\[([^\]]+)\]', relation['attrs'])
  if not local or not remote:
   continue
  pairs = list(zip([x.strip() for x in local[1].split(',')], [x.strip() for x in remote[1].split(',')]))
  if target in ('OrgMember', 'OrganizationMember', 'TeamMember'):
   for a, b in pairs:
    if b == 'userId':
     GRAPH[source][a] = ('User', [(a, 'id')])
   continue
  for a, b in pairs:
   if b == 'id' or (not any(dst == 'id' for _, dst in pairs) and b not in ('organizationId', 'projectId')):
    GRAPH[source][a] = (target, pairs)
for ref in PLAN['undeclaredReferences']:
 source, field, target = ref['sourceModel'], ref['field'], ref.get('target')
 if isinstance(target, str) and target in MODELS and not ref.get('array'):
  GRAPH[source].setdefault(field, (target, [(field, 'id')]))


def grant(model, field):
 GRANTS[MODELS[model]['table']].add(column(model, field))


def presence(model, row):
 rule = OWNERS[model]
 conditions = []
 if rule.get('teamColumn'):
  for c in (rule['orgColumn'], rule['teamColumn'], 'isolation_state'):
   GRANTS[MODELS[model]['table']].add(c)
  conditions.append("p.isolation_state='active'")
 return conditions


def resolve(source, path, row='r'):
 """Return scalar, root guard, dependency triples, and consumed source fields."""
 if path == '@null':
  return 'NULL::text', [], [], set()
 parts = path.split('.')
 assert parts[0] in MODELS[source]['fields'], f'{source}.{path}: missing root field'
 model, current = source, row
 dependencies, used = [], {parts[0]}
 anchors = [val(source, parts[0], row)+' IS NOT NULL']
 for i, part in enumerate(parts):
  assert part in MODELS[model]['fields'], f'{source}.{path}: missing {model}.{part}'
  value = val(model, part, current)
  if i == len(parts)-1:
   return value, anchors, dependencies, used
  assert part in GRAPH[model], f'{source}.{path}: unregistered parent {model}.{part}'
  target, pairs = GRAPH[model][part]
  # Each subquery emits only the specific next metadata scalar. Every composite
  # relation predicate remains conjunctive; no single-ID compatibility lookup.
  conditions = []
  for local, remote in pairs:
   grant(target, remote)
   conditions.append('p.'+q(column(target, remote))+'::text='+val(model, local, current))
   if model == source:
    used.add(local)
  conditions.extend(presence(target, current))
  next_field = parts[i+1]
  grant(target, next_field)
  value_query = '(SELECT p.'+q(column(target, next_field))+'::text FROM public.'+q(MODELS[target]['table'])+' p WHERE '+' AND '.join(conditions)+')'
  dependencies.append((target, value, pairs))
  # The next path reuses the exact subquery as a scalar row projection. JSON
  # construction includes only the required leaf/relationship columns.
  required = {next_field}
  if i+1 < len(parts)-1:
   assert next_field in GRAPH[target], f'{source}.{path}: unregistered parent {target}.{next_field}'
   required.update(a for a, _ in GRAPH[target][next_field][1])
  for f in required:
   grant(target, f)
  projected = 'jsonb_build_object('+','.join(lit(column(target, f))+',p.'+q(column(target, f)) for f in sorted(required))+')'
  current = '(SELECT '+projected+' FROM public.'+q(MODELS[target]['table'])+' p WHERE '+' AND '.join(conditions)+')'
  model = target
 raise AssertionError(path)


def equality(source, equation):
 left, right = equation.split('=')
 a, ag, ad, au = resolve(source, left)
 b, bg, bd, bu = resolve(source, right)
 guards = list(dict.fromkeys(ag+bg))
 expression = '(NOT ('+' AND '.join(guards)+') OR ('+a+' IS NOT DISTINCT FROM '+b+'))'
 return expression, ad+bd, au|bu
