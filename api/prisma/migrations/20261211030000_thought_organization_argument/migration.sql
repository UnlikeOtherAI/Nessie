CREATE OR REPLACE FUNCTION public.thought_requester_has_access(requester_user_id uuid, audience_type public."ThoughtAudienceType", audience_id uuid, organization_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  IF requester_user_id IS NULL OR audience_type IS NULL OR audience_id IS NULL THEN
    RETURN false;
  END IF;

  CASE audience_type
    WHEN 'user' THEN
      RETURN audience_id = requester_user_id;
    WHEN 'channel' THEN
      RETURN EXISTS (
        SELECT 1
        FROM "channel_members" AS cm
        WHERE cm."channel_id" = audience_id
          AND cm."user_id" = requester_user_id
      );
    WHEN 'team' THEN
      RETURN EXISTS (
        SELECT 1
        FROM "team_members" AS tm
        WHERE tm."team_id" = audience_id
          AND tm."user_id" = requester_user_id
      );
    WHEN 'project' THEN
      RETURN EXISTS (
        SELECT 1
        FROM "project_members" AS pm
        WHERE pm."project_id" = audience_id
          AND pm."user_id" = requester_user_id
      );
    WHEN 'organization' THEN
      RETURN audience_id = organization_id
        AND EXISTS (
          SELECT 1
          FROM "organization_members" AS om
          WHERE om."organization_id" = thought_requester_has_access.organization_id
            AND om."user_id" = requester_user_id
        );
    ELSE
      RETURN false;
  END CASE;
END
$$;
