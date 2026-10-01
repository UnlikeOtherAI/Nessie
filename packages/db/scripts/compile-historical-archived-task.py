"""Preserve archived content while admitting its exact original offline sidecar stamp."""
import hashlib
import re
import subprocess
from schema_catalogue import ROOT

baseline = ROOT / 'api/prisma/migrations/20260930180000_offline_historical_activation/migration.sql'
original = baseline.read_text()
assert hashlib.sha256(original.encode()).hexdigest() == 'd025b2c18d515fcd4ece8c8a0b66a7c64f3010b119f28a7db4a51bcab5879514'
qualification = ROOT / 'api/prisma/migrations/20260930180050_original_board_guard_qualification/migration.sql'
assert hashlib.sha256(qualification.read_bytes()).hexdigest() == 'd61894ffed23286ea56bd1694b8e2ebfd059290245bae9e6dccb1969d7425232'
identity = 'public.protect_archived_board_tasks()'
pattern = r'CREATE OR REPLACE FUNCTION public\.protect_archived_board_tasks\(\) RETURNS TRIGGER AS \$\$([\s\S]*?)\$\$ LANGUAGE plpgsql;'
definitions = re.findall(pattern, original)
assert len(definitions) == 1
body = definitions[0].replace('FROM projects', 'FROM public.projects').replace('FROM boards', 'FROM public.boards')
declaration = 'DECLARE project UUID; old_board UUID; new_board UUID;'
expanded = declaration + '\n previous_row jsonb; proposed_row jsonb; activation record;'
branch = (ROOT / 'packages/db/scripts/templates/historical-archived-task.sql').read_text()
assert body.count(declaration) == 1 and body.count('BEGIN\n') == 1
corrected = body.replace(declaration, expanded, 1).replace('BEGIN\n', 'BEGIN\n' + branch, 1)
assert corrected.replace(expanded, declaration, 1).replace(branch, '', 1) == body
definition = f'CREATE OR REPLACE FUNCTION {identity} RETURNS TRIGGER AS $${corrected}$$ LANGUAGE plpgsql;'
literal = lambda value: "'" + value.replace("'", "''") + "'"
sql = f'''-- Exact original reviewed Task metadata stamp; archived content predicates stay unchanged.
DO $original_guard$
DECLARE target oid:='{identity}'::regprocedure; original_attributes jsonb; original_signature text;
 original_owner oid; original_acl aclitem[];
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.proargtypes::text,p.proowner,p.proacl
  INTO original_attributes,original_signature,original_owner,original_acl
  FROM pg_proc p WHERE p.oid=target;
 IF (SELECT prosrc FROM pg_proc WHERE oid=target) IS DISTINCT FROM {literal(body)}
  OR NOT EXISTS(SELECT 1 FROM security.protected_catalogue c WHERE c.schema_name='public'
   AND c.object_name='protect_archived_board_tasks' AND c.object_kind='function' AND c.signature=original_signature
   AND c.definition_digest=security.function_contract_digest(target)
   AND c.privilege_digest=encode(public.digest(COALESCE(original_acl::text,'')||':'||original_owner::text,'sha256'),'hex')) THEN
  RAISE EXCEPTION 'Exact registered original board guard required' USING ERRCODE='23514'; END IF;
 EXECUTE {literal(definition)};
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM original_attributes THEN
  RAISE EXCEPTION 'Original board guard attributes changed' USING ERRCODE='23514'; END IF;
 UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(target)
  WHERE c.schema_name='public' AND c.object_name='protect_archived_board_tasks'
   AND c.object_kind='function' AND c.signature=original_signature;
END $original_guard$;
'''
destination = ROOT / 'api/prisma/migrations/20260930180060_original_archived_task_metadata_activation/migration.sql'
destination.parent.mkdir(exist_ok=True)
if destination.exists() and destination.read_text() != sql:
    tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', str(destination.relative_to(ROOT))],
                             cwd=ROOT, capture_output=True).returncode == 0
    assert not tracked, 'Published original archived Task correction is immutable.'
assert len(sql.splitlines()) <= 500
destination.write_text(sql)
print('Compiled exact original Task sidecar stamp; archived content and frozen migrations unchanged.')
