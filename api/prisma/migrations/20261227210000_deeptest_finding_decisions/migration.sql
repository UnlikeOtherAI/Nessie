-- AlterTable
ALTER TABLE "security_finding_tickets" ADD COLUMN "lineage" VARCHAR(128);

-- CreateIndex
CREATE INDEX "security_finding_tickets_project_id_lineage_idx" ON "security_finding_tickets"("project_id", "lineage");

-- CreateTable
CREATE TABLE "deeptest_ignored_findings" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "finding_id" VARCHAR(64) NOT NULL,
    "lineage" VARCHAR(128) NOT NULL,
    "ignored_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deeptest_ignored_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deeptest_finding_epics" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "group_key" VARCHAR(512) NOT NULL,
    "task_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deeptest_finding_epics_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "deeptest_ignored_findings_project_id_lineage_key" ON "deeptest_ignored_findings"("project_id", "lineage");

-- CreateIndex
CREATE UNIQUE INDEX "deeptest_finding_epics_task_id_key" ON "deeptest_finding_epics"("task_id");

-- CreateIndex
CREATE UNIQUE INDEX "deeptest_finding_epics_project_id_group_key_key" ON "deeptest_finding_epics"("project_id", "group_key");

-- AddForeignKey
ALTER TABLE "deeptest_ignored_findings" ADD CONSTRAINT "deeptest_ignored_findings_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deeptest_finding_epics" ADD CONSTRAINT "deeptest_finding_epics_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deeptest_finding_epics" ADD CONSTRAINT "deeptest_finding_epics_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
