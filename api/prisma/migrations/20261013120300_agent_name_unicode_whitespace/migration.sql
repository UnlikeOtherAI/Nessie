-- One canonical key for every ordinary name writer, including direct imports.
-- Normalize before trimming so compatibility spaces cannot evade uniqueness.
CREATE FUNCTION nessie_agent_name_key(value TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT lower(btrim(normalize(value, NFKC),
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004'
    || U&'\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
$$;
DO $$ DECLARE conflicts TEXT; BEGIN
  SELECT string_agg(grouped.ids, '; ') INTO conflicts FROM (
    SELECT string_agg("id"::text, ', ' ORDER BY "id") AS ids FROM "agents"
    WHERE "deleted_at" IS NULL AND "parent_agent_id" IS NULL
      AND NOT "system_managed" AND "team_id" IS NOT NULL
    GROUP BY "team_id", nessie_agent_name_key("name") HAVING count(*) > 1
  ) grouped;
  IF conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Unicode agent name collisions require explicit remediation (agent ids): %', conflicts;
  END IF;
END $$;
DROP INDEX "agents_team_normalized_name_key";
CREATE UNIQUE INDEX "agents_team_normalized_name_key" ON "agents"
  ("team_id", nessie_agent_name_key("name"))
  WHERE "deleted_at" IS NULL AND "parent_agent_id" IS NULL AND NOT "system_managed";
