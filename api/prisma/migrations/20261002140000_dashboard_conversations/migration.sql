ALTER TABLE "channels" ADD COLUMN "dashboard_id" UUID;
CREATE UNIQUE INDEX "channels_dashboard_id_key" ON "channels"("dashboard_id");
ALTER TABLE "channels" ADD CONSTRAINT "channels_dashboard_id_fkey"
  FOREIGN KEY ("dashboard_id") REFERENCES "dashboards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
