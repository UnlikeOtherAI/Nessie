-- A person's time zone is held once (`clock.timeZone`, docs/standards/person-settings.md
-- → "Time zone"), and their working hours are wall-clock times in it. Working
-- hours used to carry a zone of their own; that zone becomes the person's time
-- zone where they have none yet, and leaves the hours, so the two cannot drift.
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
  AND length(hours."value"->>'timeZone') BETWEEN 1 AND 100
  AND NOT EXISTS (
    SELECT 1 FROM "scoped_settings" zone
    WHERE zone."scope" = 'user'::"SettingScope"
      AND zone."organization_id" = hours."organization_id"
      AND zone."user_id" = hours."user_id"
      AND zone."key" = 'clock.timeZone'
  );

UPDATE "scoped_settings"
SET "value" = "value" - 'timeZone', "updated_at" = NOW()
WHERE "key" = 'person.workingHours'
  AND jsonb_typeof("value") = 'object'
  AND "value" ? 'timeZone';
