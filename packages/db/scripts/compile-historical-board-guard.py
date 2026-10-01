"""Qualify only the frozen board guard's native table references."""
import hashlib
import re
import subprocess
from schema_catalogue import ROOT

baseline = ROOT / 'api/prisma/migrations/20260930180000_offline_historical_activation/migration.sql'
original = baseline.read_text()
assert hashlib.sha256(original.encode()).hexdigest() == 'd025b2c18d515fcd4ece8c8a0b66a7c64f3010b119f28a7db4a51bcab5879514'
identity = 'public.protect_archived_board_tasks()'
pattern = r'CREATE OR REPLACE FUNCTION public\.protect_archived_board_tasks\(\) RETURNS TRIGGER AS \$\$([\s\S]*?)\$\$ LANGUAGE plpgsql;'
definitions = re.findall(pattern, original)
assert len(definitions) == 1
body = definitions[0]
assert body.count('FROM projects') == 2 and body.count('FROM boards') == 1
qualified = body.replace('FROM projects', 'FROM public.projects').replace('FROM boards', 'FROM public.boards')
assert qualified.replace('FROM public.projects', 'FROM projects').replace('FROM public.boards WHERE id IN', 'FROM boards WHERE id IN') == body
definition = f'CREATE OR REPLACE FUNCTION {identity} RETURNS TRIGGER AS $${qualified}$$ LANGUAGE plpgsql;'
literal = lambda value: "'" + value.replace("'", "''") + "'"
sql = f'''-- Exactly three native qualifications; no source, predicate, owner or ACL change.
DO $original_guard$
DECLARE target oid:='{identity}'::regprocedure; original_owner oid; original_acl aclitem[]; original_signature text;
 original_attributes jsonb;
BEGIN
 SELECT p.proowner,p.proacl,p.proargtypes::text,to_jsonb(p)-'prosrc'
  INTO original_owner,original_acl,original_signature,original_attributes FROM pg_proc p WHERE p.oid=target;
 IF (SELECT prosrc FROM pg_proc WHERE oid=target) IS DISTINCT FROM {literal(body)}
  OR NOT EXISTS(SELECT 1 FROM security.protected_catalogue c WHERE c.schema_name='public'
   AND c.object_name='protect_archived_board_tasks' AND c.object_kind='function' AND c.signature=original_signature
   AND c.definition_digest=security.function_contract_digest(target)
   AND c.privilege_digest=encode(public.digest(COALESCE(original_acl::text,'')||':'||original_owner::text,'sha256'),'hex')) THEN
  RAISE EXCEPTION 'Exact registered original board guard required' USING ERRCODE='23514'; END IF;
 EXECUTE {literal(definition)};
 IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND (proowner IS DISTINCT FROM original_owner
  OR proacl IS DISTINCT FROM original_acl)) THEN
  RAISE EXCEPTION 'Original board guard owner and ACL changed' USING ERRCODE='23514'; END IF;
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM original_attributes THEN
  RAISE EXCEPTION 'Original board guard attributes changed' USING ERRCODE='23514'; END IF;
 UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(target)
  WHERE c.schema_name='public' AND c.object_name='protect_archived_board_tasks'
   AND c.object_kind='function' AND c.signature=original_signature;
END $original_guard$;
'''
destination = ROOT / 'api/prisma/migrations/20260930180050_original_board_guard_qualification/migration.sql'
destination.parent.mkdir(exist_ok=True)
if destination.exists() and destination.read_text() != sql:
    tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', str(destination.relative_to(ROOT))],
                             cwd=ROOT, capture_output=True).returncode == 0
    assert not tracked, 'Published original board guard qualification is immutable.'
assert len(sql.splitlines()) <= 500
destination.write_text(sql)
print('Compiled exactly three original board table qualifications; frozen1800 unchanged.')
