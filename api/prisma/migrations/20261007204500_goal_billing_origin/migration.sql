-- Goal work retains the same authoritative commercial origin across ticket wakes and helpers.
CREATE OR REPLACE FUNCTION capture_run_billing_origin() RETURNS trigger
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
      COALESCE(goal_origin.budget_run_id, parent_origin.budget_run_id, r.delegation_root_run_id,
        r.continuation_of_run_id, r.restart_of_run_id, r.id)
    FROM %I.runs AS r
    JOIN %I.threads AS thread ON thread.id = r.thread_id
    JOIN %I.channels AS c ON c.id = thread.channel_id
    JOIN %I.teams AS team ON team.id = c.team_id
    LEFT JOIN %I.run_billing_origins AS parent_origin
      ON parent_origin.run_id = COALESCE(r.continuation_of_run_id, r.restart_of_run_id)
      AND parent_origin.organization_id = c.organization_id
      AND parent_origin.team_id = c.team_id
      AND parent_origin.project_id = c.project_id
      AND parent_origin.uoa_org_id = team.external_org_id
      AND parent_origin.uoa_team_id = team.external_team_id
    LEFT JOIN %I.run_billing_origins AS goal_origin
      ON goal_origin.run_id = r.goal_budget_root_run_id
      AND goal_origin.organization_id = c.organization_id
      AND goal_origin.team_id = c.team_id
      AND goal_origin.project_id IS NOT DISTINCT FROM c.project_id
      AND goal_origin.uoa_org_id = team.external_org_id
      AND goal_origin.uoa_team_id = team.external_team_id
    WHERE (r.goal_budget_root_run_id IS NULL OR goal_origin.run_id IS NOT NULL)
      AND r.id::text = $1 ->> 'runId'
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
    TG_TABLE_SCHEMA, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA) USING NEW.payload;
  RETURN NEW;
END;
$$;
