"""Metadata projections and reverse keys from the immutable reference compiler."""
import re
from collections import defaultdict
from reference_sql import MODELS, PLAN, GRANTS, ROOT, column, lit, q

SCHEMA = (ROOT / 'api/prisma/schema.prisma').read_text()
BODIES = dict(re.findall(r'^model (\w+)\s*\{([\s\S]*?)^\}', SCHEMA, re.M))
PRIMARY = {}
for model, spec in MODELS.items():
 fields = [f for f, v in spec['fields'].items() if re.search(r'@id\b', v['attrs'])]
 compound = re.search(r'@@id\(\[([^\]]+)\]', BODIES[model])
 PRIMARY[model] = [x.strip() for x in compound[1].split(',')] if compound else fields
 assert PRIMARY[model], model

validators = {}
for file in ('20260930101600_exhaustive_reference_guard_base', '20260930101900_source_authority_lifecycle'):
 sql = (ROOT / 'api/prisma/migrations' / file / 'migration.sql').read_text()
 for match in re.finditer(r'CREATE (?:OR REPLACE )?FUNCTION security.valid_(\w+)_references\(r jsonb\)', sql):
  validators[match[1]] = sql[match.end():sql.index('ALTER FUNCTION', match.end())]

BY_TABLE = {m['table']: n for n, m in MODELS.items()}
BASE_FIELDS, REVERSE = {}, defaultdict(set)
for model, spec in MODELS.items():
 body = validators[spec['table']]
 columns = set(re.findall(r"\br\s*->>?\s*'([^']+)'", body))
 columns.update(column(model, f) for f in PRIMARY[model])
 if 'isolationState' in spec['fields']:
  columns.add('isolation_state')
 by_column = {f['column']: name for name, f in spec['fields'].items()}
 assert columns <= by_column.keys(), (model, columns-by_column.keys())
 BASE_FIELDS[model] = {by_column[c] for c in columns}
 # Each immutable generated lookup has a literal table and column key. This
 # is compiler syntax, not a UUID/key-name heuristic against product content.
 fragments = re.split(r'FROM public\."?([a-z_]+)"? t WHERE ', body)
 for i in range(1, len(fragments), 2):
  target = BY_TABLE[fragments[i]]
  keys = defaultdict(list)
  for remote, local in re.findall(r't\."?([a-z_]+)"?::text=r->>\'([^\']+)\'', fragments[i+1]):
   keys[remote].append(local)
  primary = [column(target, f) for f in PRIMARY[target]]
  if not set(primary) <= keys.keys():
   continue  # Array and join-only references are separately compiled below.
  expression = ' AND '.join("r->>"+lit(keys[c][0])+" IS NOT DISTINCT FROM anchor->>"+lit(c) for c in primary)
  REVERSE[target].add((model, expression))
  GRANTS[MODELS[target]['table']].update(primary)

for ref in PLAN['undeclaredReferences']:
 if not ref.get('array') or ref['contract'] not in (
   'scalar_content_fk','scalar_subject','real_team_binding','organization_binding','descriptor_union','array_content_refs'):
  continue
 target = ref['target'].removesuffix('[]')
 assert target in MODELS and PRIMARY[target] == ['id'], ref['id']
 expression = '(r->'+lit(column(ref['sourceModel'], ref['field']))+") ? (anchor->>'id')"
 REVERSE[target].add((ref['sourceModel'], expression))


def projection(model, fields, alias='x'):
 return 'jsonb_build_object('+','.join(lit(column(model,f))+','+alias+'.'+q(column(model,f)) for f in sorted(fields))+')'


def active(model, alias='x'):
 return alias+".isolation_state='active'" if 'isolationState' in MODELS[model]['fields'] else 'true'
