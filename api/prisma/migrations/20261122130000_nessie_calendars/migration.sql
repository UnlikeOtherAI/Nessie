-- Calendars kept in Nessie (docs/standards/nessie-calendars.md): a person's own,
-- the team's or a project's, each in one team, and the events on them. New
-- tables only; nothing existing is changed or backfilled.
-- CreateEnum
CREATE TYPE "NessieCalendarOwner" AS ENUM ('person', 'team', 'project');

-- CreateTable
CREATE TABLE "nessie_calendars" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "owner_kind" "NessieCalendarOwner" NOT NULL,
    "owner_user_id" UUID,
    "project_id" UUID,
    "name" TEXT NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nessie_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nessie_calendar_events" (
    "id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "all_day" BOOLEAN NOT NULL DEFAULT false,
    "location" TEXT,
    "notes" TEXT,
    "away" BOOLEAN NOT NULL DEFAULT false,
    "everyone" BOOLEAN NOT NULL DEFAULT false,
    "attendee_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nessie_calendar_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "nessie_calendars_organization_id_team_id_idx" ON "nessie_calendars"("organization_id", "team_id");

-- CreateIndex
CREATE INDEX "nessie_calendars_project_id_idx" ON "nessie_calendars"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "nessie_calendars_team_id_owner_user_id_key" ON "nessie_calendars"("team_id", "owner_user_id");

-- CreateIndex
CREATE INDEX "nessie_calendar_events_team_id_starts_at_idx" ON "nessie_calendar_events"("team_id", "starts_at");

-- CreateIndex
CREATE INDEX "nessie_calendar_events_calendar_id_starts_at_idx" ON "nessie_calendar_events"("calendar_id", "starts_at");

-- AddForeignKey
ALTER TABLE "nessie_calendars" ADD CONSTRAINT "nessie_calendars_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nessie_calendars" ADD CONSTRAINT "nessie_calendars_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nessie_calendars" ADD CONSTRAINT "nessie_calendars_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nessie_calendars" ADD CONSTRAINT "nessie_calendars_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nessie_calendar_events" ADD CONSTRAINT "nessie_calendar_events_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "nessie_calendars"("id") ON DELETE CASCADE ON UPDATE CASCADE;
