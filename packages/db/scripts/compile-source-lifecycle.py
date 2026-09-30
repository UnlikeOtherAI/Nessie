"""Closed source authority transitions and policy-binding control branches."""
from schema_catalogue import ROOT
from reference_sql import function_registry, lit

statuses = {
 'task_sets': ['draft','importing','ready','running','waiting','paused','blocked','completed','cancelled'],
 'agent_reminders': ['pending','fired','cancelled'],
 'executor_standing_policies': ['preparing','live','suspended','ended'],
}
paths = [
 ['sync','lastAttemptAt'], ['sync','lastSyncedAt'], ['sync','health'], ['sync','healthReason'],
 ['sync','healthRevision'], ['sync','toolListEtag'], ['sync','counts','tools'],
 ['sync','counts','explicit'], ['sync','counts','groups'], ['sync','guides'],
]
strip = ''.join(' #- '+lit('{'+','.join(p)+'}') for p in paths)
source = (ROOT / 'api/prisma/migrations/20260930101400_configured_source_generations/migration.sql').read_text()
start = source.index('CREATE FUNCTION security.guard_source_generation()')
end = source.index('\nALTER TABLE', start)
guard = source[start:end].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION',1)
guard = guard.replace('item text; changed boolean := false;',
 'item text; changed boolean := false; old_status text; new_status text;')
guard = guard.replace('  changed := changed OR incoming->item IS DISTINCT FROM previous->item;',f'''
  IF TG_TABLE_NAME='product_team_enablements' AND item='metadata_json'
    AND incoming->>'product_slug'='deep-crm' AND previous->>'product_slug'='deep-crm' THEN
   changed := changed OR (incoming->item{strip}) IS DISTINCT FROM (previous->item{strip});
  ELSE
   changed := changed OR incoming->item IS DISTINCT FROM previous->item;
  END IF;''')
guard = guard.replace(' IF changed THEN NEW.source_authority_generation', ''' old_status := previous->>'status'; new_status := incoming->>'status';
 IF old_status IS DISTINCT FROM new_status THEN
  CASE TG_TABLE_NAME
   WHEN 'task_sets' THEN changed := changed
    OR old_status IN ('paused','blocked','cancelled') OR new_status IN ('paused','blocked','cancelled')
    OR (old_status='completed' AND new_status IN ('draft','importing','ready','running','waiting'));
   WHEN 'agent_todos' THEN changed := changed
    OR (old_status IN ('cancelled','completed') AND new_status IN ('open','running'));
   WHEN 'agent_reminders' THEN changed := changed OR (old_status IN ('cancelled','fired') AND new_status='pending');
   WHEN 'product_integration_runs' THEN changed := changed
    OR (old_status IN ('completed','failed','warning','cancelled','needs_setup') AND new_status IN ('queued','drafting','running'));
   WHEN 'executor_standing_policies' THEN changed := changed OR old_status='live' OR new_status='live';
   ELSE NULL;
  END CASE;
 END IF;
 IF changed THEN NEW.source_authority_generation''')
sql = ['-- Original grants cannot revive after pause/resume or terminal resurrection.', guard]
for table, allowed in statuses.items():
 sql.append('ALTER TABLE public."'+table+'" ADD CONSTRAINT "iso_'+table+'_source_status" '
            "CHECK(isolation_state<>'active' OR status IN ("+','.join(lit(v) for v in allowed)+')) NOT VALID;')

base = (ROOT / 'api/prisma/migrations/20260930101600_exhaustive_reference_guard_base/migration.sql').read_text()
start = base.index('CREATE FUNCTION security.valid_policy_bindings_references(r jsonb)')
end = base.index('ALTER FUNCTION security.valid_policy_bindings_references', start)
validator = base[start:end]
expression = validator[validator.index(' SELECT COALESCE(')+len(' SELECT COALESCE('):validator.rindex(',false)')]
control = '''r->>'data_kind'='ORG_ACCESS_BINDING' AND r->>'team_id' IS NULL
 AND r->>'organization_id' IS NOT NULL AND r->>'control_provenance_digest' ~ '^[0-9a-f]{64}$'
 AND EXISTS(SELECT 1 FROM public.policy_rules p WHERE p.id::text=r->>'policy_rule_id'
  AND p.organization_id::text=r->>'organization_id' AND p.team_id IS NULL
  AND p.data_kind='ORG_ACCESS_POLICY' AND p.isolation_state='active' AND p.control_provenance_digest ~ '^[0-9a-f]{64}$')
 AND ((r->>'actor_type'='role' AND r->>'actor_id' IN ('owner','admin','member','viewer'))
  OR (r->>'actor_type'='subject' AND length(r->>'actor_id') BETWEEN 1 AND 200))'''
sql.append('''CREATE OR REPLACE FUNCTION security.valid_policy_bindings_references(r jsonb) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $bindings$
 SELECT COALESCE(('''+control+''') OR (r->>'data_kind'='TEAM_BINDING'
 AND EXISTS(SELECT 1 FROM public.policy_rules p WHERE p.id::text=r->>'policy_rule_id'
  AND p.organization_id::text=r->>'organization_id' AND p.team_id::text=r->>'team_id'
  AND p.data_kind='TEAM_POLICY' AND p.isolation_state='active') AND ('''+expression+''')),false)
$bindings$;
ALTER FUNCTION security.valid_policy_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_policy_bindings_references(jsonb) FROM PUBLIC;''')
sql.append(function_registry(['guard_source_generation','valid_policy_bindings_references'], update=True))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in statuses)+']);')
out = ROOT / 'api/prisma/migrations/20260930101900_source_authority_lifecycle/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
 assert out.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
print('Compiled5 closed lifecycle families,10 DeepCRM bookkeeping paths,2 disjoint PolicyBinding branches.')
