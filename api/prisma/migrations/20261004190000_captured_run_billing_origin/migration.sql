CREATE TABLE run_billing_origins (
  run_id uuid PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  uoa_org_id text NOT NULL,
  uoa_team_id text NOT NULL,
  owner_subject text NOT NULL,
  admitted_at timestamp(3) NOT NULL,
  budget_run_id uuid NOT NULL
);

-- The product's existing transactional run queue is the admission authority.
-- No live account/session lookup can rewrite the authorizer after admission.
CREATE FUNCTION capture_run_billing_origin() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.topic <> 'run.execute' THEN RETURN NEW; END IF;
  EXECUTE format($capture$
    INSERT INTO %I.run_billing_origins (
      run_id, organization_id, team_id, project_id, uoa_org_id, uoa_team_id,
      owner_subject, admitted_at, budget_run_id
    )
    SELECT r.id, c.organization_id, c.team_id, c.project_id,
      team.external_org_id, team.external_team_id,
      $1 #>> '{actorContext,actionContext,uoaIdentity,subject}', r.created_at,
      COALESCE(r.delegation_root_run_id, r.id)
    FROM %I.runs AS r
    JOIN %I.threads AS thread ON thread.id = r.thread_id
    JOIN %I.channels AS c ON c.id = thread.channel_id
    JOIN %I.teams AS team ON team.id = c.team_id
    WHERE r.id::text = $1 ->> 'runId'
      AND r.agent_id::text = $1 ->> 'agentId'
      AND r.thread_id::text = $1 ->> 'threadId'
      AND c.organization_id::text = $1 #>> '{actorContext,tenant,organizationId}'
      AND c.team_id::text = COALESCE(
        $1 #>> '{actorContext,tenant,teamId}',
        $1 #>> '{actorContext,actionContext,teamId}')
      AND team.external_org_id = $1 #>> '{actorContext,actionContext,uoaIdentity,organizationId}'
      AND team.external_team_id = $1 #>> '{actorContext,actionContext,uoaIdentity,teamId}'
      AND length($1 #>> '{actorContext,actionContext,uoaIdentity,subject}') > 0
      AND jsonb_typeof($1 #> '{actorContext,actionContext,uoaIdentity,tokenVersion}') = 'number'
    ON CONFLICT (run_id) DO NOTHING
  $capture$, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA,
    TG_TABLE_SCHEMA, TG_TABLE_SCHEMA) USING NEW.payload;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION capture_run_billing_origin() FROM PUBLIC;
CREATE TRIGGER capture_run_billing_origin_after_enqueue
AFTER INSERT ON queue_jobs FOR EACH ROW EXECUTE FUNCTION capture_run_billing_origin();

CREATE FUNCTION refuse_run_billing_origin_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'A captured run billing origin cannot be changed';
END;
$$;
REVOKE ALL ON FUNCTION refuse_run_billing_origin_update() FROM PUBLIC;
CREATE TRIGGER run_billing_origin_immutable
BEFORE UPDATE ON run_billing_origins FOR EACH ROW EXECUTE FUNCTION refuse_run_billing_origin_update();
