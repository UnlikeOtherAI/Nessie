-- Custody retains a stable person reference, never a local UOA membership mirror.
-- The existing organisation FK and exact org/host binding FKs remain intact.
ALTER TABLE "local_inference_hosts" DROP CONSTRAINT "local_inference_hosts_custodian_fkey";
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_hosts_custodian_reference_fkey"
  FOREIGN KEY ("custodian_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;
