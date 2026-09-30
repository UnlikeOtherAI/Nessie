"""Align existing Prisma selectors with the fixed active-Team SQL key catalogue."""
import json
import re
from reference_sql import ROOT, MODELS

path = ROOT/'api/prisma/schema.prisma'
source = path.read_text()
changes = []
for contract in json.loads((ROOT/'packages/db/scripts/natural-key-coverage.json').read_text()):
 if contract['contract'] != 'exact_team_private_natural_key':
  continue
 private = [r for r in contract['replacement'] if r['lane']=='team']
 if not private:
  continue
 model = contract['model']
 fields = {v['column']: f for f,v in MODELS[model]['fields'].items()}
 old = [fields[c] for c in contract['columns']]
 new = [fields[c] for c in private[0]['columns']]
 line = '@@unique(['+', '.join(new)+'], map: "'+private[0]['index']+'")'
 match = re.search(r'^model '+model+r' \{([\s\S]*?)^\}',source,re.M)
 body = match[1]
 existing = []
 for current in body.splitlines():
  composite = re.search(r'@@unique\(\[([^]]*)\]',current)
  if composite and composite[1].replace(' ','').split(',')==old:
   existing.append(current)
  elif len(old)==1 and re.match(r'\s*'+old[0]+r'\s',current) and '@unique' in current:
   existing.append(current)
 if len(existing)>1:
  raise AssertionError((model,old,existing))
 if existing:
  current = existing[0]
  if '@@unique' in current:
   body = body.replace(current,'  '+line)
  else:
   body = body.replace(current,re.sub(r'\s+@unique(?:\([^)]*\))?','',current))
   body = re.sub(r'(\n\s*@@map\()', '\n  '+line+r'\1',body)
  source = source[:match.start(1)]+body+source[match.end(1):]
 elif line not in body:
  # SQL-only partial keys have no unique Prisma selector to replace.
  continue
 changes.append({'model':model,'oldFields':old,'fields':new,
  'oldSelector':old[0] if len(old)==1 else '_'.join(old),'selector':'_'.join(new),
  'index':private[0]['index'],'predicate':private[0]['predicate']})
path.write_text(source)
(ROOT/'packages/db/scripts/private-key-selectors.json').write_text(
 '[\n'+',\n'.join(json.dumps(c,separators=(',',':')) for c in changes)+'\n]\n')
print(f'{len(changes)} canonical Prisma private selectors; SQL-only partial predicates remain fixed SQL.')
