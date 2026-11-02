-- Product ownership stores stable principals. Canonical membership is admitted through UOA,
-- never a required local membership copy. Every existing organization FK stays in place.
-- No membership or product grant is inserted, inferred, removed or widened by this migration.

ALTER TABLE "agents" DROP CONSTRAINT "agents_organization_id_owner_user_id_fkey";
ALTER TABLE "agents" ADD CONSTRAINT "agents_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "model_subscriptions" DROP CONSTRAINT "model_subscriptions_organization_id_user_id_fkey";
ALTER TABLE "model_subscriptions" ADD CONSTRAINT "model_subscriptions_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "cloud_browser_connections" DROP CONSTRAINT "cloud_browser_connections_organization_id_user_id_fkey";
ALTER TABLE "cloud_browser_connections" ADD CONSTRAINT "cloud_browser_connections_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "agent_browsers" DROP CONSTRAINT "agent_browsers_principal_fkey";
ALTER TABLE "agent_browsers" ADD CONSTRAINT "agent_browsers_principal_user_id_fkey"
  FOREIGN KEY ("principal_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "agent_browser_logins" DROP CONSTRAINT "agent_browser_logins_organization_id_user_id_fkey";
ALTER TABLE "agent_browser_logins" ADD CONSTRAINT "agent_browser_logins_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "scoped_settings" DROP CONSTRAINT "scoped_settings_owner_fkey";
ALTER TABLE "scoped_settings" ADD CONSTRAINT "scoped_settings_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "browser_cookie_imports" DROP CONSTRAINT "browser_cookie_imports_actor_tenant_fkey";
ALTER TABLE "browser_cookie_imports" ADD CONSTRAINT "browser_cookie_imports_actor_id_fkey"
  FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

