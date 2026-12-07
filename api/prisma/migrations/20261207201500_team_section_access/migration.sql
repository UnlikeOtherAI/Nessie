CREATE TABLE "team_section_rules" (
    "team_id" UUID NOT NULL REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "subject" TEXT NOT NULL,
    "section" TEXT NOT NULL CHECK ("section" IN ('comms','finance','projects','dev','admin','search')),
    "allowed" BOOLEAN NOT NULL,
    PRIMARY KEY ("team_id", "subject", "section")
);
