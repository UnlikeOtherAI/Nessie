"""Recognize only the source-defined empty Task field dictionary, without new authority."""
import hashlib
import json
import re
import subprocess
from schema_catalogue import ROOT

baseline = ROOT / 'api/prisma/migrations/20260930180000_offline_historical_activation/migration.sql'
original = baseline.read_text()
assert hashlib.sha256(original.encode()).hexdigest() == 'd025b2c18d515fcd4ece8c8a0b66a7c64f3010b119f28a7db4a51bcab5879514'
producer_name = '20260906110000_task_field_definitions'
producer = ROOT / 'api/prisma/migrations' / producer_name / 'migration.sql'
producer_digest = '9e341c0137f8b5390976fda6ed9da20454912f36c502d3350d1c8874358e1946'
assert hashlib.sha256(producer.read_bytes()).hexdigest() == producer_digest
directory = ROOT / 'packages/db/scripts/lineage'
registry = json.loads((directory / 'snapshot-registry.json').read_text())
task = next(m for m in registry['models'] if m['model'] == 'Task')
assert task['json'] == [{'id': 'Task.fieldValues', 'column': 'field_values', 'contract': 'TYPED_REFS', 'type': 'Json'}]
registry_digest = hashlib.sha256('\n'.join((directory / name).read_text() for name in [
    'snapshot-registry.json', 'snapshot-learning-extension.json', 'snapshot-audit-extension.json',
    'snapshot-foreign-keys.json', 'snapshot-before-trigger-functions.json']).encode()).hexdigest()
assert registry_digest == '95973f84a4f444268489cee981681ed553d27ec6a3f225842c5b8ebfc64af64c'
identity = 'security.offline_snapshot_tasks(uuid,text,integer,text)'
pattern = (r'CREATE FUNCTION security\.offline_snapshot_tasks\(batch_id uuid,after_key text,take integer,'
           r'target_key text DEFAULT NULL\) RETURNS SETOF jsonb([\s\S]*?)AS \$snapshot\$([\s\S]*?)\$snapshot\$;')
definitions = re.findall(pattern, original)
assert len(definitions) == 1
attributes, body = definitions[0]
assert body.count(registry_digest) == 1
previous = '(t."field_values" IS NOT NULL AND t."field_values" <> \'null\'::jsonb)'
assert body.count(previous) == 1
replacement = f'''(t."field_values" IS NOT NULL AND t."field_values" <> 'null'::jsonb AND NOT (
    -- Task.fieldValues:TYPED_REFS, pinned by the original complete registry digest.
    -- An exact empty object contains no definition/person/option reference and grants no authority.
    t."field_values"='{{}}'::jsonb
    AND (SELECT count(*)=1 AND COALESCE(bool_and(m.checksum='{producer_digest}'),false)
      FROM public._prisma_migrations m WHERE m.migration_name='{producer_name}'
       AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL)
    AND EXISTS(SELECT 1 FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid='public.tasks'::regclass AND a.attname='field_values' AND NOT a.attisdropped
       AND a.atttypid='pg_catalog.jsonb'::regtype AND a.attnotnull AND a.attgenerated='' AND a.attidentity=''
       AND pg_get_expr(d.adbin,d.adrelid)='\'\'{{}}\'\'::jsonb')
   ))'''
corrected = body.replace(previous, replacement, 1)
assert corrected.replace(replacement, previous, 1) == body
# The single default's native parser position is part of pg_proc.proargdefaults.
# Equivalent short header syntax leaves room to preserve that exact position,
# even when the original producer was parsed as an individual statement.
header = ('CREATE OR REPLACE FUNCTION security.offline_snapshot_tasks(batch_id uuid,after_key text,take int,'
          'target_key text=')
definition_tail = f'NULL) RETURNS SETOF jsonb{attributes}AS $snapshot${corrected}$snapshot$;'
literal = lambda value: "'" + value.replace("'", "''") + "'"
sql = f'''-- One structural empty-Task JSON conjunct; original authority, lineage and bytes stay unchanged.
DO $empty_task_fields$
DECLARE target oid:='{identity}'::regprocedure; original_attributes jsonb; original_signature text;
 original_owner oid; original_acl aclitem[]; default_location integer; native_locations text[];
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.proargtypes::text,p.proowner,p.proacl
  INTO original_attributes,original_signature,original_owner,original_acl FROM pg_proc p WHERE p.oid=target;
 IF (SELECT prosrc FROM pg_proc WHERE oid=target) IS DISTINCT FROM {literal(body)}
  OR NOT EXISTS(SELECT 1 FROM security.protected_catalogue c WHERE c.schema_name='security'
   AND c.object_name='offline_snapshot_tasks' AND c.object_kind='function' AND c.signature=original_signature
   AND c.definition_digest=security.function_contract_digest(target)
   AND c.privilege_digest=encode(public.digest(COALESCE(original_acl::text,'')||':'||original_owner::text,'sha256'),'hex')) THEN
  RAISE EXCEPTION 'Exact registered original Task snapshot required' USING ERRCODE='23514'; END IF;
 SELECT array_agg(m[1]) INTO native_locations FROM regexp_matches(original_attributes->>'proargdefaults',
  ':location ([0-9]+)','g') m;
 IF cardinality(native_locations) IS DISTINCT FROM 1 OR original_attributes->>'pronargdefaults' <> '1' THEN
  RAISE EXCEPTION 'Original Task snapshot default required' USING ERRCODE='23514'; END IF;
 default_location:=native_locations[1]::integer;
 IF default_location < {len(header)} OR default_location > {len(original.encode())} THEN
  RAISE EXCEPTION 'Original Task snapshot default position required' USING ERRCODE='23514'; END IF;
 -- Spaces preserve only the native DEFAULT NULL parser position; no catalogue mutation.
 EXECUTE {literal(header)}||repeat(' ',default_location-{len(header)})||{literal(definition_tail)};
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM original_attributes THEN
  RAISE EXCEPTION 'Original Task snapshot attributes changed' USING ERRCODE='23514'; END IF;
 UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(target)
  WHERE c.schema_name='security' AND c.object_name='offline_snapshot_tasks'
   AND c.object_kind='function' AND c.signature=original_signature;
END $empty_task_fields$;
'''
destination = ROOT / 'api/prisma/migrations/20260930180070_original_empty_task_field_values/migration.sql'
destination.parent.mkdir(exist_ok=True)
if destination.exists() and destination.read_text() != sql:
    tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', str(destination.relative_to(ROOT))],
                             cwd=ROOT, capture_output=True).returncode == 0
    assert not tracked, 'Published empty Task structural correction is immutable.'
assert len(sql.splitlines()) <= 500
destination.write_text(sql)
print('Compiled exactly one empty Task dictionary conjunct; original source and frozen migrations unchanged.')
