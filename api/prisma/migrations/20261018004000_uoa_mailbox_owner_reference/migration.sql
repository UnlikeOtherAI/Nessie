-- Mailbox ownership is product data; its person reference grants no membership.
-- Exact UOA organisation/team authority is admitted and consumed by the service.
BEGIN;
ALTER TABLE "mailbox_connections"
  DROP CONSTRAINT "mailbox_connections_organization_id_owner_user_id_fkey";
ALTER TABLE "mailbox_connections"
  ADD CONSTRAINT "mailbox_connections_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;
COMMIT;
