-- PostgreSQL coalesces identical NOTIFY frames within a transaction.
-- A stable timestamp leaves one hint per changed entity/audience in bulk imports.
CREATE OR REPLACE FUNCTION nessie_notify_directory(org uuid, team uuid, resource jsonb, owner_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE audience jsonb;
BEGIN
  IF owner_id IS NOT NULL THEN
    audience := jsonb_build_object('kind','user','organizationId',org,'userId',owner_id)
      || CASE WHEN team IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('teamId',team) END;
  ELSIF team IS NOT NULL THEN
    audience := jsonb_build_object('kind','team','organizationId',org,'teamId',team);
  ELSE
    RETURN;
  END IF;
  PERFORM pg_notify('nessie_realtime', jsonb_build_object(
    'kind','ws','scopes',jsonb_build_array(audience),
    'message',jsonb_build_object('type','event','event','directory.updated',
      'data',resource,'ts',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  )::text);
END $$;


-- The Add channel selector is another projection of the changed mailbox.
CREATE FUNCTION nessie_clients_mailbox_enrollment_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mailbox_ids uuid[]; mailbox_row record;
BEGIN
  mailbox_ids := CASE WHEN TG_OP='INSERT' THEN ARRAY[NEW.mailbox_connection_id]
    WHEN TG_OP='DELETE' THEN ARRAY[OLD.mailbox_connection_id]
    ELSE ARRAY[OLD.mailbox_connection_id,NEW.mailbox_connection_id] END;
  FOR mailbox_row IN SELECT id,organization_id,team_id,owner_user_id FROM mailbox_connections
    WHERE id=ANY(mailbox_ids)
  LOOP
    PERFORM nessie_notify_directory(mailbox_row.organization_id,mailbox_row.team_id,
      jsonb_build_object('kind','connected-mail-account','source','mailbox','id',mailbox_row.id),mailbox_row.owner_user_id);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER clients_mailbox_enrollment_directory_insert_delete AFTER INSERT OR DELETE ON comms_endpoints
FOR EACH ROW EXECUTE FUNCTION nessie_clients_mailbox_enrollment_change();
CREATE TRIGGER clients_mailbox_enrollment_directory_update AFTER UPDATE ON comms_endpoints
FOR EACH ROW WHEN (OLD.mailbox_connection_id IS DISTINCT FROM NEW.mailbox_connection_id)
EXECUTE FUNCTION nessie_clients_mailbox_enrollment_change();
