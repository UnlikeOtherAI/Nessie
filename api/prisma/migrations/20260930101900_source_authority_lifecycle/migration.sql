-- Original grants cannot revive after pause/resume or terminal resurrection.
CREATE OR REPLACE FUNCTION security.guard_source_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $generation$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb; item text; changed boolean := false; old_status text; new_status text;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.source_authority_generation<>1 THEN
   RAISE EXCEPTION 'Source generation is derived' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 previous := to_jsonb(OLD);
 IF NEW.source_authority_generation IS DISTINCT FROM OLD.source_authority_generation THEN
  RAISE EXCEPTION 'Source generation is derived' USING ERRCODE='23514';
 END IF;
 FOREACH item IN ARRAY TG_ARGV LOOP

  IF TG_TABLE_NAME='product_team_enablements' AND item='metadata_json'
    AND incoming->>'product_slug'='deep-crm' AND previous->>'product_slug'='deep-crm' THEN
   changed := changed OR (incoming->item #- '{sync,lastAttemptAt}' #- '{sync,lastSyncedAt}' #- '{sync,health}' #- '{sync,healthReason}' #- '{sync,healthRevision}' #- '{sync,toolListEtag}' #- '{sync,counts,tools}' #- '{sync,counts,explicit}' #- '{sync,counts,groups}' #- '{sync,guides}') IS DISTINCT FROM (previous->item #- '{sync,lastAttemptAt}' #- '{sync,lastSyncedAt}' #- '{sync,health}' #- '{sync,healthReason}' #- '{sync,healthRevision}' #- '{sync,toolListEtag}' #- '{sync,counts,tools}' #- '{sync,counts,explicit}' #- '{sync,counts,groups}' #- '{sync,guides}');
  ELSE
   changed := changed OR incoming->item IS DISTINCT FROM previous->item;
  END IF;
 END LOOP;
 old_status := previous->>'status'; new_status := incoming->>'status';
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
 IF changed THEN NEW.source_authority_generation := OLD.source_authority_generation+1; END IF;
 RETURN NEW;
END $generation$;
REVOKE ALL ON FUNCTION security.guard_source_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_source_generation() TO nessie_runtime;

ALTER TABLE public."task_sets" ADD CONSTRAINT "iso_task_sets_source_status" CHECK(isolation_state<>'active' OR status IN ('draft','importing','ready','running','waiting','paused','blocked','completed','cancelled')) NOT VALID;
ALTER TABLE public."agent_reminders" ADD CONSTRAINT "iso_agent_reminders_source_status" CHECK(isolation_state<>'active' OR status IN ('pending','fired','cancelled')) NOT VALID;
ALTER TABLE public."executor_standing_policies" ADD CONSTRAINT "iso_executor_standing_policies_source_status" CHECK(isolation_state<>'active' OR status IN ('preparing','live','suspended','ended')) NOT VALID;
CREATE OR REPLACE FUNCTION security.valid_policy_bindings_references(r jsonb) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $bindings$
 SELECT COALESCE((r->>'data_kind'='ORG_ACCESS_BINDING' AND r->>'team_id' IS NULL
 AND r->>'organization_id' IS NOT NULL AND r->>'control_provenance_digest' ~ '^[0-9a-f]{64}$'
 AND EXISTS(SELECT 1 FROM public.policy_rules p WHERE p.id::text=r->>'policy_rule_id'
  AND p.organization_id::text=r->>'organization_id' AND p.team_id IS NULL
  AND p.data_kind='ORG_ACCESS_POLICY' AND p.isolation_state='active' AND p.control_provenance_digest ~ '^[0-9a-f]{64}$')
 AND ((r->>'actor_type'='role' AND r->>'actor_id' IN ('owner','admin','member','viewer'))
  OR (r->>'actor_type'='subject' AND length(r->>'actor_id') BETWEEN 1 AND 200))) OR (r->>'data_kind'='TEAM_BINDING'
 AND EXISTS(SELECT 1 FROM public.policy_rules p WHERE p.id::text=r->>'policy_rule_id'
  AND p.organization_id::text=r->>'organization_id' AND p.team_id::text=r->>'team_id'
  AND p.data_kind='TEAM_POLICY' AND p.isolation_state='active') AND (((r->>'policy_rule_id' IS NULL OR EXISTS(SELECT 1 FROM public."policy_rules" t WHERE t."id"::text=r->>'policy_rule_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_POLICY')) OR (t.data_kind IN ('ORG_ACCESS_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  ((r->>'data_kind' NOT IN ('TEAM_BINDING') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))))),false)
$bindings$;
ALTER FUNCTION security.valid_policy_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_policy_bindings_references(jsonb) FROM PUBLIC;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('guard_source_generation','valid_policy_bindings_references') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['task_sets','agent_reminders','executor_standing_policies']);
