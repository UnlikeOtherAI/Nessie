"""Align the nine retired membership edges with their installed stable User FKs.

The historical source manifest is preserved. Regeneration checks exact old
predicates, replaces only approved legacy projections, and updates only the nine
private Boolean function contracts. No local membership is authentication.
"""
import re
from reference_sql import ROOT, PLAN, MODELS, column, lit, q, val, target_exists, function_registry

source = (ROOT/'api/prisma/migrations/20260930101600_exhaustive_reference_guard_base/migration.sql').read_text()
edges = [e for e in PLAN['owningForeignKeys'] if e['contract']=='legacy_member_projection']
assert len(edges)==9 and all(e['targetModel']=='OrganizationMember' for e in edges)
sql, names = [], []
for edge in edges:
 model = edge['sourceModel']; table = MODELS[model]['table']
 name = 'valid_'+table+'_references'
 match = re.search(r'CREATE FUNCTION security\.'+name+r'\(r jsonb\)[\s\S]*?\$references\$;',source)
 assert match, edge['id']
 parts = [f't.{q(column(edge["targetModel"],remote))}::text={val(model,local)}'
          for local,remote in zip(edge['localFields'],edge['targetFields'])]
 previous = '('+' OR '.join(val(model,f)+' IS NULL' for f in edge['localFields'])
 previous += ' OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE '+' AND '.join(parts)+'))'
 corrected = target_exists(model,edge['targetModel'],edge['localFields'],edge['targetFields'])
 assert match[0].count(previous)==1, edge['id']
 body = match[0].replace(previous,corrected).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION',1)
 assert 'organization_members' not in body, edge['id']
 sql.append(body); names.append(name)
sql.append(function_registry(names,update=True))
out=ROOT/'api/prisma/migrations/20260930102800_stable_subject_reference_projection/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled='-- Stable subject references are never duplicate UOA membership authority.\n'+'\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled,'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
print('Nine membership projection guards match the already installed stable User.id constraints.')
