CREATE TABLE "team_custom_domains" (
    "team_id" UUID PRIMARY KEY REFERENCES "teams"("id") ON DELETE CASCADE,
    "hostname" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "active_hostname" TEXT UNIQUE,
    "active_challenge" TEXT,
    CHECK (("active_hostname" IS NULL) = ("active_challenge" IS NULL))
);
