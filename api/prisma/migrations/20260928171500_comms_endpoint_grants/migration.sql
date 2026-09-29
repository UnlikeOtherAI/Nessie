-- CreateEnum
CREATE TYPE "CommsEndpointGrantRole" AS ENUM ('responder', 'manager');

-- AlterTable
ALTER TABLE "comms_endpoints" ADD COLUMN     "handover_reference" TEXT,
ADD COLUMN     "history_truncated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "prior_sender_stopped_at" TIMESTAMP(3),
ADD COLUMN     "sender_activated_at" TIMESTAMP(3),
ADD COLUMN     "sender_activated_by_user_id" UUID;

-- CreateTable
CREATE TABLE "comms_endpoint_grants" (
    "id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "CommsEndpointGrantRole" NOT NULL,
    "granted_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_endpoint_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comms_endpoint_grants_user_id_idx" ON "comms_endpoint_grants"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoint_grants_endpoint_id_user_id_key" ON "comms_endpoint_grants"("endpoint_id", "user_id");

-- AddForeignKey
ALTER TABLE "comms_endpoint_grants" ADD CONSTRAINT "comms_endpoint_grants_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
