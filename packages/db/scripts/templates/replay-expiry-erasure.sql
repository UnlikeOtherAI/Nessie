DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_replay_erasure_owner') THEN
  CREATE ROLE nessie_replay_erasure_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_replay_erasure_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe fixed replay erasure owner'; END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_replay_erasure_owner;
GRANT EXECUTE ON FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean),
 security.dispatch_maintenance_receipt(),security.dispatch_maintenance_finish(),
 security.dispatch_replay_tick_live(security.sweep_claim_receipts),security.current_control()
 TO nessie_replay_erasure_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,created_at,expires_at,delivery_kind,replayable),DELETE
 ON public.realtime_events TO nessie_replay_erasure_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,created_at),DELETE
 ON public.thread_stream_events TO nessie_replay_erasure_owner;

CREATE FUNCTION security.replay_erasure_row_permitted(target_table text,row_id text,org uuid,team uuid,
 created timestamptz,expires timestamptz,delivery_kind text,replayable boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $row$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt(); control jsonb:=security.current_control();
BEGIN
 IF control->>'operation' IS DISTINCT FROM 'dispatch_delete_claimed_expired_event' OR receipt.id IS NULL
  OR NOT security.dispatch_replay_tick_live(receipt) OR receipt.target_table IS DISTINCT FROM target_table
  OR receipt.target_key IS DISTINCT FROM row_id OR receipt.organization_id IS DISTINCT FROM org
  OR receipt.team_id IS DISTINCT FROM team THEN RETURN false; END IF;
 IF target_table='realtime_events' AND receipt.source_variant='primary' THEN
  RETURN (expires IS NOT NULL AND expires<=clock_timestamp()
    OR expires IS NULL AND created<=clock_timestamp()-interval '24 hours')
   AND receipt.target_revision=encode(public.digest(jsonb_build_object('created_at',created,'delivery_kind',delivery_kind,
    'expires_at',expires,'id',row_id::bigint,'isolation_state','active','organization_id',org,
    'replayable',replayable,'team_id',team)::text,'sha256'),'hex');
 ELSIF target_table='thread_stream_events' AND receipt.source_variant='thread_stream_event' THEN
  RETURN created<=clock_timestamp()-interval '24 hours'
   AND receipt.target_revision=encode(public.digest(jsonb_build_object('created_at',created,'id',row_id::bigint,
    'isolation_state','active','organization_id',org,'team_id',team)::text,'sha256'),'hex');
 END IF;
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN false;
END $row$;
ALTER FUNCTION security.replay_erasure_row_permitted(text,text,uuid,uuid,timestamptz,timestamptz,text,boolean)
 OWNER TO nessie_replay_erasure_owner;
REVOKE ALL ON FUNCTION security.replay_erasure_row_permitted(text,text,uuid,uuid,timestamptz,timestamptz,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.replay_erasure_row_permitted(text,text,uuid,uuid,timestamptz,timestamptz,text,boolean)
 TO nessie_dispatch_broker_owner;
CREATE POLICY original_replay_erasure ON public.realtime_events TO nessie_replay_erasure_owner
 USING(isolation_state='active' AND security.replay_erasure_row_permitted('realtime_events',id::text,
  organization_id,team_id,created_at,expires_at,delivery_kind,replayable));
CREATE POLICY original_replay_erasure ON public.thread_stream_events TO nessie_replay_erasure_owner
 USING(isolation_state='active' AND security.replay_erasure_row_permitted('thread_stream_events',id::text,
  organization_id,team_id,created_at,NULL,NULL,NULL));

ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb)
 RENAME TO dispatch_maintenance_write_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_maintenance_write_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_maintenance_write_permitted' AND object_kind='function'
  AND signature='25 25 3802 3802';
CREATE FUNCTION security.dispatch_maintenance_write_permitted(target_table text,verb text,old_row jsonb,new_row jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
BEGIN
 IF target_table IN ('realtime_events','thread_stream_events')
  AND security.current_control()->>'operation'='dispatch_delete_claimed_expired_event' THEN
  RETURN verb='delete' AND old_row->>'isolation_state'='active'
   AND security.replay_erasure_row_permitted(target_table,old_row->>'id',(old_row->>'organization_id')::uuid,
    (old_row->>'team_id')::uuid,(old_row->>'created_at')::timestamptz,(old_row->>'expires_at')::timestamptz,
    old_row->>'delivery_kind',(old_row->>'replayable')::boolean);
 END IF;
 RETURN security.dispatch_maintenance_write_before_replay(target_table,verb,old_row,new_row);
END $write$;
ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;

CREATE FUNCTION security.dispatch_delete_claimed_expired_event(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $delete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_delete_claimed_expired_event','realtime_replay_prune'); changed boolean;
BEGIN
 IF NOT security.dispatch_replay_tick_live(receipt) THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 IF receipt.target_table='realtime_events' AND receipt.source_variant='primary' THEN
  DELETE FROM public.realtime_events WHERE id=receipt.target_key::bigint
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
 ELSIF receipt.target_table='thread_stream_events' AND receipt.source_variant='thread_stream_event' THEN
  DELETE FROM public.thread_stream_events WHERE id=receipt.target_key::bigint
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
 ELSE RAISE EXCEPTION 'Uncompiled replay lane' USING ERRCODE='42501'; END IF;
 changed:=FOUND;
 -- A row-lock wait can outlive a tick or source without changing the row. The
 -- post-delete check is in this same transaction, so expiry rolls deletion back.
 IF NOT security.dispatch_replay_tick_live(receipt) THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('changed',changed);
END $delete$;
ALTER FUNCTION security.dispatch_delete_claimed_expired_event(jsonb) OWNER TO nessie_replay_erasure_owner;
REVOKE ALL ON FUNCTION security.dispatch_delete_claimed_expired_event(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_delete_claimed_expired_event(jsonb) TO nessie_dispatch_control;
