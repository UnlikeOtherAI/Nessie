-- A person's DM with a shared agent (`{org}:{team}:{person}:agent:{agent}`)
-- joins the homes the database holds to exactly the person its key names. No
-- route adds anyone to a DM; this makes that structural, so a reply written
-- there may treat its one member as its whole audience (`soleReaderOfChannel`)
-- the way a private agent's or a global agent's home already does.
--
-- Existing rows are not rewritten: the trigger checks a room when its
-- membership next changes, and the read-time check still demands that the
-- live membership is that person alone.
CREATE OR REPLACE FUNCTION "assert_private_agent_home_members"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  home_channel_id uuid;
  expected_owner_id uuid;
  actual_members integer;
BEGIN
  home_channel_id := COALESCE(NEW."channel_id", OLD."channel_id");
  SELECT (
    CASE
      WHEN "dm_key" LIKE 'agent:%' THEN split_part("dm_key", ':', 3)
      WHEN "dm_key" LIKE 'gagent:%' THEN split_part("dm_key", ':', 4)
      ELSE split_part("dm_key", ':', 3)
    END
  )::uuid
  INTO expected_owner_id
  FROM "channels"
  WHERE "id" = home_channel_id
    AND (
      "dm_key" LIKE 'agent:%'
      OR "dm_key" LIKE 'gagent:%'
      OR (
        "type" = 'dm'
        AND "system_channel_type" IS NULL
        AND "dm_key" ~ '^[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}:agent:[0-9a-f-]{36}$'
      )
    );

  IF expected_owner_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*)
  INTO actual_members
  FROM "channel_members"
  WHERE "channel_id" = home_channel_id;

  IF actual_members <> 1 OR NOT EXISTS (
    SELECT 1
    FROM "channel_members"
    WHERE "channel_id" = home_channel_id
      AND "user_id" = expected_owner_id
  ) THEN
    RAISE EXCEPTION 'An agent home DM must contain exactly its owner'
      USING ERRCODE = '23514',
            CONSTRAINT = 'channel_members_private_agent_home_owner';
  END IF;

  RETURN NULL;
END;
$$;
