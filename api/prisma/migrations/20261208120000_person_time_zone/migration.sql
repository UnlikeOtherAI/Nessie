-- A person's time zone is kept on its own (`clock.timeZone`, docs/standards/person-settings.md
-- → "Time zone"), and their working hours are wall-clock times in it. Working
-- hours used to carry a zone of their own; that zone becomes the person's time
-- zone where they have none yet.
--
-- Copy only. The hours keep their zone, so a reader from before this release
-- still parses every row, and a zone Postgres does not know is left where it
-- is rather than copied or lost. A later release drops the old field once
-- nothing reads it. The reverse is in person-settings.md → "Rolling back".
-- No schema change: both are rows of the scoped settings store.

INSERT INTO "scoped_settings"
  ("id", "organization_id", "scope", "user_id", "key", "value", "locked", "updated_by_user_id", "created_at", "updated_at")
SELECT gen_random_uuid(), hours."organization_id", 'user'::"SettingScope", hours."user_id", 'clock.timeZone',
  jsonb_build_object('timeZone', hours."value"->>'timeZone'), false, hours."user_id", NOW(), NOW()
FROM "scoped_settings" hours
WHERE hours."scope" = 'user'::"SettingScope"
  AND hours."key" = 'person.workingHours'
  AND jsonb_typeof(hours."value") = 'object'
  AND jsonb_typeof(hours."value"->'timeZone') = 'string'
  AND EXISTS (SELECT 1 FROM pg_timezone_names known WHERE known."name" = hours."value"->>'timeZone')
  AND NOT EXISTS (
    SELECT 1 FROM "scoped_settings" zone
    WHERE zone."scope" = 'user'::"SettingScope"
      AND zone."organization_id" = hours."organization_id"
      AND zone."user_id" = hours."user_id"
      AND zone."key" = 'clock.timeZone'
  );
