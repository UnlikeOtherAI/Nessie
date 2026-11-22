ALTER TABLE "comms_endpoints" ADD COLUMN "promoted_to_endpoint_id" UUID
  REFERENCES "comms_endpoints"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "comms_endpoints_promoted_to_endpoint_id_key" ON "comms_endpoints"("promoted_to_endpoint_id");
