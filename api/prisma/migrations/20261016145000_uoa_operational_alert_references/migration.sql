BEGIN;

-- Older health rows put the rule UUID in metadata rather than the relation.
-- Promote that stable structural reference before removing the copied UOA
-- label, so existing alerts remain navigable and revalidated on read.
UPDATE user_alerts AS alert
   SET automatic_membership_rule_id = rule.id
  FROM automatic_membership_rules AS rule
  JOIN automatic_membership_domains AS domain ON domain.id = rule.domain_id
 WHERE alert.kind = 'automatic_membership_health'
   AND alert.automatic_membership_rule_id IS NULL
   AND domain.organization_id = alert.organization_id
   AND alert.metadata->>'ruleId' = rule.id::text;

-- Once promoted, the FK is the durable reference. Keep malformed, foreign,
-- and deleted legacy ids from masquerading as an alert relationship.
UPDATE user_alerts AS alert
   SET metadata = alert.metadata - 'ruleId'
 WHERE alert.kind = 'automatic_membership_health'
   AND alert.metadata IS NOT NULL
   AND jsonb_typeof(alert.metadata) = 'object'
   AND alert.metadata ? 'ruleId';

-- Remove the duplicate team label only when that team belongs to UOA's
-- hierarchy; genuine unbound local-install labels remain.
UPDATE user_alerts AS alert
   SET metadata = alert.metadata - 'teamName'
 WHERE alert.kind = 'automatic_membership_health'
   AND alert.metadata IS NOT NULL
   AND jsonb_typeof(alert.metadata) = 'object'
   AND alert.metadata ? 'teamName'
   AND (
     EXISTS (
       SELECT 1 FROM organizations AS organization
        WHERE organization.id = alert.organization_id
          AND organization.external_org_id IS NOT NULL
     )
     OR EXISTS (
       SELECT 1
         FROM automatic_membership_rules AS rule
         JOIN automatic_membership_domains AS domain ON domain.id = rule.domain_id
         JOIN teams AS team ON team.id = rule.team_id
        WHERE rule.id = alert.automatic_membership_rule_id
          AND domain.organization_id = alert.organization_id
          AND (team.external_org_id IS NOT NULL OR team.external_team_id IS NOT NULL)
     )
   );

-- A rolling old worker must not re-introduce a copied UOA label into a new
-- bound health alert. Strip the stale field while preserving the alert and its
-- exactly-once key; local installations may retain their local label.
CREATE FUNCTION redact_bound_automatic_membership_alert_team_label() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'automatic_membership_health'
     AND NEW.automatic_membership_rule_id IS NULL
     AND NEW.metadata IS NOT NULL
     AND jsonb_typeof(NEW.metadata) = 'object' THEN
    SELECT rule.id INTO NEW.automatic_membership_rule_id
      FROM automatic_membership_rules AS rule
      JOIN automatic_membership_domains AS domain ON domain.id = rule.domain_id
     WHERE rule.id::text = NEW.metadata->>'ruleId'
       AND domain.organization_id = NEW.organization_id;
  END IF;

  IF NEW.kind = 'automatic_membership_health'
     AND NEW.metadata IS NOT NULL
     AND jsonb_typeof(NEW.metadata) = 'object'
     AND NEW.metadata ? 'ruleId' THEN
    NEW.metadata := NEW.metadata - 'ruleId';
  END IF;

  IF NEW.kind = 'automatic_membership_health'
     AND NEW.metadata IS NOT NULL
     AND jsonb_typeof(NEW.metadata) = 'object'
     AND NEW.metadata ? 'teamName'
     AND (
       EXISTS (
         SELECT 1 FROM organizations AS organization
          WHERE organization.id = NEW.organization_id
            AND organization.external_org_id IS NOT NULL
       )
       OR EXISTS (
         SELECT 1
           FROM automatic_membership_rules AS rule
           JOIN automatic_membership_domains AS domain ON domain.id = rule.domain_id
           JOIN teams AS team ON team.id = rule.team_id
          WHERE rule.id = NEW.automatic_membership_rule_id
            AND domain.organization_id = NEW.organization_id
            AND (team.external_org_id IS NOT NULL OR team.external_team_id IS NOT NULL)
       )
     ) THEN
    NEW.metadata := NEW.metadata - 'teamName';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER user_alerts_bound_automatic_membership_label_guard
BEFORE INSERT OR UPDATE OF metadata, automatic_membership_rule_id, kind ON user_alerts
FOR EACH ROW EXECUTE FUNCTION redact_bound_automatic_membership_alert_team_label();

