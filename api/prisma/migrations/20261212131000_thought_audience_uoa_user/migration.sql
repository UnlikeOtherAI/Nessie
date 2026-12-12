-- UOA-bound organizations (organizations.external_org_id IS NOT NULL) do not
-- mirror UOA organization_members rows locally. Keep local organizations
-- gated on organization_members while resolving UOA-linked user audiences so
-- subset checks (e.g. memory_search output audience ('user', requester) against
-- channel/project scopes, or 1-user DM recall of personal 'user' thoughts)
-- evaluate against channel/project membership rather than returning empty.
CREATE OR REPLACE FUNCTION public.thought_audience_member_ids(
  input_audience_type public."ThoughtAudienceType",
  input_audience_id uuid,
  input_organization_id uuid
) RETURNS TABLE(user_id uuid)
    LANGUAGE sql STABLE
    AS $$
  SELECT om."user_id"
  FROM "organization_members" AS om
  WHERE input_audience_type = 'organization'::"ThoughtAudienceType"
    AND input_audience_id = input_organization_id
    AND om."organization_id" = input_organization_id

  UNION

  SELECT pm."user_id"
  FROM "project_members" AS pm
  JOIN "projects" AS p
    ON p."id" = pm."project_id"
  WHERE input_audience_type = 'project'::"ThoughtAudienceType"
    AND pm."project_id" = input_audience_id
    AND p."organization_id" = input_organization_id

  UNION

  SELECT tm."user_id"
  FROM "team_members" AS tm
  JOIN "teams" AS t
    ON t."id" = tm."team_id"
  JOIN "projects" AS p
    ON p."id" = t."project_id"
  WHERE input_audience_type = 'team'::"ThoughtAudienceType"
    AND tm."team_id" = input_audience_id
    AND p."organization_id" = input_organization_id

  UNION

  SELECT cm."user_id"
  FROM "channel_members" AS cm
  JOIN "channels" AS c
    ON c."id" = cm."channel_id"
  WHERE input_audience_type = 'channel'::"ThoughtAudienceType"
    AND cm."channel_id" = input_audience_id
    AND c."organization_id" = input_organization_id

  UNION

  SELECT u."id" AS user_id
  FROM "users" AS u
  WHERE input_audience_type = 'user'::"ThoughtAudienceType"
    AND u."id" = input_audience_id
    AND (
      EXISTS (
        SELECT 1
        FROM "organization_members" AS om
        WHERE om."organization_id" = input_organization_id
          AND om."user_id" = u."id"
      )
      OR EXISTS (
        SELECT 1
        FROM "organizations" AS o
        WHERE o."id" = input_organization_id
          AND o."external_org_id" IS NOT NULL
          AND u."uoa_sub" IS NOT NULL
      )
    );
$$;
