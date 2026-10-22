-- UOA-owned membership cannot be mirrored in organization_members. Local organisations
-- still have an authoritative membership row, so retain the former composite FK's
-- cross-tenant owner guarantee after the principal-reference migration removed it.
CREATE FUNCTION enforce_agent_local_owner() RETURNS trigger AS $$
DECLARE
  external_org_id text;
BEGIN
  IF NEW.owner_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT o.external_org_id INTO external_org_id
  FROM organizations AS o WHERE o.id = NEW.organization_id;

  IF external_org_id IS NULL THEN
    -- Serialize against removal of this seat, as the former FK did.
    PERFORM 1 FROM organization_members AS m
    WHERE m.organization_id = NEW.organization_id AND m.user_id = NEW.owner_user_id
    FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Agent owner must belong to the local organization'
        USING ERRCODE = '23503', CONSTRAINT = 'agents_local_owner_member_fkey';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agents_local_owner_guard
  BEFORE INSERT OR UPDATE OF organization_id, owner_user_id ON agents
  FOR EACH ROW EXECUTE FUNCTION enforce_agent_local_owner();

-- The old FK also blocked deleting the last local owner seat while an agent
-- still referenced it. Check at commit so organisation deletion can remove
-- its agents and members in either cascade order.
CREATE FUNCTION enforce_agent_local_owner_member_removal() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM organizations AS o
    WHERE o.id = OLD.organization_id AND o.external_org_id IS NULL
  ) AND EXISTS (
    SELECT 1 FROM agents AS a
    WHERE a.organization_id = OLD.organization_id AND a.owner_user_id = OLD.user_id
  ) AND NOT EXISTS (
    SELECT 1 FROM organization_members AS m
    WHERE m.organization_id = OLD.organization_id AND m.user_id = OLD.user_id
  ) THEN
    RAISE EXCEPTION 'Local agent owner membership is still referenced'
      USING ERRCODE = '23503', CONSTRAINT = 'agents_local_owner_member_fkey';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER agents_local_owner_member_removal_guard
  AFTER DELETE OR UPDATE OF organization_id, user_id ON organization_members
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION enforce_agent_local_owner_member_removal();