-- Old budget jobs can still be in flight when this migration applies. Rewrite
-- only UOA-owned team/org scope names by structural scope references; genuine
-- project names and unbound local labels are product-owned and remain intact.
UPDATE queue_jobs AS job
   SET payload = (job.payload - 'scopeName') || jsonb_build_object(
     'scopeLabel', CASE job.payload->>'scopeType'
       WHEN 'team' THEN 'Team budget'
       WHEN 'project' THEN 'Project budget'
       ELSE 'Organisation budget'
     END,
     'reason', 'A budget alert needs review.'
   )
 WHERE job.topic = 'budget.alert-dispatch'
   AND jsonb_typeof(job.payload) = 'object'
   AND (
     (job.payload->>'scopeType' = 'organization' AND EXISTS (
       SELECT 1 FROM organizations AS organization
        WHERE organization.id::text = job.payload->>'scopeId'
          AND organization.id::text = job.payload->>'organizationId'
          AND organization.external_org_id IS NOT NULL
     ))
     OR (job.payload->>'scopeType' = 'team' AND EXISTS (
       SELECT 1 FROM organizations AS organization
        WHERE organization.id::text = job.payload->>'organizationId'
          AND organization.external_org_id IS NOT NULL
     ))
     OR (job.payload->>'scopeType' = 'team' AND EXISTS (
       SELECT 1
         FROM teams AS team
         JOIN projects AS project ON project.id = team.project_id
         JOIN organizations AS organization ON organization.id = project.organization_id
        WHERE team.id::text = job.payload->>'scopeId'
          AND organization.id::text = job.payload->>'organizationId'
          AND (organization.external_org_id IS NOT NULL
            OR team.external_org_id IS NOT NULL
            OR team.external_team_id IS NOT NULL)
     ))
     OR (job.payload->>'scopeType' = 'project' AND EXISTS (
       SELECT 1
         FROM projects AS project
         JOIN organizations AS organization ON organization.id = project.organization_id
         JOIN teams AS team ON team.project_id = project.id
        WHERE project.id::text = job.payload->>'scopeId'
          AND organization.id::text = job.payload->>'organizationId'
          AND (organization.external_org_id IS NOT NULL
            OR team.external_org_id IS NOT NULL
            OR team.external_team_id IS NOT NULL)
     ))
   );

-- Old worker replicas enqueue the same typed job during rollout. Keep those
-- payloads usable while preventing hierarchy labels from being re-persisted.
CREATE FUNCTION redact_bound_budget_job_labels() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bound_scope boolean := false;
BEGIN
  IF NEW.topic <> 'budget.alert-dispatch' OR jsonb_typeof(NEW.payload) <> 'object' THEN
    RETURN NEW;
  END IF;
  IF NEW.payload->>'scopeType' = 'organization' THEN
    SELECT EXISTS (
      SELECT 1 FROM organizations AS organization
       WHERE organization.id::text = NEW.payload->>'scopeId'
         AND organization.id::text = NEW.payload->>'organizationId'
         AND organization.external_org_id IS NOT NULL
    ) INTO bound_scope;
  ELSIF NEW.payload->>'scopeType' = 'team' THEN
    SELECT EXISTS (
      SELECT 1 FROM organizations AS organization
       WHERE organization.id::text = NEW.payload->>'organizationId'
         AND organization.external_org_id IS NOT NULL
    ) OR EXISTS (
      SELECT 1
        FROM teams AS team
        JOIN projects AS project ON project.id = team.project_id
        JOIN organizations AS organization ON organization.id = project.organization_id
       WHERE team.id::text = NEW.payload->>'scopeId'
         AND organization.id::text = NEW.payload->>'organizationId'
         AND (organization.external_org_id IS NOT NULL
           OR team.external_org_id IS NOT NULL
           OR team.external_team_id IS NOT NULL)
    ) INTO bound_scope;
  ELSIF NEW.payload->>'scopeType' = 'project' THEN
    SELECT EXISTS (
      SELECT 1
        FROM projects AS project
        JOIN organizations AS organization ON organization.id = project.organization_id
        JOIN teams AS team ON team.project_id = project.id
       WHERE project.id::text = NEW.payload->>'scopeId'
         AND organization.id::text = NEW.payload->>'organizationId'
         AND (organization.external_org_id IS NOT NULL
           OR team.external_org_id IS NOT NULL
           OR team.external_team_id IS NOT NULL)
    ) INTO bound_scope;
  END IF;
  IF bound_scope THEN
    NEW.payload := (NEW.payload - 'scopeName') || jsonb_build_object(
      'scopeLabel', CASE NEW.payload->>'scopeType'
        WHEN 'team' THEN 'Team budget'
        WHEN 'project' THEN 'Project budget'
        ELSE 'Organisation budget'
      END,
      'reason', 'A budget alert needs review.'
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER queue_jobs_bound_budget_label_guard
BEFORE INSERT OR UPDATE OF topic, payload ON queue_jobs
FOR EACH ROW EXECUTE FUNCTION redact_bound_budget_job_labels();

COMMIT;
