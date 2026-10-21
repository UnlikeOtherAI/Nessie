-- Project-free Clients rooms retain the same selected-team financial authority.
-- Historical projectful admissions remain immutable; no scope is invented.
ALTER TABLE run_billing_origins ALTER COLUMN project_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION capture_run_billing_origin() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  identity jsonb;
BEGIN
  IF NEW.topic <> 'run.execute' THEN RETURN NEW; END IF;
  IF NEW.payload #> '{actorContext,actionContext,billingOrigin}' IS NOT NULL THEN
    IF NEW.payload #>> '{actorContext,actor,actorType}' IS DISTINCT FROM 'agent'
      OR NEW.payload #>> '{actorContext,actor,actorId}' IS DISTINCT FROM NEW.payload ->> 'agentId'
      OR NEW.payload #>> '{actorContext,actionContext,effectiveUserId}' IS NOT NULL
      OR COALESCE(length(NEW.payload #>> '{actorContext,actionContext,billingOrigin,userId}'), 0) = 0 THEN
      RETURN NEW;
    END IF;
    identity := NEW.payload #> '{actorContext,actionContext,billingOrigin,uoaIdentity}';
  ELSE
    identity := NEW.payload #> '{actorContext,actionContext,uoaIdentity}';
  END IF;
  EXECUTE format($capture$
    INSERT INTO %I.run_billing_origins (
      run_id, organization_id, team_id, project_id, uoa_org_id, uoa_team_id,
      owner_subject, admitted_at, budget_run_id
    )
    SELECT r.id, c.organization_id, c.team_id, c.project_id,
      team.external_org_id, team.external_team_id,
      $2 ->> 'subject', r.created_at,
      COALESCE(parent_origin.budget_run_id, r.delegation_root_run_id,
        r.continuation_of_run_id, r.restart_of_run_id, r.id)
    FROM %I.runs AS r
    JOIN %I.threads AS thread ON thread.id = r.thread_id
    JOIN %I.channels AS c ON c.id = thread.channel_id
    JOIN %I.teams AS team ON team.id = c.team_id
    LEFT JOIN %I.run_billing_origins AS parent_origin
      ON parent_origin.run_id = COALESCE(r.continuation_of_run_id, r.restart_of_run_id)
      AND parent_origin.organization_id = c.organization_id
      AND parent_origin.team_id = c.team_id
      AND parent_origin.project_id IS NOT DISTINCT FROM c.project_id
      AND parent_origin.uoa_org_id = team.external_org_id
      AND parent_origin.uoa_team_id = team.external_team_id
    WHERE r.id::text = $1 ->> 'runId'
      AND r.agent_id::text = $1 ->> 'agentId'
      AND r.thread_id::text = $1 ->> 'threadId'
      AND c.organization_id::text = $1 #>> '{actorContext,tenant,organizationId}'
      AND c.team_id::text = COALESCE(
        $1 #>> '{actorContext,tenant,teamId}',
        $1 #>> '{actorContext,actionContext,teamId}')
      AND team.external_org_id = $2 ->> 'organizationId'
      AND team.external_team_id = $2 ->> 'teamId'
      AND length($2 ->> 'subject') > 0
      AND jsonb_typeof($2 -> 'tokenVersion') = 'number'
    ON CONFLICT (run_id) DO NOTHING
  $capture$, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA,
    TG_TABLE_SCHEMA, TG_TABLE_SCHEMA, TG_TABLE_SCHEMA) USING NEW.payload, identity;
  RETURN NEW;
END;
$$;
