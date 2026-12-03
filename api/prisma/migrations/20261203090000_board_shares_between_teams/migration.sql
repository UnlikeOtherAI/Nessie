ALTER TABLE "resource_shares" ADD COLUMN "member_managed" BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "resource_shares"
  DROP CONSTRAINT "resource_shares_distinct_organizations_chk",
  ADD CONSTRAINT "resource_shares_distinct_teams_chk" CHECK (
    "source_team_id" <> "recipient_team_id"
    AND "source_external_team_id" <> "recipient_external_team_id"
    AND ("scope" = 'board' OR "source_organization_id" <> "recipient_organization_id")
  );

-- Removal clears the board foreign key. End its grants first, in the same transaction.
CREATE FUNCTION end_board_shares() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE resource_shares SET status = 'expired', expired_at = CURRENT_TIMESTAMP,
    revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE board_id = OLD.id AND status IN ('active', 'pending');
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER end_removed_board_shares BEFORE DELETE ON boards
  FOR EACH ROW EXECUTE FUNCTION end_board_shares();
CREATE TRIGGER end_archived_board_shares BEFORE UPDATE OF archived_at ON boards
  FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION end_board_shares();
