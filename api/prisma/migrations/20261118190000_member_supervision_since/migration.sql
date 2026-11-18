-- When each team marked each supervised member (docs/standards/member-supervision.md
-- → "The mark"). The supervisors' read starts there: nothing a member said
-- before the notice was in their conversations is readable by the team's
-- admins, their own Personal Assistant conversation included.
--
-- An entry written before `since` existed is given the time of that team's
-- latest `member.supervision.marked` audit row for the person. A change of age
-- band is audited the same way, so that time is never earlier than the mark it
-- belongs to. With no such row, it is the time the settings row was last
-- written, which is never earlier either. Only entries without `since` change,
-- so running it again changes nothing.
UPDATE "scoped_settings" AS setting
SET "value" = (
  SELECT jsonb_object_agg(team.key, CASE
    WHEN jsonb_typeof(team.value) = 'object' AND NOT (team.value ? 'since') THEN
      team.value || jsonb_build_object('since', to_char(COALESCE(
        (SELECT max(audit."created_at") FROM "audit_logs" AS audit
          WHERE audit."organization_id" = setting."organization_id"
            AND audit."action" = 'member.supervision.marked'
            AND audit."resource_type" = 'member_supervision'
            AND audit."resource_id" = setting."user_id"::text
            AND audit."team_id"::text = team.key),
        setting."updated_at"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    ELSE team.value
  END)
  FROM jsonb_each(setting."value") AS team
)
WHERE setting."key" = 'member.supervision'
  AND setting."scope" = 'user'
  AND jsonb_typeof(setting."value") = 'object'
  AND EXISTS (
    SELECT 1 FROM jsonb_each(setting."value") AS team
    WHERE jsonb_typeof(team.value) = 'object' AND NOT (team.value ? 'since')
  );
