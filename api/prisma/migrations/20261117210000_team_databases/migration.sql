-- Team databases: the placement record, one row per team that has a database
-- of its own (docs/plans/2026-11-17-team-databases/storage.md). The team's
-- data lives in that database; this row says where it is and how to reach it.

SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- CreateEnum
CREATE TYPE "TeamDatabaseState" AS ENUM ('provisioning', 'ready', 'failed', 'moving', 'archived');

-- CreateTable
CREATE TABLE "team_databases" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "server_key" TEXT NOT NULL,
    "database_name" TEXT NOT NULL,
    "role_name" TEXT NOT NULL,
    "role_secret" TEXT NOT NULL,
    "state" "TeamDatabaseState" NOT NULL DEFAULT 'provisioning',
    "format_version" INTEGER NOT NULL DEFAULT 0,
    "failure_code" TEXT,
    "size_bytes" BIGINT NOT NULL DEFAULT 0,
    "size_checked_at" TIMESTAMP(3),
    "ready_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "team_databases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "team_databases_team_id_key" ON "team_databases"("team_id");

-- CreateIndex
CREATE UNIQUE INDEX "team_databases_server_key_database_name_key" ON "team_databases"("server_key", "database_name");

-- AddForeignKey
ALTER TABLE "team_databases" ADD CONSTRAINT "team_databases_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_databases" ADD CONSTRAINT "team_databases_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
