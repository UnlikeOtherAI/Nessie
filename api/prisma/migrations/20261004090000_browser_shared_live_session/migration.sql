-- Several owners share one live browser, each in its own tabs. Spec:
-- docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md, step 4.
--
-- The live browser (the provider session) becomes its own record,
-- `cloud_browsers`: the claim on a login store, release and the reaper,
-- capacity, usage minutes, the sign-in flag and the connect capability are
-- counted there, once per browser. `cloud_browser_sessions` becomes one
-- owner's use of it — a run's agent, or a person's direct use — with its
-- thread, its tabs, its control lease and its origin gate.
--
-- Greenfield: live rows are dropped, not migrated.
DELETE FROM "cloud_browser_sessions";

CREATE TABLE "cloud_browsers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "agent_browser_id" UUID,
    "session_kind" "CloudBrowserSessionKind" NOT NULL,
    "browserbase_session_id" TEXT,
    "status" "CloudBrowserSessionStatus" NOT NULL DEFAULT 'allocating',
    "authenticated" BOOLEAN NOT NULL DEFAULT false,
    "connect_capability_ciphertext" TEXT,
    "requested_by_user_id" UUID,
    "viewport_width" INTEGER,
    "viewport_height" INTEGER,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    "released_by" TEXT,
    "last_error" TEXT,
    "interaction_transport" "CloudBrowserInteractionTransport" NOT NULL DEFAULT 'legacy',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cloud_browsers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "cloud_browsers_organization_id_status_idx" ON "cloud_browsers"("organization_id", "status");
CREATE INDEX "cloud_browsers_connection_id_started_at_idx" ON "cloud_browsers"("connection_id", "started_at");

ALTER TABLE "cloud_browsers" ADD CONSTRAINT "cloud_browsers_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cloud_browsers" ADD CONSTRAINT "cloud_browsers_connection_id_fkey"
  FOREIGN KEY ("connection_id") REFERENCES "cloud_browser_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cloud_browsers" ADD CONSTRAINT "cloud_browsers_agent_browser_id_fkey"
  FOREIGN KEY ("agent_browser_id") REFERENCES "agent_browsers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A partial viewport makes remote pointer mapping unsafe.
ALTER TABLE "cloud_browsers" ADD CONSTRAINT "cloud_browsers_viewport_chk" CHECK (
  ("viewport_width" IS NULL) = ("viewport_height" IS NULL)
  AND ("viewport_width" IS NULL OR (
    "viewport_width" BETWEEN 320 AND 3840
    AND "viewport_height" BETWEEN 320 AND 2160
  ))
);

-- One live browser per login store, `releasing` and `unknown` included: an
-- uncertain provider stop keeps the store claimed until the reaper confirms it.
CREATE UNIQUE INDEX "cloud_browsers_live_agent_browser_key"
  ON "cloud_browsers"("agent_browser_id")
  WHERE "agent_browser_id" IS NOT NULL
    AND "status" IN (
      'allocating'::"CloudBrowserSessionStatus",
      'active'::"CloudBrowserSessionStatus",
      'releasing'::"CloudBrowserSessionStatus",
      'unknown'::"CloudBrowserSessionStatus"
    );

CREATE INDEX "cloud_browsers_live_expiry_idx"
  ON "cloud_browsers"("expires_at")
  WHERE "status" IN (
    'allocating'::"CloudBrowserSessionStatus",
    'active'::"CloudBrowserSessionStatus",
    'releasing'::"CloudBrowserSessionStatus",
    'unknown'::"CloudBrowserSessionStatus"
  );

-- The owner keeps what is its own; the rest moved to its browser. Dropping a
-- column drops its foreign key and the indexes over it, the old per-store
-- claim among them.
ALTER TABLE "cloud_browser_sessions" DROP CONSTRAINT "cloud_browser_sessions_viewport_chk";
ALTER TABLE "cloud_browser_sessions"
  DROP COLUMN "connection_id",
  DROP COLUMN "agent_browser_id",
  DROP COLUMN "browserbase_session_id",
  DROP COLUMN "authenticated",
  DROP COLUMN "connect_capability_ciphertext",
  DROP COLUMN "viewport_width",
  DROP COLUMN "viewport_height",
  DROP COLUMN "interaction_transport",
  ADD COLUMN "browser_id" UUID NOT NULL;

CREATE INDEX "cloud_browser_sessions_browser_id_status_idx" ON "cloud_browser_sessions"("browser_id", "status");
ALTER TABLE "cloud_browser_sessions" ADD CONSTRAINT "cloud_browser_sessions_browser_id_fkey"
  FOREIGN KEY ("browser_id") REFERENCES "cloud_browsers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One live use of a browser per agent, and one per person's direct use: an
-- agent's saved tabs are one set per store, so two of its runs in one browser
-- would overwrite each other's.
CREATE UNIQUE INDEX "cloud_browser_sessions_live_browser_agent_key"
  ON "cloud_browser_sessions"("browser_id", "agent_id")
  WHERE "agent_id" IS NOT NULL
    AND "status" IN (
      'allocating'::"CloudBrowserSessionStatus",
      'active'::"CloudBrowserSessionStatus",
      'releasing'::"CloudBrowserSessionStatus",
      'unknown'::"CloudBrowserSessionStatus"
    );

CREATE UNIQUE INDEX "cloud_browser_sessions_live_browser_person_key"
  ON "cloud_browser_sessions"("browser_id", "requested_by_user_id")
  WHERE "agent_id" IS NULL
    AND "status" IN (
      'allocating'::"CloudBrowserSessionStatus",
      'active'::"CloudBrowserSessionStatus",
      'releasing'::"CloudBrowserSessionStatus",
      'unknown'::"CloudBrowserSessionStatus"
    );
