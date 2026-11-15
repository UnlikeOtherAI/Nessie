-- A shared provider account owns contexts from several tenants. The context's
-- own organisation/team/principal boundaries remain authoritative.
ALTER TABLE agent_browsers DROP CONSTRAINT agent_browsers_organization_id_connection_id_fkey;
ALTER TABLE agent_browsers ADD CONSTRAINT agent_browsers_connection_id_fkey
  FOREIGN KEY (connection_id) REFERENCES cloud_browser_connections(id) ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE FUNCTION guard_agent_browser_connection_custody() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE provider_scope "CloudBrowserConnectionScope"; provider_org UUID;
BEGIN
  SELECT scope, organization_id INTO provider_scope, provider_org
    FROM cloud_browser_connections WHERE id = NEW.connection_id FOR SHARE;
  IF NOT FOUND OR NOT COALESCE((
    (provider_scope = 'platform' AND provider_org IS NULL)
    OR provider_org = NEW.organization_id
  ), false) THEN
    RAISE EXCEPTION 'Saved browser connection belongs to another organisation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_browser_connection_custody BEFORE INSERT OR UPDATE OF connection_id, organization_id
  ON agent_browsers FOR EACH ROW EXECUTE FUNCTION guard_agent_browser_connection_custody();

CREATE FUNCTION guard_browser_connection_custody() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.scope IS DISTINCT FROM OLD.scope OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.team_id IS DISTINCT FROM OLD.team_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Browser connection custody cannot be transferred' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER browser_connection_custody BEFORE UPDATE ON cloud_browser_connections
  FOR EACH ROW EXECUTE FUNCTION guard_browser_connection_custody();
