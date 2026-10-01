-- Permanent route tombstones prevent an old SID recreating a deleted web UUID.
CREATE TABLE security.notification_route_tombstones (
 endpoint_kind text NOT NULL,route_digest text NOT NULL,push_generation bigint NOT NULL,
 PRIMARY KEY(endpoint_kind,route_digest),CHECK(endpoint_kind IN ('native','web')),
 CHECK(route_digest~'^[0-9a-f]{64}$'),CHECK(push_generation>0)
);
CREATE TABLE security.notification_endpoint_routes (
 endpoint_kind text NOT NULL,endpoint_id uuid NOT NULL,route_digest text NOT NULL,
 organization_id uuid NOT NULL,team_id uuid NOT NULL,user_id uuid NOT NULL,
 session_id uuid NOT NULL,scope_generation bigint NOT NULL,push_generation bigint NOT NULL,
 PRIMARY KEY(endpoint_kind,endpoint_id),CHECK(endpoint_kind IN ('native','web')),
 CHECK(route_digest~'^[0-9a-f]{64}$'),CHECK(push_generation>0)
);
-- @ROUTE_TABLES@

CREATE FUNCTION security.notification_endpoint_route(kind text,target uuid,org uuid,actor uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $route$
DECLARE result text;
BEGIN
 IF kind='native' THEN
  SELECT encode(public.digest('native:'||d.token,'sha256'),'hex') INTO result FROM public.device_tokens d
   WHERE d.id=target AND d.organization_id=org AND d.user_id=actor FOR UPDATE;
 ELSIF kind='web' THEN
  SELECT encode(public.digest(jsonb_build_array('web',org,actor,w.endpoint)::text,'sha256'),'hex') INTO result
   FROM public.web_push_subscriptions w WHERE w.id=target AND w.organization_id=org AND w.user_id=actor FOR UPDATE;
 ELSE RAISE EXCEPTION 'Original endpoint kind refused' USING ERRCODE='42501'; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'An actual own endpoint is required' USING ERRCODE='42501'; END IF;
 RETURN result;
END $route$;
ALTER FUNCTION security.notification_endpoint_route(text,uuid,uuid,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_endpoint_route(text,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.notification_bind_route(kind text,target uuid,c jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $bind$
DECLARE route text;issued bigint;tombstone bigint;current_generation bigint;
BEGIN
 issued:=security.original_session_push_generation();
 route:=security.notification_endpoint_route(kind,target,(c->>'organizationId')::uuid,(c->>'principalId')::uuid);
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-route:'||kind||':'||route,0));
 SELECT x.push_generation INTO tombstone FROM security.notification_route_tombstones x
  WHERE x.endpoint_kind=kind AND x.route_digest=route FOR SHARE;
 SELECT x.push_generation INTO current_generation FROM security.notification_endpoint_routes x
  WHERE x.endpoint_kind=kind AND x.route_digest=route ORDER BY x.push_generation DESC LIMIT 1 FOR UPDATE;
 IF issued<=COALESCE(tombstone,0) OR issued<COALESCE(current_generation,0)
  OR (kind='native' AND NOT EXISTS(SELECT 1 FROM public.device_tokens d
  WHERE d.id=target AND d.organization_id::text=c->>'organizationId' AND d.user_id::text=c->>'principalId'
   AND d.inactive_at IS NULL AND d.registration_version=issued)) THEN
  RAISE EXCEPTION 'Original endpoint issuance is stale' USING ERRCODE='42501'; END IF;
 INSERT INTO security.notification_endpoint_routes(endpoint_kind,endpoint_id,route_digest,organization_id,team_id,
  user_id,session_id,scope_generation,push_generation) VALUES(kind,target,route,(c->>'organizationId')::uuid,
  (c->>'teamId')::uuid,(c->>'principalId')::uuid,(c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,issued)
 ON CONFLICT(endpoint_kind,endpoint_id) DO UPDATE SET route_digest=EXCLUDED.route_digest,
  organization_id=EXCLUDED.organization_id,team_id=EXCLUDED.team_id,user_id=EXCLUDED.user_id,
  session_id=EXCLUDED.session_id,scope_generation=EXCLUDED.scope_generation,push_generation=EXCLUDED.push_generation;
 RETURN route;
END $bind$;
ALTER FUNCTION security.notification_bind_route(text,uuid,jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_bind_route(text,uuid,jsonb) FROM PUBLIC;
