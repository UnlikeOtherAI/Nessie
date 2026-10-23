-- Metadata hints share the existing team/user WebSocket lane. PostgreSQL queues
-- NOTIFY until commit, so every writer (HTTP, worker, import) has the same contract.
-- No names, credentials, or provider data leave the owning row here.
CREATE FUNCTION nessie_notify_directory(org uuid, team uuid, resource jsonb, owner_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE audience jsonb;
BEGIN
  IF owner_id IS NOT NULL THEN
    audience := jsonb_build_object('kind','user','organizationId',org,'userId',owner_id);
  ELSIF team IS NOT NULL THEN
    audience := jsonb_build_object('kind','team','organizationId',org,'teamId',team);
  ELSE
    RETURN;
  END IF;
  PERFORM pg_notify('nessie_realtime', jsonb_build_object(
    'kind','ws','scopes',jsonb_build_array(audience),
    'message',jsonb_build_object('type','event','event','directory.updated',
      'data',resource,'ts',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  )::text);
END $$;

CREATE FUNCTION nessie_clients_directory_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb; kind text; resource jsonb; owner_id uuid;
BEGIN
  row_data := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  old_data := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  kind := TG_ARGV[0];
  resource := jsonb_build_object('kind',kind,'id',row_data->>'id');
  IF kind = 'connected-mail-account' THEN
    resource := resource || jsonb_build_object('source',TG_ARGV[1]);
    owner_id := (row_data->>'owner_user_id')::uuid;
  END IF;
  PERFORM nessie_notify_directory((row_data->>'organization_id')::uuid,
    (row_data->>'team_id')::uuid,resource,owner_id);
  -- Ownership/team transfer must also retire the previous reader's cached row.
  IF TG_OP = 'UPDATE' AND (old_data->>'team_id' IS DISTINCT FROM row_data->>'team_id'
    OR old_data->>'owner_user_id' IS DISTINCT FROM row_data->>'owner_user_id') THEN
    PERFORM nessie_notify_directory((old_data->>'organization_id')::uuid,
      (old_data->>'team_id')::uuid,resource,(old_data->>'owner_user_id')::uuid);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER clients_list_directory_insert_delete AFTER INSERT OR DELETE ON comms_contact_lists
FOR EACH ROW EXECUTE FUNCTION nessie_clients_directory_change('contact-list');
CREATE TRIGGER clients_list_directory_update AFTER UPDATE ON comms_contact_lists
FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.team_id IS DISTINCT FROM NEW.team_id)
EXECUTE FUNCTION nessie_clients_directory_change('contact-list');
CREATE TRIGGER clients_endpoint_directory_insert_delete AFTER INSERT OR DELETE ON comms_endpoints
FOR EACH ROW EXECUTE FUNCTION nessie_clients_directory_change('comms-endpoint');
CREATE TRIGGER clients_endpoint_directory_update AFTER UPDATE ON comms_endpoints
FOR EACH ROW WHEN ((OLD.label,OLD.address,OLD.status,OLD.team_id,OLD.sender_activated_at,OLD.room_channel_id)
  IS DISTINCT FROM (NEW.label,NEW.address,NEW.status,NEW.team_id,NEW.sender_activated_at,NEW.room_channel_id))
EXECUTE FUNCTION nessie_clients_directory_change('comms-endpoint');
CREATE TRIGGER clients_mailbox_directory_insert_delete AFTER INSERT OR DELETE ON mailbox_connections
FOR EACH ROW EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','mailbox');
CREATE TRIGGER clients_mailbox_directory_update AFTER UPDATE ON mailbox_connections
FOR EACH ROW WHEN ((OLD.label,OLD.address,OLD.status,OLD.team_id,OLD.owner_user_id)
  IS DISTINCT FROM (NEW.label,NEW.address,NEW.status,NEW.team_id,NEW.owner_user_id))
EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','mailbox');
CREATE TRIGGER clients_google_directory_insert_delete AFTER INSERT OR DELETE ON comms_connections
FOR EACH ROW EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','gmail');
CREATE TRIGGER clients_google_directory_update AFTER UPDATE ON comms_connections
FOR EACH ROW WHEN ((OLD.external_user_id,OLD.status,OLD.team_id,OLD.owner_user_id,OLD.disabled_capabilities,OLD.granted_scopes)
 IS DISTINCT FROM (NEW.external_user_id,NEW.status,NEW.team_id,NEW.owner_user_id,NEW.disabled_capabilities,NEW.granted_scopes))
EXECUTE FUNCTION nessie_clients_directory_change('connected-mail-account','gmail');
CREATE TRIGGER clients_crm_directory_change AFTER INSERT OR UPDATE OR DELETE ON comms_crm_authorities
FOR EACH ROW EXECUTE FUNCTION nessie_clients_directory_change('crm-stages');

-- List membership counts share the same row presenter. Imports, public forms
-- and campaign tools use this table without going through the browser route.
CREATE FUNCTION nessie_clients_list_members_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected uuid; list_row record;
BEGIN
  affected := CASE WHEN TG_OP = 'DELETE' THEN OLD.list_id ELSE NEW.list_id END;
  SELECT id,organization_id,team_id INTO list_row FROM comms_contact_lists WHERE id=affected;
  IF FOUND THEN
    PERFORM nessie_notify_directory(list_row.organization_id,list_row.team_id,
      jsonb_build_object('kind','contact-list','id',list_row.id));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER clients_list_members_directory_change AFTER INSERT OR DELETE ON comms_contact_list_members
FOR EACH ROW EXECUTE FUNCTION nessie_clients_list_members_change();
