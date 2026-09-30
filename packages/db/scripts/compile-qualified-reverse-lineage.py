"""Qualify PL/pgSQL trigger variables independently of every child column name."""
import re
from reference_sql import ROOT, function_registry

source = (ROOT/'api/prisma/migrations/20260930102400_structural_statement_serialization/migration.sql').read_text()
sql, names = [], []
for match in re.finditer(r'CREATE OR REPLACE FUNCTION security\.(recheck_\w+_current_dependents)\(\) RETURNS trigger[\s\S]*?END \$reverse\$;',source):
 text = match[0]
 assert text.count('DECLARE anchor jsonb;')==1
 text = text.replace('DECLARE anchor jsonb;','<<isolation_lineage>>\nDECLARE row_anchor jsonb;')
 text = re.sub(r'\banchor(?=\s*:=)', 'row_anchor', text)
 text = re.sub(r'\banchor(?=\s*->)', 'isolation_lineage.row_anchor', text)
 assert not re.search(r'\banchor(?=\s*->)',text)
 sql.append(text); names.append(match[1])
assert len(names)==122
sql.append(function_registry(names,update=True))
out=ROOT/'api/prisma/migrations/20260930102500_qualified_reverse_metadata/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled='\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text()==compiled,'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
print('122 reverse functions use explicitly block-qualified metadata variables.')
