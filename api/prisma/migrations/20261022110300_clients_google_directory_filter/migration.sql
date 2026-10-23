-- Slack and Microsoft connection metadata do not appear in the mail menu.
DROP TRIGGER clients_google_directory_insert_delete ON comms_connections;
DROP TRIGGER clients_google_directory_update ON comms_connections;
CREATE TRIGGER clients_google_directory_insert AFTER INSERT ON comms_connections
FOR EACH ROW WHEN (NEW.provider = 'google')
EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','gmail');
CREATE TRIGGER clients_google_directory_delete AFTER DELETE ON comms_connections
FOR EACH ROW WHEN (OLD.provider = 'google')
EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','gmail');
CREATE TRIGGER clients_google_directory_update AFTER UPDATE ON comms_connections
FOR EACH ROW WHEN ((OLD.provider = 'google' OR NEW.provider = 'google') AND
  (OLD.provider,OLD.external_user_id,OLD.status,OLD.team_id,OLD.owner_user_id,OLD.disabled_capabilities,OLD.granted_scopes)
 IS DISTINCT FROM
  (NEW.provider,NEW.external_user_id,NEW.status,NEW.team_id,NEW.owner_user_id,NEW.disabled_capabilities,NEW.granted_scopes))
EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','gmail');
