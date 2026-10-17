BEGIN;

-- OrganizationMember remains a local-install membership table. UOA-bound
-- human attribution is the immutable OrganizationPrincipal reference.
CREATE FUNCTION executor_user_attributed_to_organization(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  organization_external_id text;
BEGIN
  SELECT external_org_id INTO organization_external_id
  FROM organizations
  WHERE id = p_organization_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF organization_external_id IS NULL THEN
    RETURN EXISTS (
      SELECT 1 FROM organization_members
      WHERE organization_id = p_organization_id AND user_id = p_user_id
    );
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM organization_principals AS principal
    JOIN users AS person ON person.id = principal.user_id
    WHERE principal.organization_id = p_organization_id
      AND principal.user_id = p_user_id
      AND principal.uoa_sub IS NOT NULL
      AND principal.uoa_sub = person.uoa_sub
  );
END;
$$;

CREATE OR REPLACE FUNCTION assert_executor_private_assignment() RETURNS trigger AS $$
DECLARE
  executor_scope "ExecutorScopeKind";
  executor_organization_id UUID;
BEGIN
  SELECT "scope_kind", "organization_id"
  INTO executor_scope, executor_organization_id
  FROM "executors"
  WHERE "id" = NEW."executor_id";

  IF NOT FOUND OR executor_scope <> 'private' THEN
    RAISE EXCEPTION 'private assignment requires a private executor';
  END IF;

  IF NEW."principal_kind" = 'user' THEN
    IF NOT executor_user_attributed_to_organization(
      executor_organization_id, NEW."user_id") THEN
      RAISE EXCEPTION 'private executor user must belong to its organization';
    END IF;
  ELSE
    PERFORM 1
    FROM "agents"
    WHERE "id" = NEW."agent_id"
      AND "organization_id" = executor_organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'private executor agent must belong to its organization';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION assert_executor_operation_grant_tenant() RETURNS trigger AS $$
DECLARE
  executor_organization_id UUID;
BEGIN
  SELECT "organization_id"
  INTO executor_organization_id
  FROM "executors"
  WHERE "id" = NEW."executor_id";

  IF NOT FOUND THEN
    RAISE EXCEPTION 'executor operation grant requires an executor';
  END IF;

  PERFORM 1
  FROM "agents"
  WHERE "id" = NEW."agent_id"
    AND "organization_id" = executor_organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'executor operation grant agent must belong to the executor organization';
  END IF;

  IF NOT executor_user_attributed_to_organization(
    executor_organization_id, NEW."updated_by_user_id") THEN
    RAISE EXCEPTION 'executor operation grants must be changed by an organization user';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
