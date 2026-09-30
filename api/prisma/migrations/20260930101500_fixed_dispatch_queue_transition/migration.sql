-- Private metadata-only dispatch effects require the compiled fenced operation predicate.
CREATE OR REPLACE FUNCTION security.guard_content_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE scope jsonb; row_data jsonb := to_jsonb(NEW); previous jsonb;
  org_column text := TG_ARGV[0]; team_column text := TG_ARGV[1]; default_kind text := TG_ARGV[2];
BEGIN
  -- Explicit offline migration role only; never an application/system GUC.
  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    previous := to_jsonb(OLD);
    IF row_data->org_column IS DISTINCT FROM previous->org_column
      OR row_data->team_column IS DISTINCT FROM previous->team_column
      OR row_data->'isolation_state' IS DISTINCT FROM previous->'isolation_state'
      OR row_data->'data_kind' IS DISTINCT FROM previous->'data_kind'
      OR row_data->'control_provenance_digest' IS DISTINCT FROM previous->'control_provenance_digest' THEN
      RAISE EXCEPTION 'Immutable isolation ownership' USING ERRCODE='23514';
    END IF;
  END IF;
  IF current_user='nessie_dispatch_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE' THEN
    IF to_regprocedure('security.dispatch_queue_transition_permitted(jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Dispatch transition authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.dispatch_queue_transition_permitted(previous,row_data) THEN
      RAISE EXCEPTION 'Dispatch transition refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  scope := security.require_team_scope();
  IF (row_data->>org_column IS NOT NULL AND row_data->>org_column<>scope->>'organizationId')
    OR (row_data->>team_column IS NOT NULL AND row_data->>team_column<>scope->>'teamId') THEN
    RAISE EXCEPTION 'Owner mismatch' USING ERRCODE='23514';
  END IF;
  IF default_kind<>'' AND row_data->>'data_kind' IS NOT NULL AND row_data->>'data_kind'<>default_kind THEN
    RAISE EXCEPTION 'Serving writes require the private kind' USING ERRCODE='23514';
  END IF;
  IF row_data->>'control_provenance_digest' IS NOT NULL THEN
    RAISE EXCEPTION 'Serving writes cannot supply control provenance' USING ERRCODE='23514';
  END IF;
  row_data := row_data || jsonb_build_object(org_column,scope->>'organizationId',team_column,scope->>'teamId','isolation_state','active');
  IF default_kind<>'' THEN row_data := row_data || jsonb_build_object('data_kind',default_kind); END IF;
  NEW := jsonb_populate_record(NEW,row_data);
  RETURN NEW;
END $owner$;
REVOKE ALL ON FUNCTION security.guard_content_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_content_owner() TO nessie_runtime,nessie_dispatch_broker_owner;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname='guard_content_owner' AND r.schema_name=n.nspname AND r.object_name=p.proname
 AND r.object_kind='function' AND r.signature=p.proargtypes::text;
