-- A company-managed organisation (organizations.external_org_id IS NOT NULL)
-- keeps its members in UnlikeOtherAI, not in organization_members, so this
-- guard refused every Personal Assistant such a member put in a room. There,
-- the placing request's own proof stands in for the local row: it is written
-- only after UnlikeOtherAI confirmed the person, and it never changes
-- (preserve_pa_placement_authorizer). Local organisations keep the local row.
CREATE OR REPLACE FUNCTION public.reject_private_agent_binding() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  bound_agent record;
  channel_organization_id uuid;
  channel_system_type "ChannelSystemType";
BEGIN
  SELECT "id", "agent_kind", "organization_id", "owner_user_id", "visibility"
  INTO bound_agent
  FROM "agents"
  WHERE "id" = NEW."agent_id";

  IF NEW."principal_user_id" IS NOT NULL THEN
    SELECT "organization_id", "system_channel_type"
    INTO channel_organization_id, channel_system_type
    FROM "channels"
    WHERE "id" = NEW."channel_id";

    IF NOT FOUND
       OR channel_system_type IS NOT NULL
       OR bound_agent."agent_kind" <> 'personal_assistant'::"AgentKind"
       OR bound_agent."organization_id" IS DISTINCT FROM channel_organization_id
       OR NOT (
         EXISTS (
           SELECT 1
           FROM "organization_members" member
           WHERE member."organization_id" = channel_organization_id
             AND member."user_id" = NEW."principal_user_id"
             AND member."deactivated_at" IS NULL
         )
         OR EXISTS (
           SELECT 1
           FROM "organizations" organization
           JOIN "users" person ON person."id" = NEW."principal_user_id"
           WHERE organization."id" = channel_organization_id
             AND organization."external_org_id" IS NOT NULL
             AND person."uoa_sub" IS NOT NULL
             AND NEW."placement_authorizer" #>> '{actor,actorId}' = person."id"::text
             AND NEW."placement_authorizer" #>> '{tenant,organizationId}' = organization."id"::text
             AND NEW."placement_authorizer" #>> '{actionContext,uoaIdentity,subject}' = person."uoa_sub"
             AND NEW."placement_authorizer" #>> '{actionContext,uoaIdentity,organizationId}'
               = organization."external_org_id"
         )
       ) THEN
      RAISE EXCEPTION 'Personal Assistant presences require a live channel-organization member'
        USING ERRCODE = '23514',
              CONSTRAINT = 'agent_bindings_personal_assistant_presence';
    END IF;
  END IF;

  IF bound_agent."visibility" = 'private'::"AgentVisibility" AND NOT EXISTS (
    SELECT 1
    FROM "channels" channel
    WHERE channel."id" = NEW."channel_id"
      AND channel."organization_id" = bound_agent."organization_id"
      AND channel."type" = 'dm'
      AND channel."visibility" = 'private'
      AND channel."system_channel_type" IS NULL
      AND channel."dm_key" =
        'agent:' || bound_agent."organization_id"::text || ':'
        || bound_agent."owner_user_id"::text || ':' || bound_agent."id"::text
      AND (SELECT count(*) FROM "channel_members" member
           WHERE member."channel_id" = channel."id") = 1
      AND EXISTS (
        SELECT 1
        FROM "channel_members" member
        WHERE member."channel_id" = channel."id"
          AND member."user_id" = bound_agent."owner_user_id"
      )
  ) THEN
    RAISE EXCEPTION 'Private agents can only be bound to their owner home DM'
      USING ERRCODE = '23514',
            CONSTRAINT = 'agent_bindings_private_agent_visibility';
  END IF;

  RETURN NEW;
END;
$$;
