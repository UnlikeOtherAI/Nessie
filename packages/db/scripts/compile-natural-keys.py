"""Close every actual public unique index and compile exact private-key changes."""
import hashlib
import json
from reference_sql import ROOT, PLAN, MODELS, OWNERS, q, lit, column
from natural_key_contracts import (
 SCOPED, GLOBAL, POLYMORPHIC_ANCHORS, PRIVATE_PREDICATES, CONTROL_NULLS_NOT_DISTINCT, PRIVATE_ONLY,
)
from parent_current_references import PRIMARY

baseline = json.loads((ROOT/'packages/db/scripts/public-unique-index-baseline.json').read_text())
by_table = {m['table']:n for n,m in MODELS.items()}
present = {x['index_name'] for x in baseline}
assert len(present)==len(baseline)==702
assert SCOPED<=present and GLOBAL.keys()<=present, (SCOPED-present,GLOBAL.keys()-present)
sql, contracts, changed = [], [], set()


def anchor_proofs(model,cols):
 proofs=[]
 for edge in PLAN['owningForeignKeys']:
  if edge['sourceModel']!=model or edge['contract']=='descriptor_union':
   continue
  target=edge['targetModel']
  if not OWNERS[target].get('teamColumn') or PRIMARY[target]!=['id']:
   continue
  for local,remote in zip(edge['localFields'],edge['targetFields']):
   if remote=='id' and column(model,local) in cols:
    proofs.append(edge['id'])
 for ref in PLAN['undeclaredReferences']:
  if ref['sourceModel']==model and ref['column'] in cols and ref['contract']=='scalar_content_fk':
   proofs.append(ref['id'])
 return sorted(set(proofs))


def definition(name,table,cols,predicate,nulls=False):
 return 'CREATE UNIQUE INDEX '+q(name)+' ON public.'+q(table)+'('+','.join(q(c) for c in cols)+')'+\
  (' NULLS NOT DISTINCT' if nulls else '')+' WHERE '+predicate+';'


for old in baseline:
 table,name,cols=old['table_name'],old['index_name'],old['columns'] or[]
 item={'table':table,'index':name,'columns':cols,'predicate':old['predicate']}
 if table=='_prisma_migrations':
  item['contract']='fixed_migration_receipt_identity';contracts.append(item);continue
 model=by_table[table];rule=OWNERS[model];item['model']=model
 primary={column(model,f) for f in PRIMARY[model]}
 if old['primary_key'] or primary<=set(cols):
  item['contract']='stable_global_row_identity'
 elif name.startswith('iso_ref_'):
  item['contract']='immutable_exact_owner_state_reference_key'
 elif name in SCOPED:
  assert rule.get('teamColumn'),name
  item['contract']='exact_team_private_natural_key';item['replacement']=[]
  sql.append('''DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.'''+name+'''\'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public.'''+q(name)+'''\';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','''+lit(table)+''',bound); END IF;
END $key$;''')
  original=old['predicate'] or 'true'
  private=PRIVATE_PREDICATES.get(name,original)
  if private is not None:
   scoped=list(dict.fromkeys([rule['orgColumn'],rule['teamColumn']]+cols))
   # Owner fields lead every private namespace; physical/token keys are not changed.
   scoped=[rule['orgColumn'],rule['teamColumn']]+[c for c in scoped if c not in (rule['orgColumn'],rule['teamColumn'])]
   pred="isolation_state='active' AND ("+private+')'
   if rule.get('teamKinds'):
    pred+=' AND data_kind IN ('+','.join(lit(k) for k in rule['teamKinds'])+')'
   replacement='nessie_team_key_'+hashlib.sha256(name.encode()).hexdigest()[:20]
   sql.append(definition(replacement,table,scoped,pred))
   item['replacement'].append({'index':replacement,'columns':scoped,'predicate':pred,'lane':'team'})
  if rule.get('teamKinds') and name not in PRIVATE_ONLY:
   pred="isolation_state='active' AND ("+original+') AND data_kind IN ('+','.join(lit(k) for k in PLAN['immutableKinds'][model])+')'
   sql.append(definition(name,table,cols,pred,name in CONTROL_NULLS_NOT_DISTINCT))
   item['replacement'].append({'index':name,'columns':cols,'predicate':pred,'lane':'fixed_control'})
  changed.add(table)
 elif rule['class']=='X':
  item['contract']='retained_non_authoritative_history'
 elif not rule.get('teamColumn'):
  item['contract']='bounded_'+rule['class']+'_identity_or_control_key'
 elif rule['teamColumn'] in cols:
  item['contract']='exact_immutable_team_key'
 elif name in GLOBAL:
  item['contract']='fixed_purpose_global_anti_alias_key';item['proof']=GLOBAL[name]
 elif name in POLYMORPHIC_ANCHORS:
  item['contract']='closed_exact_team_resource_identity';item['proof']=POLYMORPHIC_ANCHORS[name]
 elif (proofs:=anchor_proofs(model,set(cols))):
  item['contract']='immutable_exact_team_parent_identity';item['proofs']=proofs
 else:
  raise AssertionError(('Unclassified unique index',table,name,cols))
 contracts.append(item)

sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(changed))+']);')
out=ROOT/'api/prisma/migrations/20260930103000_complete_private_natural_keys/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled='-- Exact-team active namespaces preserve sealed historical bytes without suppressing new work.\n'+'\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled,'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
(ROOT/'packages/db/scripts/natural-key-coverage.json').write_text('[\n'+',\n'.join(json.dumps(x,separators=(',',':')) for x in contracts)+'\n]\n')
print(f'{len(contracts)} unique-index decisions; {len(SCOPED)} corrected private/control keys on {len(changed)} exact tables.')
