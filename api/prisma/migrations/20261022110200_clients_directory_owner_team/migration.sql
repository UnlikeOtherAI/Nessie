-- Owner-bound accounts additionally require the selected team, when bound.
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
      'data',resource,'ts',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  )::text);
END $$;


-- The authority is replaceable; its selected-team configuration key is stable.
CREATE OR REPLACE FUNCTION nessie_clients_directory_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb; kind text; resource jsonb; owner_id uuid;
BEGIN
  row_data := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  old_data := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  kind := TG_ARGV[0];
  resource := jsonb_build_object('kind',kind,'id',CASE WHEN kind='crm-stages' THEN row_data->>'team_id' ELSE row_data->>'id' END);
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

