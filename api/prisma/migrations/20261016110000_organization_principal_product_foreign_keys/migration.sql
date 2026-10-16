-- Product-owned records retain their principal attribution after an upstream
-- organization removes the person. These foreign keys prove tenant attribution
-- only; every authorization decision still uses current UOA state.
ALTER TABLE "agents"
  DROP CONSTRAINT "agents_organization_id_owner_user_id_fkey",
  ADD CONSTRAINT "agents_organization_id_owner_user_id_fkey"
    FOREIGN KEY ("organization_id", "owner_user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "model_subscriptions"
  DROP CONSTRAINT "model_subscriptions_organization_id_user_id_fkey",
  ADD CONSTRAINT "model_subscriptions_organization_id_user_id_fkey"
    FOREIGN KEY ("organization_id", "user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "scoped_settings"
  DROP CONSTRAINT "scoped_settings_owner_fkey",
  ADD CONSTRAINT "scoped_settings_owner_fkey"
    FOREIGN KEY ("organization_id", "user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "cloud_browser_connections"
  DROP CONSTRAINT "cloud_browser_connections_organization_id_user_id_fkey",
  ADD CONSTRAINT "cloud_browser_connections_organization_id_user_id_fkey"
    FOREIGN KEY ("organization_id", "user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "browser_cookie_imports"
  DROP CONSTRAINT "browser_cookie_imports_actor_tenant_fkey",
  ADD CONSTRAINT "browser_cookie_imports_actor_tenant_fkey"
    FOREIGN KEY ("organization_id", "actor_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "agent_browsers"
  DROP CONSTRAINT "agent_browsers_principal_fkey",
  ADD CONSTRAINT "agent_browsers_principal_fkey"
    FOREIGN KEY ("organization_id", "principal_user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "agent_browser_logins"
  DROP CONSTRAINT "agent_browser_logins_organization_id_user_id_fkey",
  ADD CONSTRAINT "agent_browser_logins_organization_id_user_id_fkey"
    FOREIGN KEY ("organization_id", "user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "mailbox_connections"
  DROP CONSTRAINT "mailbox_connections_organization_id_owner_user_id_fkey",
  ADD CONSTRAINT "mailbox_connections_organization_id_owner_user_id_fkey"
    FOREIGN KEY ("organization_id", "owner_user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "browser_personal_access_grants"
  DROP CONSTRAINT "browser_personal_access_grants_member_fkey",
  ADD CONSTRAINT "browser_personal_access_grants_member_fkey"
    FOREIGN KEY ("organization_id", "user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "local_inference_hosts"
  DROP CONSTRAINT "local_inference_hosts_custodian_fkey",
  ADD CONSTRAINT "local_inference_hosts_custodian_fkey"
    FOREIGN KEY ("organization_id", "custodian_user_id")
    REFERENCES "organization_principals"("organization_id", "user_id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;
