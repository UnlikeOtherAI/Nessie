BEGIN;

-- A product attribution anchor keeps organization-scoped Nessie records tied
-- to the same stable person after UOA membership is removed. It carries no
-- role, activation, profile, or membership state and never grants access.
-- organization_members in a UOA-bound tenant contains human sign-in
-- principals. System-managed agents have no User/OrganizationMember row and
-- local-only humans remain in unbound tenants, so neither gets an invented
-- UOA subject. Ambiguous bound humans stop the upgrade before any writes.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM organization_members AS member
    JOIN organizations AS organization ON organization.id = member.organization_id
    JOIN users AS person ON person.id = member.user_id
    WHERE organization.external_org_id IS NOT NULL
      AND person.uoa_sub IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot establish organization principal anchors: a UOA-bound member has no stable UOA subject';
  END IF;
END $$;

CREATE TABLE organization_principals (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  user_id UUID NOT NULL,
  uoa_sub TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT organization_principals_pkey PRIMARY KEY (id),
  CONSTRAINT organization_principals_org_user_key UNIQUE (organization_id, user_id),
  CONSTRAINT organization_principals_org_uoa_sub_key UNIQUE (organization_id, uoa_sub),
  CONSTRAINT organization_principals_organization_id_fkey
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT organization_principals_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT organization_principals_uoa_subject_not_empty_check
    CHECK (uoa_sub IS NULL OR length(btrim(uoa_sub)) > 0)
);

INSERT INTO organization_principals (organization_id, user_id, uoa_sub, created_at)
SELECT member.organization_id, member.user_id,
       CASE WHEN organization.external_org_id IS NOT NULL THEN person.uoa_sub ELSE NULL END,
       member.created_at
FROM organization_members AS member
JOIN organizations AS organization ON organization.id = member.organization_id
JOIN users AS person ON person.id = member.user_id;

-- These profile fields are nullable in the new local-only user contract. Make
-- the schema change before clearing copied values from bound human identities.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN display_name DROP NOT NULL;

-- The UOA subject is the only durable human identity reference. Do not retain
-- profile values or local credentials copied from a bound principal.
UPDATE users
SET email = NULL,
    display_name = NULL,
    avatar_url = NULL,
    avatar_attachment_id = NULL,
    pronouns = NULL,
    password_hash = NULL
WHERE uoa_sub IS NOT NULL;

CREATE OR REPLACE FUNCTION preserve_organization_principal_binding()
RETURNS TRIGGER AS $$
DECLARE
  organization_external_id TEXT;
  user_subject TEXT;
BEGIN
  IF NEW.organization_id <> OLD.organization_id OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'organization principal attribution keys are immutable';
  END IF;
  IF OLD.uoa_sub IS NOT NULL AND NEW.uoa_sub IS DISTINCT FROM OLD.uoa_sub THEN
    RAISE EXCEPTION 'organization principal UOA subject is immutable';
  END IF;
  SELECT external_org_id INTO organization_external_id
  FROM organizations WHERE id = NEW.organization_id;
  SELECT uoa_sub INTO user_subject FROM users WHERE id = NEW.user_id;
  IF organization_external_id IS NOT NULL AND
     (NEW.uoa_sub IS NULL OR NEW.uoa_sub IS DISTINCT FROM user_subject) THEN
    RAISE EXCEPTION 'UOA-bound organization principal subject must match its user';
  END IF;
  IF organization_external_id IS NULL AND NEW.uoa_sub IS NOT NULL THEN
    RAISE EXCEPTION 'Unbound organization principals cannot retain UOA subjects';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION require_organization_principal_subject()
RETURNS TRIGGER AS $$
DECLARE
  organization_external_id TEXT;
  user_subject TEXT;
BEGIN
  SELECT external_org_id INTO organization_external_id
  FROM organizations WHERE id = NEW.organization_id;
  SELECT uoa_sub INTO user_subject FROM users WHERE id = NEW.user_id;
  IF organization_external_id IS NOT NULL AND
     (NEW.uoa_sub IS NULL OR NEW.uoa_sub IS DISTINCT FROM user_subject) THEN
    RAISE EXCEPTION 'UOA-bound organization principal subject must match its user';
  END IF;
  IF organization_external_id IS NULL AND NEW.uoa_sub IS NOT NULL THEN
    RAISE EXCEPTION 'Unbound organization principals cannot retain UOA subjects';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER organization_principals_require_subject
BEFORE INSERT ON organization_principals
FOR EACH ROW EXECUTE FUNCTION require_organization_principal_subject();

-- A rolling deployment may still run the pre-cutover API briefly. Its
-- membership insert must not create a product row without an attribution
-- anchor; this trigger copies only the stable UOA subject, never membership
-- state. It is removed with the legacy membership table in the contract phase.
CREATE OR REPLACE FUNCTION anchor_organization_member_insert()
RETURNS TRIGGER AS $$
DECLARE
  subject TEXT;
BEGIN
  SELECT person.uoa_sub INTO subject
  FROM users AS person
  JOIN organizations AS organization ON organization.id = NEW.organization_id
  WHERE person.id = NEW.user_id AND organization.external_org_id IS NOT NULL;
  IF EXISTS (SELECT 1 FROM organizations WHERE id = NEW.organization_id AND external_org_id IS NOT NULL)
     AND subject IS NULL THEN
    RAISE EXCEPTION 'UOA-bound organization membership requires a stable UOA subject';
  END IF;
  INSERT INTO organization_principals (organization_id, user_id, uoa_sub)
  VALUES (NEW.organization_id, NEW.user_id, subject)
  ON CONFLICT (organization_id, user_id) DO UPDATE
  SET uoa_sub = EXCLUDED.uoa_sub;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER organization_members_create_attribution_anchor
AFTER INSERT ON organization_members
FOR EACH ROW EXECUTE FUNCTION anchor_organization_member_insert();

CREATE TRIGGER organization_principals_immutable_binding
BEFORE UPDATE OF organization_id, user_id, uoa_sub ON organization_principals
FOR EACH ROW EXECUTE FUNCTION preserve_organization_principal_binding();

CREATE OR REPLACE FUNCTION refuse_organization_binding_without_subjects()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.external_org_id IS NOT NULL AND NEW.external_org_id IS DISTINCT FROM OLD.external_org_id THEN
    RAISE EXCEPTION 'A UOA-bound organization identity is immutable and cannot be changed or unbound';
  END IF;
  IF NEW.external_org_id IS NOT NULL AND OLD.external_org_id IS NULL
     AND EXISTS (
       SELECT 1
       FROM organization_principals AS principal
       JOIN users AS person ON person.id = principal.user_id
       WHERE principal.organization_id = NEW.id
         AND (principal.uoa_sub IS NULL OR principal.uoa_sub IS DISTINCT FROM person.uoa_sub)
     ) THEN
    RAISE EXCEPTION 'Cannot bind organization to UOA while a principal lacks a matching stable UOA subject';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER organizations_require_uoa_principal_subjects
BEFORE UPDATE OF external_org_id ON organizations
FOR EACH ROW EXECUTE FUNCTION refuse_organization_binding_without_subjects();

CREATE OR REPLACE FUNCTION preserve_user_uoa_subject()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.uoa_sub IS NOT NULL AND NEW.uoa_sub IS DISTINCT FROM OLD.uoa_sub THEN
    RAISE EXCEPTION 'A stable UOA subject cannot be changed or removed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_preserve_uoa_subject
BEFORE UPDATE OF uoa_sub ON users
FOR EACH ROW EXECUTE FUNCTION preserve_user_uoa_subject();

COMMIT;
