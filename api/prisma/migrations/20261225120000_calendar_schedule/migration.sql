-- Planning days and shifts on the calendars kept in Nessie
-- (docs/standards/nessie-calendars.md): an event may be a shift, a journey or
-- a block of a person's own time, linked to a project, a ticket, a customer, a
-- place, a crew and the vehicles and equipment it takes.

ALTER TYPE "UserAlertKind" ADD VALUE 'calendar_shift';

CREATE TYPE "NessieCalendarEventKind" AS ENUM ('event', 'shift', 'journey', 'block');
CREATE TYPE "NessieCalendarAnswer" AS ENUM ('accepted', 'declined');
CREATE TYPE "NessieCalendarBookableKind" AS ENUM ('vehicle', 'equipment', 'room');

ALTER TABLE "nessie_calendars"
  ADD COLUMN "schedule" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "keeps_time" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "planners_only" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "planner_user_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- One calendar for shifts in a team, whoever makes the first shift at the same moment.
CREATE UNIQUE INDEX "nessie_calendars_one_schedule" ON "nessie_calendars"("team_id") WHERE "schedule";

CREATE TABLE "nessie_calendar_places" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nessie_calendar_places_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "nessie_calendar_crews" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "colour" TEXT,
    "member_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "lead_user_id" UUID,
    "place_id" UUID,
    "bookable_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "notes" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nessie_calendar_crews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "nessie_calendar_bookables" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "kind" "NessieCalendarBookableKind" NOT NULL,
    "name" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "seats" INTEGER,
    "notes" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nessie_calendar_bookables_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "nessie_calendar_events"
  ADD COLUMN "kind" "NessieCalendarEventKind" NOT NULL DEFAULT 'event',
  ADD COLUMN "draft" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "lead_user_id" UUID,
  ADD COLUMN "headcount" INTEGER,
  ADD COLUMN "break_minutes" INTEGER,
  ADD COLUMN "project_id" UUID,
  ADD COLUMN "task_id" UUID,
  ADD COLUMN "client_key" TEXT,
  ADD COLUMN "place_id" UUID,
  ADD COLUMN "from_place_id" UUID,
  ADD COLUMN "from_location" TEXT,
  ADD COLUMN "crew_id" UUID,
  ADD COLUMN "bookable_ids" UUID[] DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "distance_km" DOUBLE PRECISION,
  ADD COLUMN "shift_id" UUID,
  ADD COLUMN "leg" TEXT,
  ADD COLUMN "series_id" UUID,
  ADD COLUMN "repeat" JSONB,
  ADD COLUMN "series_day" TEXT,
  ADD COLUMN "published_at" TIMESTAMP(3),
  ADD COLUMN "updated_by_user_id" UUID,
  -- A journey beside a shift says which way it goes; one on its own has neither.
  ADD CONSTRAINT "nessie_calendar_events_leg_chk"
    CHECK (("shift_id" IS NULL AND "leg" IS NULL) OR ("shift_id" IS NOT NULL AND "leg" IN ('there', 'back')));

CREATE TABLE "nessie_calendar_event_answers" (
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "answer" "NessieCalendarAnswer",
    "note" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nessie_calendar_event_answers_pkey" PRIMARY KEY ("event_id","user_id")
);

ALTER TABLE "user_alerts" ADD COLUMN "nessie_calendar_event_id" UUID;

CREATE INDEX "nessie_calendar_places_organization_id_idx" ON "nessie_calendar_places"("organization_id");
CREATE INDEX "nessie_calendar_places_team_id_name_idx" ON "nessie_calendar_places"("team_id", "name");
CREATE INDEX "nessie_calendar_crews_organization_id_idx" ON "nessie_calendar_crews"("organization_id");
CREATE INDEX "nessie_calendar_crews_team_id_name_idx" ON "nessie_calendar_crews"("team_id", "name");
CREATE INDEX "nessie_calendar_crews_place_id_idx" ON "nessie_calendar_crews"("place_id");
CREATE INDEX "nessie_calendar_bookables_organization_id_idx" ON "nessie_calendar_bookables"("organization_id");
CREATE INDEX "nessie_calendar_bookables_team_id_name_idx" ON "nessie_calendar_bookables"("team_id", "name");
CREATE UNIQUE INDEX "nessie_calendar_events_shift_id_leg_key" ON "nessie_calendar_events"("shift_id", "leg");
CREATE INDEX "nessie_calendar_events_project_id_starts_at_idx" ON "nessie_calendar_events"("project_id", "starts_at");
CREATE INDEX "nessie_calendar_events_task_id_starts_at_idx" ON "nessie_calendar_events"("task_id", "starts_at");
CREATE INDEX "nessie_calendar_events_place_id_starts_at_idx" ON "nessie_calendar_events"("place_id", "starts_at");
CREATE INDEX "nessie_calendar_events_from_place_id_idx" ON "nessie_calendar_events"("from_place_id");
CREATE INDEX "nessie_calendar_events_crew_id_starts_at_idx" ON "nessie_calendar_events"("crew_id", "starts_at");
CREATE INDEX "nessie_calendar_events_series_id_starts_at_idx" ON "nessie_calendar_events"("series_id", "starts_at");
CREATE INDEX "nessie_calendar_events_team_id_client_key_starts_at_idx"
  ON "nessie_calendar_events"("team_id", "client_key", "starts_at");
CREATE INDEX "nessie_calendar_event_answers_user_id_idx" ON "nessie_calendar_event_answers"("user_id");
CREATE INDEX "user_alerts_nessie_calendar_event_id_idx" ON "user_alerts"("nessie_calendar_event_id");

ALTER TABLE "nessie_calendar_places" ADD CONSTRAINT "nessie_calendar_places_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_places" ADD CONSTRAINT "nessie_calendar_places_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_crews" ADD CONSTRAINT "nessie_calendar_crews_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_crews" ADD CONSTRAINT "nessie_calendar_crews_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_crews" ADD CONSTRAINT "nessie_calendar_crews_place_id_fkey"
  FOREIGN KEY ("place_id") REFERENCES "nessie_calendar_places"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_bookables" ADD CONSTRAINT "nessie_calendar_bookables_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_bookables" ADD CONSTRAINT "nessie_calendar_bookables_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_place_id_fkey"
  FOREIGN KEY ("place_id") REFERENCES "nessie_calendar_places"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_from_place_id_fkey"
  FOREIGN KEY ("from_place_id") REFERENCES "nessie_calendar_places"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_crew_id_fkey"
  FOREIGN KEY ("crew_id") REFERENCES "nessie_calendar_crews"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_shift_id_fkey"
  FOREIGN KEY ("shift_id") REFERENCES "nessie_calendar_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_event_answers" ADD CONSTRAINT "nessie_calendar_event_answers_event_id_fkey"
  FOREIGN KEY ("event_id") REFERENCES "nessie_calendar_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nessie_calendar_event_answers" ADD CONSTRAINT "nessie_calendar_event_answers_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_nessie_calendar_event_id_fkey"
  FOREIGN KEY ("nessie_calendar_event_id") REFERENCES "nessie_calendar_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
