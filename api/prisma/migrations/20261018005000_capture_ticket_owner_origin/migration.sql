ALTER TABLE "agent_ticket_work" ADD COLUMN "owner_origin" JSONB;

CREATE FUNCTION preserve_ticket_work_owner_origin() RETURNS trigger AS $$
BEGIN
  IF NEW.owner_origin IS DISTINCT FROM OLD.owner_origin THEN
    RAISE EXCEPTION 'Ticket work owner origin is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ticket_work_owner_origin_immutable
BEFORE UPDATE ON "agent_ticket_work"
FOR EACH ROW EXECUTE FUNCTION preserve_ticket_work_owner_origin();
