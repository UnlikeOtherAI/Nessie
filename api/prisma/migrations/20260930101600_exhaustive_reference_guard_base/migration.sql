-- Fixed reference guard owner: metadata columns only, no serving membership.
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_reference_guard_owner') THEN
  CREATE ROLE nessie_reference_guard_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_reference_guard_owner' AND
   (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe reference guard role';
 END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_reference_guard_owner;
GRANT EXECUTE ON FUNCTION security.verified_scope() TO nessie_reference_guard_owner;

CREATE FUNCTION security.valid_users_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((r->>'avatar_attachment_id' IS NULL) AND
  (r->>'avatar_url' IS NULL) AND
  ((r->>'local_avatar_asset_id' IS NULL OR (r->>'uoa_sub' IS NULL AND EXISTS(SELECT 1 FROM public.local_directory_assets a WHERE a.id::text=r->>'local_avatar_asset_id' AND a.user_id::text=r->>'id' AND a.purpose='local_profile')))),false)
$references$;
ALTER FUNCTION security.valid_users_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_users_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_users_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_users_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_users_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_users_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."users"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_users_references();
CREATE FUNCTION security.valid_platform_banners_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_platform_banners_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_platform_banners_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_platform_banners_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_platform_banners_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_platform_banners_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_platform_banners_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."platform_banners"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_platform_banners_references();
CREATE FUNCTION security.valid_platform_news_articles_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_platform_news_articles_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_platform_news_articles_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_platform_news_articles_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_platform_news_articles_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_platform_news_articles_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_platform_news_articles_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."platform_news_articles"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_platform_news_articles_references();
CREATE FUNCTION security.valid_platform_news_images_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'article_id' IS NULL OR EXISTS(SELECT 1 FROM public."platform_news_articles" t WHERE t."id"::text=r->>'article_id'))),false)
$references$;
ALTER FUNCTION security.valid_platform_news_images_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_platform_news_images_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_platform_news_images_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_platform_news_images_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_platform_news_images_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_platform_news_images_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."platform_news_images"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_platform_news_images_references();
CREATE FUNCTION security.valid_platform_news_read_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_platform_news_read_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_platform_news_read_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_platform_news_read_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_platform_news_read_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_platform_news_read_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_platform_news_read_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."platform_news_read_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_platform_news_read_states_references();
CREATE FUNCTION security.valid_push_registration_generations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_push_registration_generations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_push_registration_generations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_push_registration_generations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_push_registration_generations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_push_registration_generations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_push_registration_generations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."push_registration_generations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_push_registration_generations_references();
CREATE FUNCTION security.valid_refresh_tokens_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_refresh_tokens_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_refresh_tokens_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_refresh_tokens_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_refresh_tokens_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_refresh_tokens_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_refresh_tokens_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."refresh_tokens"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_refresh_tokens_references();
CREATE FUNCTION security.valid_auth_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_auth_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_auth_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_auth_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_auth_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_auth_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_auth_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."auth_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_auth_sessions_references();
CREATE FUNCTION security.valid_uoa_session_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'last_local_token_id' IS NULL OR EXISTS(SELECT 1 FROM public."refresh_tokens" t WHERE t."id"::text=r->>'last_local_token_id'))),false)
$references$;
ALTER FUNCTION security.valid_uoa_session_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_uoa_session_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_uoa_session_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_uoa_session_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_uoa_session_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_uoa_session_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."uoa_session_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_uoa_session_credentials_references();
CREATE FUNCTION security.valid_uoa_team_switch_intents_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'family_id' IS NULL OR EXISTS(SELECT 1 FROM public."uoa_session_credentials" t WHERE t."family_id"::text=r->>'family_id'))),false)
$references$;
ALTER FUNCTION security.valid_uoa_team_switch_intents_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_uoa_team_switch_intents_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_uoa_team_switch_intents_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_uoa_team_switch_intents_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_uoa_team_switch_intents_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_uoa_team_switch_intents_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."uoa_team_switch_intents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_uoa_team_switch_intents_references();
CREATE FUNCTION security.valid_organizations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((r->>'logo_attachment_id' IS NULL) AND
  ((r->>'local_brand_asset_id' IS NULL OR (r->>'external_org_id' IS NULL AND EXISTS(SELECT 1 FROM public.local_directory_assets a WHERE a.id::text=r->>'local_brand_asset_id' AND a.organization_id::text=r->>'id' AND a.user_id IS NULL AND a.purpose='local_org_brand')))),false)
$references$;
ALTER FUNCTION security.valid_organizations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_organizations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_organizations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_organizations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_organizations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_organizations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."organizations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_organizations_references();
CREATE FUNCTION security.valid_integrated_products_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'mcp_catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t."id"::text=r->>'mcp_catalog_entry_id' AND t.isolation_state='active' AND (((t."organization_id"::text=NULL::text AND t."team_id"::text=NULL::text AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=NULL::text))))))),false)
$references$;
ALTER FUNCTION security.valid_integrated_products_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_integrated_products_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_integrated_products_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_integrated_products_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_integrated_products_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_integrated_products_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."integrated_products"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_integrated_products_references();
CREATE FUNCTION security.valid_product_account_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'product_slug' IS NULL OR EXISTS(SELECT 1 FROM public."integrated_products" t WHERE t."slug"::text=r->>'product_slug'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_product_account_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_product_account_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_product_account_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_product_account_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_product_account_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_product_account_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."product_account_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_product_account_links_references();
CREATE FUNCTION security.valid_product_team_enablements_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'product_slug' IS NULL OR EXISTS(SELECT 1 FROM public."integrated_products" t WHERE t."slug"::text=r->>'product_slug'))) AND
  ((r->>'configured_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'configured_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_product_team_enablements_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_product_team_enablements_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_product_team_enablements_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_product_team_enablements_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_product_team_enablements_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_product_team_enablements_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."product_team_enablements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_product_team_enablements_references();
CREATE FUNCTION security.valid_product_integration_runs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'product_slug' IS NULL OR EXISTS(SELECT 1 FROM public."integrated_products" t WHERE t."slug"::text=r->>'product_slug'))) AND
  ((r->>'requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requested_by_user_id'))) AND
  ((r->>'connector_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t."id"::text=r->>'connector_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'knowledge_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'knowledge_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'origin_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'origin_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_user_id'))) AND
  ((r->>'report_file_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'report_file_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'sources_file_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'sources_file_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'result_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'result_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'wake_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'wake_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_product_integration_runs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_product_integration_runs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_product_integration_runs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_product_integration_runs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_product_integration_runs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_product_integration_runs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."product_integration_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_product_integration_runs_references();
CREATE FUNCTION security.valid_organization_members_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_organization_members_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_organization_members_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_organization_members_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_organization_members_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_organization_members_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_organization_members_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."organization_members"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_organization_members_references();
CREATE FUNCTION security.valid_projects_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'avatar_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'avatar_attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_projects_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_projects_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_projects_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_projects_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_projects_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_projects_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."projects"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_projects_references();
CREATE FUNCTION security.valid_task_field_definitions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_field_definitions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_field_definitions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_field_definitions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_field_definitions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_field_definitions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_field_definitions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_field_definitions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_field_definitions_references();
CREATE FUNCTION security.valid_boards_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_boards_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_boards_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_boards_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_boards_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_boards_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_boards_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."boards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_boards_references();
CREATE FUNCTION security.valid_resource_shares_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((false) AND
  ((r->>'created_by_subject' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_subject'))) AND
  ((r->>'accepted_by_subject' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'accepted_by_subject'))) AND
  ((r->>'declined_by_subject' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'declined_by_subject'))) AND
  ((r->>'revoked_by_subject' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'revoked_by_subject'))),false)
$references$;
ALTER FUNCTION security.valid_resource_shares_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_resource_shares_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_resource_shares_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_resource_shares_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_resource_shares_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_resource_shares_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."resource_shares"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_resource_shares_references();
CREATE FUNCTION security.valid_board_share_publications_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t."project_id"::text=r->>'project_id' AND t."organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'source_organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_share_publications_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_share_publications_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_share_publications_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_share_publications_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_share_publications_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_share_publications_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_share_publications"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_share_publications_references();
CREATE FUNCTION security.valid_board_shared_fields_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_share_publications" t WHERE t."board_id"::text=r->>'board_id' AND t."project_id"::text=r->>'project_id' AND t."source_organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'field_definition_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_field_definitions" t WHERE t."id"::text=r->>'field_definition_id' AND t."project_id"::text=r->>'project_id' AND t."organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_shared_fields_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_shared_fields_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_shared_fields_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_shared_fields_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_shared_fields_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_shared_fields_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_shared_fields"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_shared_fields_references();
CREATE FUNCTION security.valid_board_shared_iterations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_share_publications" t WHERE t."board_id"::text=r->>'board_id' AND t."project_id"::text=r->>'project_id' AND t."source_organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'iteration_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."iterations" t WHERE t."id"::text=r->>'iteration_id' AND t."project_id"::text=r->>'project_id' AND t."organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_shared_iterations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_shared_iterations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_shared_iterations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_shared_iterations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_shared_iterations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_shared_iterations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_shared_iterations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_shared_iterations_references();
CREATE FUNCTION security.valid_board_shared_resources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_share_publications" t WHERE t."board_id"::text=r->>'board_id' AND t."project_id"::text=r->>'project_id' AND t."source_organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'page_id' IS NULL OR r->>'project_id' IS NULL OR r->>'source_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t."project_id"::text=r->>'project_id' AND t."organization_id"::text=r->>'source_organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_shared_resources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_shared_resources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_shared_resources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_shared_resources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_shared_resources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_shared_resources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_shared_resources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_shared_resources_references();
CREATE FUNCTION security.valid_board_watchers_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'added_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'added_by_user_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_watchers_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_watchers_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_watchers_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_watchers_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_watchers_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_watchers_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_watchers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_watchers_references();
CREATE FUNCTION security.valid_board_watch_notifications_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_watch_notifications_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_watch_notifications_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_watch_notifications_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_watch_notifications_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_watch_notifications_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_watch_notifications_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_watch_notifications"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_watch_notifications_references();
CREATE FUNCTION security.valid_board_columns_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_columns_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_columns_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_columns_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_columns_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_columns_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_columns_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_columns"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_columns_references();
CREATE FUNCTION security.valid_task_board_placements_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'board_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'column_id' IS NULL OR r->>'board_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_columns" t WHERE t."id"::text=r->>'column_id' AND t."board_id"::text=r->>'board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_board_placements_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_board_placements_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_board_placements_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_board_placements_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_board_placements_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_board_placements_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_board_placements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_board_placements_references();
CREATE FUNCTION security.valid_board_source_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_source_connections_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_source_connections_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_source_connections_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_source_connections_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_source_connections_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_source_connections_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_source_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_source_connections_references();
CREATE FUNCTION security.valid_board_source_connection_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_source_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_source_connection_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_source_connection_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_source_connection_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_source_connection_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_source_connection_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_source_connection_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_source_connection_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_source_connection_credentials_references();
CREATE FUNCTION security.valid_board_source_oauth_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_source_oauth_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_source_oauth_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_source_oauth_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_source_oauth_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_source_oauth_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_source_oauth_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_source_oauth_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_source_oauth_states_references();
CREATE FUNCTION security.valid_board_sources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'board_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_source_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_sources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_sources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_sources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_sources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_sources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_sources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_sources_references();
CREATE FUNCTION security.valid_task_external_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_external_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_external_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_external_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_external_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_external_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_external_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_external_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_external_links_references();
CREATE FUNCTION security.valid_task_labels_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'board_id' IS NULL OR r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t."project_id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_labels_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_labels_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_labels_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_labels_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_labels_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_labels_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_labels"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_labels_references();
CREATE FUNCTION security.valid_task_types_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'board_id' IS NULL OR r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t."project_id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_types_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_types_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_types_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_types_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_types_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_types_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_types"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_types_references();
CREATE FUNCTION security.valid_task_label_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'label_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_labels" t WHERE t."id"::text=r->>'label_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_label_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_label_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_label_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_label_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_label_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_label_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_label_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_label_links_references();
CREATE FUNCTION security.valid_task_comments_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_user_id'))) AND
  ((r->>'author_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_comments_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_comments_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_comments_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_comments_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_comments_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_comments_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_comments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_comments_references();
CREATE FUNCTION security.valid_task_external_assets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_comment_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_comments" t WHERE t."id"::text=r->>'task_comment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_external_assets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_external_assets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_external_assets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_external_assets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_external_assets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_external_assets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_external_assets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_external_assets_references();
CREATE FUNCTION security.valid_board_source_identity_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_board_source_identity_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_board_source_identity_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_source_identity_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_board_source_identity_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_board_source_identity_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_board_source_identity_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."board_source_identity_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_source_identity_links_references();
CREATE FUNCTION security.valid_iterations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_iterations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_iterations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_iterations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_iterations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_iterations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_iterations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."iterations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_iterations_references();
CREATE FUNCTION security.valid_project_members_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_project_members_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_project_members_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_project_members_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_project_members_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_project_members_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_project_members_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."project_members"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_project_members_references();
CREATE FUNCTION security.valid_teams_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_teams_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_teams_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_teams_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_teams_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_teams_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_teams_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."teams"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_teams_references();
CREATE FUNCTION security.valid_team_inference_model_availability_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_team_inference_model_availability_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_team_inference_model_availability_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_team_inference_model_availability_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_team_inference_model_availability_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_team_inference_model_availability_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_team_inference_model_availability_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."team_inference_model_availability"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_team_inference_model_availability_references();
CREATE FUNCTION security.valid_team_members_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=NULL::text AND t.organization_id::text=NULL::text AND NOT t.system_managed))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_team_members_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_team_members_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_team_members_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_team_members_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_team_members_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_team_members_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."team_members"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_team_members_references();
CREATE FUNCTION security.valid_channels_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_channels_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_channels_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_channels_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_channels_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_channels_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_channels_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."channels"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_channels_references();
CREATE FUNCTION security.valid_channel_members_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_channel_members_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_channel_members_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_channel_members_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_channel_members_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_channel_members_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_channel_members_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."channel_members"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_channel_members_references();
CREATE FUNCTION security.valid_threads_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'started_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'started_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_threads_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_threads_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_threads_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_threads_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_threads_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_threads_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."threads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_threads_references();
CREATE FUNCTION security.valid_thread_read_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thread_read_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thread_read_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thread_read_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thread_read_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thread_read_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thread_read_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thread_read_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thread_read_states_references();
CREATE FUNCTION security.valid_message_conversation_read_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'last_read_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'last_read_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_message_conversation_read_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_message_conversation_read_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_conversation_read_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_message_conversation_read_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_message_conversation_read_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_message_conversation_read_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."message_conversation_read_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_conversation_read_states_references();
CREATE FUNCTION security.valid_user_alerts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_set_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_sets" t WHERE t."id"::text=r->>'task_set_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'knowledge_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'knowledge_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'approval_request_id' IS NULL OR EXISTS(SELECT 1 FROM public."approval_requests" t WHERE t."id"::text=r->>'approval_request_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'call_id' IS NULL OR EXISTS(SELECT 1 FROM public."calls" t WHERE t."id"::text=r->>'call_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'automatic_membership_rule_id' IS NULL OR EXISTS(SELECT 1 FROM public."automatic_membership_rules" t WHERE t."id"::text=r->>'automatic_membership_rule_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'board_source_id' IS NULL OR EXISTS(SELECT 1 FROM public."board_sources" t WHERE t."id"::text=r->>'board_source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'local_inference_host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'budget_alert_id' IS NULL OR EXISTS(SELECT 1 FROM public."budget_alerts" t WHERE t."id"::text=r->>'budget_alert_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'comms_endpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'comms_endpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'comms_conversation_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_conversations" t WHERE t."id"::text=r->>'comms_conversation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'product_team_enablement_id' IS NULL OR EXISTS(SELECT 1 FROM public."product_team_enablements" t WHERE t."id"::text=r->>'product_team_enablement_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'actor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_user_id'))) AND
  ((r->>'actor_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'local_inference_binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_user_alerts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_user_alerts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_alerts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_user_alerts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_user_alerts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_user_alerts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."user_alerts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_alerts_references();
CREATE FUNCTION security.valid_announcement_deliveries_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'recipient_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'recipient_user_id'))) AND
  ((r->>'reminder_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'reminder_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_announcement_deliveries_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_announcement_deliveries_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_announcement_deliveries_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_announcement_deliveries_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_announcement_deliveries_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_announcement_deliveries_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."announcement_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_announcement_deliveries_references();
CREATE FUNCTION security.valid_thread_stream_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thread_stream_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thread_stream_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thread_stream_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thread_stream_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thread_stream_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thread_stream_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thread_stream_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thread_stream_events_references();
CREATE FUNCTION security.valid_realtime_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'recipient_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'recipient_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_realtime_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_realtime_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_realtime_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_realtime_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_realtime_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_realtime_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."realtime_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_realtime_events_references();
CREATE FUNCTION security.valid_realtime_prune_state_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_realtime_prune_state_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_realtime_prune_state_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_realtime_prune_state_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_realtime_prune_state_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_realtime_prune_state_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_realtime_prune_state_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."realtime_prune_state"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_realtime_prune_state_references();
CREATE FUNCTION security.valid_user_presence_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_user_presence_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_user_presence_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_presence_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_user_presence_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_user_presence_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_user_presence_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."user_presence"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_presence_references();
CREATE FUNCTION security.valid_user_push_surface_presence_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'knowledge_space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'knowledge_space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_user_push_surface_presence_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_user_push_surface_presence_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_push_surface_presence_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_user_push_surface_presence_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_user_push_surface_presence_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_user_push_surface_presence_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."user_push_surface_presence"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_push_surface_presence_references();
CREATE FUNCTION security.valid_user_statuses_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_user_statuses_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_user_statuses_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_statuses_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_user_statuses_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_user_statuses_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_user_statuses_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."user_statuses"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_statuses_references();
CREATE FUNCTION security.valid_user_status_schedules_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'status_id' IS NULL OR EXISTS(SELECT 1 FROM public."user_statuses" t WHERE t."id"::text=r->>'status_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_user_status_schedules_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_user_status_schedules_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_status_schedules_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_user_status_schedules_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_user_status_schedules_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_user_status_schedules_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."user_status_schedules"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_status_schedules_references();
CREATE FUNCTION security.valid_user_status_rules_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'status_id' IS NULL OR EXISTS(SELECT 1 FROM public."user_statuses" t WHERE t."id"::text=r->>'status_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_user_status_rules_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_user_status_rules_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_status_rules_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_user_status_rules_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_user_status_rules_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_user_status_rules_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."user_status_rules"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_status_rules_references();
CREATE FUNCTION security.valid_messages_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'on_behalf_of_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'on_behalf_of_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_messages_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_messages_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_messages_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_messages_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_messages_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_messages_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_messages_references();
CREATE FUNCTION security.valid_message_embeddings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_message_embeddings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_message_embeddings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_embeddings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_message_embeddings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_message_embeddings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_message_embeddings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."message_embeddings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_embeddings_references();
CREATE FUNCTION security.valid_message_basis_scopes_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email' THEN (EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email_conversation' THEN (EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_message_basis_scopes_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_message_basis_scopes_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_basis_scopes_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_message_basis_scopes_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_message_basis_scopes_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_message_basis_scopes_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."message_basis_scopes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_basis_scopes_references();
CREATE FUNCTION security.valid_run_checkpoint_disclosure_sources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'checkpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."run_checkpoints" t WHERE t."id"::text=r->>'checkpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'source_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'source_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'source_author_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_checkpoint_disclosure_sources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_checkpoint_disclosure_sources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_checkpoint_disclosure_sources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_checkpoint_disclosure_sources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_checkpoint_disclosure_sources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_checkpoint_disclosure_sources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_checkpoint_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_checkpoint_disclosure_sources_references();
CREATE FUNCTION security.valid_thought_disclosure_sources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thought_id' IS NULL OR EXISTS(SELECT 1 FROM public."thoughts" t WHERE t."id"::text=r->>'thought_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'source_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'source_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'source_author_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thought_disclosure_sources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thought_disclosure_sources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_disclosure_sources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thought_disclosure_sources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thought_disclosure_sources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thought_disclosure_sources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thought_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_disclosure_sources_references();
CREATE FUNCTION security.valid_message_disclosure_sources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'source_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'source_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'source_author_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_message_disclosure_sources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_message_disclosure_sources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_disclosure_sources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_message_disclosure_sources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_message_disclosure_sources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_message_disclosure_sources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."message_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_disclosure_sources_references();
CREATE FUNCTION security.valid_disclosure_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  ((CASE r->>'audience_kind' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'audience_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'audience_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_disclosure_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_disclosure_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_disclosure_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_disclosure_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_disclosure_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_disclosure_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."disclosure_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_disclosure_grants_references();
CREATE FUNCTION security.valid_scope_disclosure_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'destination_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'destination_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  ((CASE r->>'source_scope_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'source_scope_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'source_scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'source_scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'source_scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'source_scope_id'=r->>'organization_id') WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'source_scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email' THEN (EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t."id"::text=r->>'source_scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email_conversation' THEN (EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t."id"::text=r->>'source_scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_scope_disclosure_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_scope_disclosure_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_scope_disclosure_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_scope_disclosure_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_scope_disclosure_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_scope_disclosure_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."scope_disclosure_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_scope_disclosure_grants_references();
CREATE FUNCTION security.valid_run_basis_scopes_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email' THEN (EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email_conversation' THEN (EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_basis_scopes_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_basis_scopes_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_basis_scopes_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_basis_scopes_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_basis_scopes_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_basis_scopes_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_basis_scopes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_basis_scopes_references();
CREATE FUNCTION security.valid_message_thread_follows_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_message_thread_follows_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_message_thread_follows_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_thread_follows_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_message_thread_follows_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_message_thread_follows_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_message_thread_follows_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."message_thread_follows"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_thread_follows_references();
CREATE FUNCTION security.valid_message_reactions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'on_behalf_of_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'on_behalf_of_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_message_reactions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_message_reactions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_reactions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_message_reactions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_message_reactions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_message_reactions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."message_reactions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_reactions_references();
CREATE FUNCTION security.valid_favorites_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((CASE r->>'target_type' WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'target_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'target_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'target_id')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_favorites_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_favorites_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_favorites_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_favorites_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_favorites_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_favorites_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."favorites"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_favorites_references();
CREATE FUNCTION security.valid_agents_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'parent_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'parent_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'avatar_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'avatar_attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'routing_profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t."id"::text=r->>'routing_profile_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'owner_user_id'))) AND
  ((r->>'model_subscription_id' IS NULL OR EXISTS(SELECT 1 FROM public."model_subscriptions" t WHERE t."id"::text=r->>'model_subscription_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'local_inference_binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agents_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agents_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agents_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agents_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agents_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agents_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agents_references();
CREATE FUNCTION security.valid_agent_specialists_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR r->>'coordinator_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'coordinator_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'specialist_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'specialist_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  ((r->>'target_owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'target_owner_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_specialists_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_specialists_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_specialists_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_specialists_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_specialists_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_specialists_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_specialists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_specialists_references();
CREATE FUNCTION security.valid_agent_specialist_graph_revisions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR r->>'root_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'root_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_specialist_graph_revisions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_specialist_graph_revisions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_specialist_graph_revisions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_specialist_graph_revisions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_specialist_graph_revisions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_specialist_graph_revisions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_specialist_graph_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_specialist_graph_revisions_references();
CREATE FUNCTION security.valid_agent_delegations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR r->>'coordinator_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'coordinator_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'target_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'target_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'root_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'root_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'parent_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'parent_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'target_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'target_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'continuation_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'continuation_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'relationship_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_specialists" t WHERE t."id"::text=r->>'relationship_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'requesting_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requesting_user_id'))) AND
  ((r->>'return_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'return_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_delegations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_delegations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_delegations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_delegations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_delegations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_delegations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_delegations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_delegations_references();
CREATE FUNCTION security.valid_outcome_jobs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'current_setup_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" t WHERE t."id"::text=r->>'current_setup_revision_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'approved_setup_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" t WHERE t."id"::text=r->>'approved_setup_revision_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'requester_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requester_user_id'))) AND
  ((r->>'origin_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'origin_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'root_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'root_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'lead_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'lead_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'saved_lead_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'saved_lead_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_outcome_jobs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_outcome_jobs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_jobs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_outcome_jobs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_outcome_jobs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_outcome_jobs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."outcome_jobs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_jobs_references();
CREATE FUNCTION security.valid_outcome_job_setup_revisions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'proposed_by_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'proposed_by_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'proposed_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'proposed_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'approved_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'approved_by_user_id'))) AND
  ((r->>'approval_card_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_cards" t WHERE t."id"::text=r->>'approval_card_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_outcome_job_setup_revisions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_outcome_job_setup_revisions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_setup_revisions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_outcome_job_setup_revisions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_outcome_job_setup_revisions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_outcome_job_setup_revisions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."outcome_job_setup_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_setup_revisions_references();
CREATE FUNCTION security.valid_outcome_job_specialists_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'coordinator_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'coordinator_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'specialist_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'specialist_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'setup_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" t WHERE t."id"::text=r->>'setup_revision_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'routing_profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t."id"::text=r->>'routing_profile_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'routing_profile_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profile_revisions" t WHERE t."id"::text=r->>'routing_profile_revision_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE_REVISION')) OR (t.data_kind IN ('ORG_POLICY_REVISION') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'target_owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'target_owner_user_id'))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_outcome_job_specialists_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_outcome_job_specialists_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_specialists_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_outcome_job_specialists_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_outcome_job_specialists_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_outcome_job_specialists_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."outcome_job_specialists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_specialists_references();
CREATE FUNCTION security.valid_outcome_job_configured_agents_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'planned_agent_id' IS NULL OR r->>'planned_agent_id' ~ '^[0-9a-f-]{36}$')) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_outcome_job_configured_agents_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_outcome_job_configured_agents_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_configured_agents_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_outcome_job_configured_agents_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_outcome_job_configured_agents_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_outcome_job_configured_agents_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."outcome_job_configured_agents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_configured_agents_references();
CREATE FUNCTION security.valid_outcome_job_access_blocks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'delegation_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_delegations" t WHERE t."id"::text=r->>'delegation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'resource_kind' WHEN 'connector_tool' THEN (EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'executor' THEN (EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'browser' THEN (EXISTS(SELECT 1 FROM public."browser_personal_access_grants" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  ((r->>'tool_id' IS NULL OR EXISTS(SELECT 1 FROM public."tool_registry_entries" t WHERE t."id"::text=r->>'tool_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_TOOL')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_outcome_job_access_blocks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_outcome_job_access_blocks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_access_blocks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_outcome_job_access_blocks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_outcome_job_access_blocks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_outcome_job_access_blocks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."outcome_job_access_blocks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_access_blocks_references();
CREATE FUNCTION security.valid_outcome_job_artifacts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'produced_by_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'produced_by_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'produced_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'produced_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'kind' WHEN 'document' THEN (EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'attachment' THEN (EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'task' THEN (EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'external' THEN (length(r->>'resource_id') BETWEEN 1 AND 2000) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_outcome_job_artifacts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_outcome_job_artifacts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_artifacts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_outcome_job_artifacts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_outcome_job_artifacts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_outcome_job_artifacts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."outcome_job_artifacts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_artifacts_references();
CREATE FUNCTION security.valid_inference_providers_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'active_credential_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_credential_bindings" t WHERE t."id"::text=r->>'active_credential_binding_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CREDENTIAL')) OR (t.data_kind IN ('ORG_BROKER_CREDENTIAL') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'data_kind' NOT IN ('TEAM_PROVIDER') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_inference_providers_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_inference_providers_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_providers_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_inference_providers_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_inference_providers_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_inference_providers_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."inference_providers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_providers_references();
CREATE FUNCTION security.valid_inference_credential_bindings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'provider_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_providers" t WHERE t."id"::text=r->>'provider_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROVIDER')) OR (t.data_kind IN ('ORG_PROVIDER_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'data_kind' NOT IN ('TEAM_CREDENTIAL') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_inference_credential_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_inference_credential_bindings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_credential_bindings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_inference_credential_bindings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_inference_credential_bindings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_inference_credential_bindings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."inference_credential_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_credential_bindings_references();
CREATE FUNCTION security.valid_inference_models_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'provider_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_providers" t WHERE t."id"::text=r->>'provider_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROVIDER')) OR (t.data_kind IN ('ORG_PROVIDER_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'data_kind' NOT IN ('TEAM_MODEL') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_inference_models_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_inference_models_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_models_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_inference_models_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_inference_models_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_inference_models_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."inference_models"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_models_references();
CREATE FUNCTION security.valid_inference_routing_profiles_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'current_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profile_revisions" t WHERE t."id"::text=r->>'current_revision_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE_REVISION')) OR (t.data_kind IN ('ORG_POLICY_REVISION') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  (r->>'tool_mediator_profile_id' IS NULL) AND
  ((r->>'data_kind' NOT IN ('TEAM_PROFILE') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_inference_routing_profiles_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_inference_routing_profiles_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_routing_profiles_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_inference_routing_profiles_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_inference_routing_profiles_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_inference_routing_profiles_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."inference_routing_profiles"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_routing_profiles_references();
CREATE FUNCTION security.valid_inference_routing_profile_revisions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t."id"::text=r->>'profile_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_PROFILE_REVISION') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_inference_routing_profile_revisions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_inference_routing_profile_revisions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_routing_profile_revisions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_inference_routing_profile_revisions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_inference_routing_profile_revisions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_inference_routing_profile_revisions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."inference_routing_profile_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_routing_profile_revisions_references();
CREATE FUNCTION security.valid_agent_bindings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."channel_members" t WHERE t."channel_id"::text=r->>'channel_id' AND t."user_id"::text=r->>'principal_user_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_bindings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_bindings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_bindings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_bindings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_bindings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_bindings_references();
CREATE FUNCTION security.valid_runs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'model_subscription_id' IS NULL OR EXISTS(SELECT 1 FROM public."model_subscriptions" t WHERE t."id"::text=r->>'model_subscription_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_delivery_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_trigger_deliveries" t WHERE t."id"::text=r->>'trigger_delivery_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'cancel_requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'cancel_requested_by_user_id'))) AND
  ((r->>'trigger_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'trigger_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'restart_of_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'restart_of_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'continuation_of_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'continuation_of_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'delegation_invocation_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_delegations" t WHERE t."id"::text=r->>'delegation_invocation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'outcome_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t."id"::text=r->>'outcome_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'outcome_profile_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profile_revisions" t WHERE t."id"::text=r->>'outcome_profile_revision_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE_REVISION')) OR (t.data_kind IN ('ORG_POLICY_REVISION') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'inference_resource_admission_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_resource_admissions" t WHERE t."id"::text=r->>'inference_resource_admission_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_user_id'))) AND
  ((r->>'delegation_root_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'delegation_root_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'reply_root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'reply_root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'local_inference_binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'local_inference_host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_runs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_runs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_runs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_runs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_runs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_runs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_runs_references();
CREATE FUNCTION security.valid_agent_cards_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'response_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'response_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'wait_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'wait_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'resumed_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'resumed_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'resolved_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'resolved_by_user_id'))) AND
  ((r->>'executor_access_change_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_continuations" t WHERE t."id"::text=r->>'executor_access_change_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'executor_workspace_promotion_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_continuations" t WHERE t."id"::text=r->>'executor_workspace_promotion_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->'respondent_user_ids' IS NULL OR r->'respondent_user_ids'='null'::jsonb OR (jsonb_typeof(r->'respondent_user_ids')='array' AND jsonb_array_length(r->'respondent_user_ids')<=10000 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'respondent_user_ids') item WHERE jsonb_typeof(item)<>'string' OR NOT (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=item#>>'{}')))))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_cards_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_cards_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_cards_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_cards_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_cards_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_cards_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_cards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_cards_references();
CREATE FUNCTION security.valid_agent_app_connection_requests_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'origin_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_trigger_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'origin_trigger_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requested_by_user_id'))) AND
  ((r->>'selected_catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t."id"::text=r->>'selected_catalog_entry_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'mcp_instance_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t."id"::text=r->>'mcp_instance_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'comms_connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'comms_connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'continuation_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'continuation_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->'candidate_catalog_entry_ids' IS NULL OR r->'candidate_catalog_entry_ids'='null'::jsonb OR (jsonb_typeof(r->'candidate_catalog_entry_ids')='array' AND jsonb_array_length(r->'candidate_catalog_entry_ids')<=10000 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'candidate_catalog_entry_ids') item WHERE jsonb_typeof(item)<>'string' OR NOT (EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t."id"::text=item#>>'{}' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id')))))))))) AND
  (((r->>'scope_id' IS NULL AND r->>'scope_type' IS NULL) OR (r->>'scope_id' IS NOT NULL AND (CASE r->>'scope_type' WHEN 'system' THEN (false) WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) ELSE false END)))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_app_connection_requests_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_app_connection_requests_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_app_connection_requests_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_app_connection_requests_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_app_connection_requests_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_app_connection_requests_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_app_connection_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_app_connection_requests_references();
CREATE FUNCTION security.valid_agent_handoff_requests_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requested_by_user_id'))) AND
  ((r->>'target_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'target_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'from_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'from_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'origin_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'destination_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'destination_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'destination_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'destination_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'brief_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'brief_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_handoff_requests_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_handoff_requests_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_handoff_requests_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_handoff_requests_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_handoff_requests_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_handoff_requests_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_handoff_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_handoff_requests_references();
CREATE FUNCTION security.valid_run_checkpoints_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'consumed_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'consumed_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_checkpoints_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_checkpoints_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_checkpoints_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_checkpoints_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_checkpoints_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_checkpoints_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_checkpoints"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_checkpoints_references();
CREATE FUNCTION security.valid_run_tool_effects_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_tool_effects_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_tool_effects_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_tool_effects_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_tool_effects_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_tool_effects_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_tool_effects_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_tool_effects"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_tool_effects_references();
CREATE FUNCTION security.valid_run_document_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'parent_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'parent_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'override_space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'override_space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'override_parent_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'override_parent_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_document_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_document_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_document_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_document_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_document_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_document_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_document_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_document_sessions_references();
CREATE FUNCTION security.valid_run_document_chunks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'session_id' IS NULL OR EXISTS(SELECT 1 FROM public."run_document_sessions" t WHERE t."id"::text=r->>'session_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_document_chunks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_document_chunks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_document_chunks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_document_chunks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_document_chunks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_document_chunks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_document_chunks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_document_chunks_references();
CREATE FUNCTION security.valid_run_thinking_chunks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_thinking_chunks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_thinking_chunks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_thinking_chunks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_thinking_chunks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_thinking_chunks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_thinking_chunks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_thinking_chunks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_thinking_chunks_references();
CREATE FUNCTION security.valid_run_thread_pending_messages_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_delivery_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_trigger_deliveries" t WHERE t."id"::text=r->>'trigger_delivery_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'mailbox_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_mailbox_messages" t WHERE t."id"::text=r->>'mailbox_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_user_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'todo_template_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_todo_templates" t WHERE t."id"::text=r->>'todo_template_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_thread_pending_messages_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_thread_pending_messages_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_thread_pending_messages_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_thread_pending_messages_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_thread_pending_messages_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_thread_pending_messages_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_thread_pending_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_thread_pending_messages_references();
CREATE FUNCTION security.valid_agent_triggers_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_installation_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_installations" t WHERE t."id"::text=r->>'workflow_installation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'target_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'target_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'target_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'target_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'scope_project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'scope_board_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'scope_board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (((r->>'scope_ref' IS NULL AND r->>'scope_kind' IS NULL) OR (r->>'scope_ref' IS NOT NULL AND (CASE r->>'scope_kind' WHEN 'organization' THEN (r->>'scope_ref'=r->>'organization_id') WHEN 'comms_endpoint' THEN (EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'scope_ref' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_triggers_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_triggers_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_triggers_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_triggers_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_triggers_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_triggers_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_triggers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_triggers_references();
CREATE FUNCTION security.valid_agent_trigger_deliveries_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_trigger_deliveries_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_trigger_deliveries_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_trigger_deliveries_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_trigger_deliveries_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_trigger_deliveries_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_trigger_deliveries_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_trigger_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_trigger_deliveries_references();
CREATE FUNCTION security.valid_agent_trigger_subject_threads_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_trigger_subject_threads_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_trigger_subject_threads_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_trigger_subject_threads_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_trigger_subject_threads_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_trigger_subject_threads_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_trigger_subject_threads_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_trigger_subject_threads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_trigger_subject_threads_references();
CREATE FUNCTION security.valid_agent_ticket_work_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'policy_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_standing_policies" t WHERE t."id"::text=r->>'policy_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'started_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'started_by_user_id'))) AND
  ((r->>'started_by_event_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_events" t WHERE t."id"::text=r->>'started_by_event_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_ticket_work_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_ticket_work_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_ticket_work_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_ticket_work_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_ticket_work_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_ticket_work_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_ticket_work"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_ticket_work_references();
CREATE FUNCTION security.valid_agent_reminders_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'work_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_ticket_work" t WHERE t."id"::text=r->>'work_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'created_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_reminders_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_reminders_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_reminders_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_reminders_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_reminders_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_reminders_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_reminders"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_reminders_references();
CREATE FUNCTION security.valid_plans_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'created_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'created_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_plans_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_plans_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_plans_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_plans_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_plans_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_plans_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."plans"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_plans_references();
CREATE FUNCTION security.valid_agent_todo_templates_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  ((r->>'proposed_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'proposed_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_todo_templates_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_todo_templates_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_todo_templates_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_todo_templates_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_todo_templates_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_todo_templates_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_todo_templates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_todo_templates_references();
CREATE FUNCTION security.valid_agent_todos_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR r->>'template_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_todo_templates" t WHERE t."agent_id"::text=r->>'agent_id' AND t."id"::text=r->>'template_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'active_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'active_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_todos_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_todos_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_todos_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_todos_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_todos_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_todos_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_todos"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_todos_references();
CREATE FUNCTION security.valid_agent_todo_steps_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'todo_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_todos" t WHERE t."id"::text=r->>'todo_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (((r->>'updated_by_actor_id' IS NULL AND r->>'updated_by_actor_type' IS NULL) OR (r->>'updated_by_actor_id' IS NOT NULL AND (CASE r->>'updated_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'updated_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'updated_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_todo_steps_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_todo_steps_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_todo_steps_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_todo_steps_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_todo_steps_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_todo_steps_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_todo_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_todo_steps_references();
CREATE FUNCTION security.valid_plan_steps_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'plan_id' IS NULL OR EXISTS(SELECT 1 FROM public."plans" t WHERE t."id"::text=r->>'plan_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'assigned_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'assigned_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_plan_steps_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_plan_steps_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_plan_steps_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_plan_steps_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_plan_steps_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_plan_steps_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."plan_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_plan_steps_references();
CREATE FUNCTION security.valid_agent_mailbox_messages_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_set_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_sets" t WHERE t."id"::text=r->>'task_set_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'plan_id' IS NULL OR EXISTS(SELECT 1 FROM public."plans" t WHERE t."id"::text=r->>'plan_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'plan_step_id' IS NULL OR EXISTS(SELECT 1 FROM public."plan_steps" t WHERE t."id"::text=r->>'plan_step_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_step_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_step_runs" t WHERE t."id"::text=r->>'workflow_step_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (((r->>'actor_id' IS NULL AND r->>'actor_type' IS NULL) OR (r->>'actor_id' IS NOT NULL AND (CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)))) AND
  ((r->>'from_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'from_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'to_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'to_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_mailbox_messages_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_mailbox_messages_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_mailbox_messages_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_mailbox_messages_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_mailbox_messages_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_mailbox_messages_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_mailbox_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_mailbox_messages_references();
CREATE FUNCTION security.valid_workflow_templates_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'created_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'created_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_workflow_templates_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_workflow_templates_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_templates_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_workflow_templates_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_workflow_templates_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_workflow_templates_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."workflow_templates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_templates_references();
CREATE FUNCTION security.valid_workflow_installations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'workflow_template_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_templates" t WHERE t."id"::text=r->>'workflow_template_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((CASE r->>'created_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'created_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_workflow_installations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_workflow_installations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_installations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_workflow_installations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_workflow_installations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_workflow_installations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."workflow_installations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_installations_references();
CREATE FUNCTION security.valid_workflow_state_entries_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'workflow_installation_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_installations" t WHERE t."id"::text=r->>'workflow_installation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_step_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_step_runs" t WHERE t."id"::text=r->>'workflow_step_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_workflow_state_entries_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_workflow_state_entries_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_state_entries_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_workflow_state_entries_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_workflow_state_entries_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_workflow_state_entries_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."workflow_state_entries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_state_entries_references();
CREATE FUNCTION security.valid_workflow_runs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'installation_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_installations" t WHERE t."id"::text=r->>'installation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'trigger_delivery_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_trigger_deliveries" t WHERE t."id"::text=r->>'trigger_delivery_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'parent_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'parent_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'retried_from_workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'retried_from_workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'plan_id' IS NULL OR EXISTS(SELECT 1 FROM public."plans" t WHERE t."id"::text=r->>'plan_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'plan_step_id' IS NULL OR EXISTS(SELECT 1 FROM public."plan_steps" t WHERE t."id"::text=r->>'plan_step_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'origin_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'origin_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'origin_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'reply_root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'reply_root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (((r->>'retried_by_actor_id' IS NULL AND r->>'retried_by_actor_type' IS NULL) OR (r->>'retried_by_actor_id' IS NOT NULL AND (CASE r->>'retried_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'retried_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'retried_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'retried_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'retried_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'retried_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'retried_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)))) AND
  ((CASE r->>'started_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'started_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'started_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'started_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'started_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'started_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'started_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_workflow_runs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_workflow_runs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_runs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_workflow_runs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_workflow_runs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_workflow_runs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."workflow_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_runs_references();
CREATE FUNCTION security.valid_workflow_step_runs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'assigned_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'assigned_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'agent_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_workflow_step_runs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_workflow_step_runs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_step_runs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_workflow_step_runs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_workflow_step_runs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_workflow_step_runs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."workflow_step_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_step_runs_references();
CREATE FUNCTION security.valid_execution_environment_templates_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'created_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'created_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_execution_environment_templates_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_execution_environment_templates_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_environment_templates_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_execution_environment_templates_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_execution_environment_templates_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_execution_environment_templates_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."execution_environment_templates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_environment_templates_references();
CREATE FUNCTION security.valid_execution_environment_instances_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'template_id' IS NULL OR EXISTS(SELECT 1 FROM public."execution_environment_templates" t WHERE t."id"::text=r->>'template_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_step_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_step_runs" t WHERE t."id"::text=r->>'workflow_step_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'launched_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'launched_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'launched_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'launched_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'launched_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'launched_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'launched_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_execution_environment_instances_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_execution_environment_instances_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_environment_instances_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_execution_environment_instances_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_execution_environment_instances_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_execution_environment_instances_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."execution_environment_instances"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_environment_instances_references();
CREATE FUNCTION security.valid_execution_runners_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))),false)
$references$;
ALTER FUNCTION security.valid_execution_runners_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_execution_runners_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_runners_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_execution_runners_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_execution_runners_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_execution_runners_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."execution_runners"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_runners_references();
CREATE FUNCTION security.valid_execution_leases_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'instance_id' IS NULL OR EXISTS(SELECT 1 FROM public."execution_environment_instances" t WHERE t."id"::text=r->>'instance_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'runner_id' IS NULL OR EXISTS(SELECT 1 FROM public."execution_runners" t WHERE t."id"::text=r->>'runner_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_execution_leases_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_execution_leases_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_leases_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_execution_leases_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_execution_leases_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_execution_leases_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."execution_leases"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_leases_references();
CREATE FUNCTION security.valid_execution_usage_ledger_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'instance_id' IS NULL OR EXISTS(SELECT 1 FROM public."execution_environment_instances" t WHERE t."id"::text=r->>'instance_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'template_id' IS NULL OR EXISTS(SELECT 1 FROM public."execution_environment_templates" t WHERE t."id"::text=r->>'template_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t."id"::text=r->>'workflow_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'workflow_step_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."workflow_step_runs" t WHERE t."id"::text=r->>'workflow_step_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_execution_usage_ledger_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_execution_usage_ledger_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_usage_ledger_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_execution_usage_ledger_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_execution_usage_ledger_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_execution_usage_ledger_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."execution_usage_ledger"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_usage_ledger_references();
CREATE FUNCTION security.valid_resource_locks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'plan_id' IS NULL OR EXISTS(SELECT 1 FROM public."plans" t WHERE t."id"::text=r->>'plan_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_resource_locks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_resource_locks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_resource_locks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_resource_locks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_resource_locks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_resource_locks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."resource_locks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_resource_locks_references();
CREATE FUNCTION security.valid_tool_registry_entries_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'bundle_id' IS NULL OR EXISTS(SELECT 1 FROM public."tool_bundles" t WHERE t."id"::text=r->>'bundle_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'mcp_instance_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t."id"::text=r->>'mcp_instance_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_TOOL') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_tool_registry_entries_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_tool_registry_entries_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_registry_entries_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_tool_registry_entries_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_tool_registry_entries_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_tool_registry_entries_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."tool_registry_entries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_registry_entries_references();
CREATE FUNCTION security.valid_mcp_catalog_entries_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  ((r->>'reviewed_by' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'reviewed_by'))) AND
  ((r->>'icon_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'icon_attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'data_kind' NOT IN ('TEAM_CATALOG_ENTRY') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_mcp_catalog_entries_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_catalog_entries_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_catalog_entries_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_catalog_entries_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_catalog_entries_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_catalog_entries_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_catalog_entries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_catalog_entries_references();
CREATE FUNCTION security.valid_mcp_catalog_organization_locks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))) AND
  ((r->>'catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t."id"::text=r->>'catalog_entry_id' AND t.isolation_state='active' AND (((t."organization_id"::text=NULL::text AND t."team_id"::text=NULL::text AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=NULL::text))))))),false)
$references$;
ALTER FUNCTION security.valid_mcp_catalog_organization_locks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_catalog_organization_locks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_catalog_organization_locks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_catalog_organization_locks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_catalog_organization_locks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_catalog_organization_locks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_catalog_organization_locks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_catalog_organization_locks_references();
CREATE FUNCTION security.valid_mcp_registry_sync_runs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_mcp_registry_sync_runs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_registry_sync_runs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_registry_sync_runs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_registry_sync_runs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_registry_sync_runs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_registry_sync_runs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_registry_sync_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_registry_sync_runs_references();
CREATE FUNCTION security.valid_mcp_server_health_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t."id"::text=r->>'catalog_entry_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'data_kind' NOT IN ('TEAM_CATALOG_HEALTH') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_mcp_server_health_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_server_health_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_server_health_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_server_health_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_server_health_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_server_health_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_server_health"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_server_health_references();
CREATE FUNCTION security.valid_mcp_server_instances_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t."id"::text=r->>'catalog_entry_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'system' THEN (false) WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mcp_server_instances_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_server_instances_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_server_instances_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_server_instances_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_server_instances_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_server_instances_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_server_instances"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_server_instances_references();
CREATE FUNCTION security.valid_mcp_server_credential_overrides_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'instance_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t."id"::text=r->>'instance_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'principal_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'principal_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'principal_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'principal_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'principal_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'principal_id'=r->>'organization_id') ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mcp_server_credential_overrides_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_server_credential_overrides_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_server_credential_overrides_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_server_credential_overrides_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_server_credential_overrides_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_server_credential_overrides_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_server_credential_overrides"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_server_credential_overrides_references();
CREATE FUNCTION security.valid_tool_bundles_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_tool_bundles_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_tool_bundles_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_bundles_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_tool_bundles_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_tool_bundles_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_tool_bundles_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."tool_bundles"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_bundles_references();
CREATE FUNCTION security.valid_tool_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'tool_id' IS NULL OR EXISTS(SELECT 1 FROM public."tool_registry_entries" t WHERE t."id"::text=r->>'tool_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_TOOL')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_tool_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_tool_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_tool_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_tool_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_tool_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."tool_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_grants_references();
CREATE FUNCTION security.valid_temporary_context_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'created_by_actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'created_by_actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'created_by_actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'created_by_actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_temporary_context_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_temporary_context_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_temporary_context_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_temporary_context_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_temporary_context_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_temporary_context_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."temporary_context_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_temporary_context_sessions_references();
CREATE FUNCTION security.valid_tasks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'board_id' IS NULL OR EXISTS(SELECT 1 FROM public."boards" t WHERE t."id"::text=r->>'board_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'iteration_id' IS NULL OR EXISTS(SELECT 1 FROM public."iterations" t WHERE t."id"::text=r->>'iteration_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'assignee_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'assignee_user_id'))) AND
  ((r->>'assignee_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'assignee_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  ((r->>'parent_task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'parent_task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'type_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_types" t WHERE t."id"::text=r->>'type_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_tasks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_tasks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tasks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_tasks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_tasks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_tasks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."tasks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tasks_references();
CREATE FUNCTION security.valid_task_embeddings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_embeddings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_embeddings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_embeddings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_embeddings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_embeddings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_embeddings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_embeddings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_embeddings_references();
CREATE FUNCTION security.valid_task_checklists_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  ((r->>'source_template_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_todo_templates" t WHERE t."id"::text=r->>'source_template_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_checklists_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_checklists_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_checklists_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_checklists_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_checklists_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_checklists_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_checklists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_checklists_references();
CREATE FUNCTION security.valid_task_checklist_steps_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'checklist_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_checklists" t WHERE t."id"::text=r->>'checklist_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_checklist_steps_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_checklist_steps_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_checklist_steps_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_checklist_steps_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_checklist_steps_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_checklist_steps_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_checklist_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_checklist_steps_references();
CREATE FUNCTION security.valid_task_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_events_references();
CREATE FUNCTION security.valid_tool_calls_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'executor_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_bindings" t WHERE t."id"::text=r->>'executor_binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'parent_tool_call_id' IS NULL OR EXISTS(SELECT 1 FROM public."tool_calls" t WHERE t."id"::text=r->>'parent_tool_call_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_tool_calls_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_tool_calls_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_calls_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_tool_calls_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_tool_calls_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_tool_calls_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."tool_calls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_calls_references();
CREATE FUNCTION security.valid_queue_jobs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_queue_jobs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_queue_jobs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_queue_jobs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_queue_jobs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_queue_jobs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_queue_jobs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."queue_jobs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_queue_jobs_references();
CREATE FUNCTION security.valid_executors_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'pairing_owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'pairing_owner_user_id'))) AND
  ((r->>'project_id' IS NULL OR r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t."organization_id"::text=r->>'organization_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'pairing_team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'pairing_team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executors_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executors_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executors_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executors_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executors_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executors_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executors"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executors_references();
CREATE FUNCTION security.valid_executor_team_access_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_team_access_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_team_access_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_team_access_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_team_access_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_team_access_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_team_access_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_team_access"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_team_access_references();
CREATE FUNCTION security.valid_executor_project_access_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_project_access_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_project_access_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_project_access_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_project_access_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_project_access_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_project_access_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_project_access"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_project_access_references();
CREATE FUNCTION security.valid_executor_host_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_host_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_host_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_host_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_host_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_host_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_host_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_host_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_host_sessions_references();
CREATE FUNCTION security.valid_executor_host_session_shares_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR r->>'session_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_host_sessions" t WHERE t."executor_id"::text=r->>'executor_id' AND t."session_id"::text=r->>'session_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_host_session_shares_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_host_session_shares_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_host_session_shares_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_host_session_shares_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_host_session_shares_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_host_session_shares_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_host_session_shares"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_host_session_shares_references();
CREATE FUNCTION security.valid_executor_pairing_codes_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_pairing_codes_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_pairing_codes_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_pairing_codes_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_pairing_codes_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_pairing_codes_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_pairing_codes_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_pairing_codes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_pairing_codes_references();
CREATE FUNCTION security.valid_executor_enrollments_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_enrollments_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_enrollments_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_enrollments_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_enrollments_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_enrollments_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_enrollments_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_enrollments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_enrollments_references();
CREATE FUNCTION security.valid_executor_capability_revisions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'reviewed_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'reviewed_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_capability_revisions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_capability_revisions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_capability_revisions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_capability_revisions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_capability_revisions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_capability_revisions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_capability_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_capability_revisions_references();
CREATE FUNCTION security.valid_executor_private_assignments_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_private_assignments_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_private_assignments_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_private_assignments_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_private_assignments_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_private_assignments_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_private_assignments_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_private_assignments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_private_assignments_references();
CREATE FUNCTION security.valid_executor_agent_operation_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'updated_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'updated_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_agent_operation_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_agent_operation_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_agent_operation_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_agent_operation_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_agent_operation_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_agent_operation_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_agent_operation_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_agent_operation_grants_references();
CREATE FUNCTION security.valid_executor_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'control_lease_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'control_lease_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_sessions_references();
CREATE FUNCTION security.valid_executor_bindings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'capability_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_capability_revisions" t WHERE t."id"::text=r->>'capability_revision_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'session_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_sessions" t WHERE t."id"::text=r->>'session_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'lease_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_conversation_leases" t WHERE t."id"::text=r->>'lease_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'standing_policy_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_standing_policies" t WHERE t."id"::text=r->>'standing_policy_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'ticket_work_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_ticket_work" t WHERE t."id"::text=r->>'ticket_work_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_bindings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_bindings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_bindings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_bindings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_bindings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_bindings_references();
CREATE FUNCTION security.valid_executor_conversation_leases_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'actor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_user_id'))) AND
  ((r->>'ended_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'ended_by_user_id'))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'root_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'root_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'launch_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'launch_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_conversation_leases_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_conversation_leases_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_conversation_leases_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_conversation_leases_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_conversation_leases_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_conversation_leases_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_conversation_leases"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_conversation_leases_references();
CREATE FUNCTION security.valid_executor_coding_session_close_requests_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requested_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_coding_session_close_requests_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_coding_session_close_requests_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_coding_session_close_requests_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_coding_session_close_requests_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_coding_session_close_requests_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_coding_session_close_requests_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_coding_session_close_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_coding_session_close_requests_references();
CREATE FUNCTION security.valid_executor_availability_candidates_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'capability_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_capability_revisions" t WHERE t."id"::text=r->>'capability_revision_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'actor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_availability_candidates_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_availability_candidates_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_availability_candidates_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_availability_candidates_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_availability_candidates_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_availability_candidates_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_availability_candidates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_availability_candidates_references();
CREATE FUNCTION security.valid_executor_standing_policies_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_user_id'))) AND
  ((r->>'trigger_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t."id"::text=r->>'trigger_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'ended_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'ended_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_standing_policies_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_standing_policies_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_standing_policies_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_standing_policies_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_standing_policies_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_standing_policies_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_standing_policies"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_standing_policies_references();
CREATE FUNCTION security.valid_executor_standing_policy_executors_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'policy_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_standing_policies" t WHERE t."id"::text=r->>'policy_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_standing_policy_executors_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_standing_policy_executors_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_standing_policy_executors_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_standing_policy_executors_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_standing_policy_executors_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_standing_policy_executors_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_standing_policy_executors"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_standing_policy_executors_references();
CREATE FUNCTION security.valid_executor_standing_policy_daily_spend_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'policy_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_standing_policies" t WHERE t."id"::text=r->>'policy_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_standing_policy_daily_spend_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_standing_policy_daily_spend_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_standing_policy_daily_spend_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_standing_policy_daily_spend_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_standing_policy_daily_spend_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_standing_policy_daily_spend_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_standing_policy_daily_spend"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_standing_policy_daily_spend_references();
CREATE FUNCTION security.valid_executor_commands_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_bindings" t WHERE t."id"::text=r->>'binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'queue_job_id' IS NULL OR EXISTS(SELECT 1 FROM public."queue_jobs" t WHERE t."id"::text=r->>'queue_job_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CONTENT_JOB'))))) AND
  ((r->>'tool_call_id' IS NULL OR EXISTS(SELECT 1 FROM public."tool_calls" t WHERE t."id"::text=r->>'tool_call_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_commands_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_commands_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_commands_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_commands_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_commands_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_commands_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_commands"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_commands_references();
CREATE FUNCTION security.valid_executor_continuations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_bindings" t WHERE t."id"::text=r->>'binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'actor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_continuations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_continuations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_continuations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_continuations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_continuations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_continuations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_continuations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_continuations_references();
CREATE FUNCTION security.valid_executor_daemon_challenges_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_executor_daemon_challenges_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_executor_daemon_challenges_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_daemon_challenges_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_executor_daemon_challenges_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_executor_daemon_challenges_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_executor_daemon_challenges_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."executor_daemon_challenges"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_daemon_challenges_references();
CREATE FUNCTION security.valid_policy_rules_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope' WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'tool' THEN (EXISTS(SELECT 1 FROM public."tool_registry_entries" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_TOOL')) OR (t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id')))))) WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) ELSE false END)) AND
  ((r->>'data_kind' NOT IN ('TEAM_POLICY') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_policy_rules_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_policy_rules_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_policy_rules_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_policy_rules_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_policy_rules_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_policy_rules_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."policy_rules"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_policy_rules_references();
CREATE FUNCTION security.valid_policy_bindings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'policy_rule_id' IS NULL OR EXISTS(SELECT 1 FROM public."policy_rules" t WHERE t."id"::text=r->>'policy_rule_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_POLICY')) OR (t.data_kind IN ('ORG_ACCESS_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  ((r->>'data_kind' NOT IN ('TEAM_BINDING') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_policy_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_policy_bindings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_policy_bindings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_policy_bindings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_policy_bindings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_policy_bindings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."policy_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_policy_bindings_references();
CREATE FUNCTION security.valid_approval_requests_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_access_credential_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_access_credentials" t WHERE t."id"::text=r->>'agent_access_credential_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (((r->>'agent_id' IS NULL)<>(r->>'agent_access_credential_id' IS NULL) AND r->>'requester_id'=COALESCE(r->>'agent_id',r->>'agent_access_credential_id'))) AND
  ((r->>'required_approver_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'required_approver_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_approval_requests_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_approval_requests_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_approval_requests_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_approval_requests_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_approval_requests_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_approval_requests_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."approval_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_approval_requests_references();
CREATE FUNCTION security.valid_audit_logs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'owning_team_id' AND t.id::text=r->>'owning_team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_audit_logs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_audit_logs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_audit_logs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_audit_logs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_audit_logs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_audit_logs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."audit_logs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_audit_logs_references();
CREATE FUNCTION security.valid_token_ledger_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'provider_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_providers" t WHERE t."id"::text=r->>'provider_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROVIDER')) OR (t.data_kind IN ('ORG_PROVIDER_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'model_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_models" t WHERE t."id"::text=r->>'model_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_MODEL')) OR (t.data_kind IN ('ORG_MODEL_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  ((r->>'pricing_profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."model_pricing_profiles" t WHERE t."id"::text=r->>'pricing_profile_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PRICE_PROFILE')) OR (t.data_kind IN ('APPROVED_RATE_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'model_subscription_id' IS NULL OR EXISTS(SELECT 1 FROM public."model_subscriptions" t WHERE t."id"::text=r->>'model_subscription_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'local_inference_host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'local_inference_binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_token_ledger_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_token_ledger_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_token_ledger_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_token_ledger_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_token_ledger_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_token_ledger_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."token_ledger_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_token_ledger_events_references();
CREATE FUNCTION security.valid_budgets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) ELSE false END)) AND
  ((r->>'data_kind' NOT IN ('TEAM_CAP') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_budgets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_budgets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_budgets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_budgets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_budgets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_budgets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."budgets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_budgets_references();
CREATE FUNCTION security.valid_budget_alerts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_budget_alerts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_budget_alerts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_budget_alerts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_budget_alerts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_budget_alerts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_budget_alerts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."budget_alerts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_budget_alerts_references();
CREATE FUNCTION security.valid_budget_reservations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'scope_type' WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_budget_reservations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_budget_reservations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_budget_reservations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_budget_reservations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_budget_reservations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_budget_reservations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."budget_reservations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_budget_reservations_references();
CREATE FUNCTION security.valid_model_pricing_profiles_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_PRICE_PROFILE') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_model_pricing_profiles_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_pricing_profiles_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_pricing_profiles_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_model_pricing_profiles_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_model_pricing_profiles_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_pricing_profiles_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."model_pricing_profiles"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_pricing_profiles_references();
CREATE FUNCTION security.valid_connector_usage_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  ((r->>'connector_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t."id"::text=r->>'connector_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_connector_usage_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_connector_usage_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_connector_usage_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_connector_usage_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_connector_usage_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_connector_usage_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."connector_usage_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_connector_usage_events_references();
CREATE FUNCTION security.valid_storage_usage_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'uploader_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'uploader_id'))) AND
  ((r->>'attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_storage_usage_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_storage_usage_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_storage_usage_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_storage_usage_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_storage_usage_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_storage_usage_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."storage_usage_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_storage_usage_events_references();
CREATE FUNCTION security.valid_thoughts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'owner_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'owner_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'owner_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'owner_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (((r->>'audience_id' IS NULL AND r->>'audience_type' IS NULL) OR (r->>'audience_id' IS NOT NULL AND (CASE r->>'audience_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'audience_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'audience_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'audience_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'audience_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'audience_id'=r->>'organization_id') ELSE false END)))) AND
  ((r->>'private_to_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'private_to_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thoughts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thoughts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thoughts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thoughts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thoughts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thoughts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thoughts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thoughts_references();
CREATE FUNCTION security.valid_knowledge_spaces_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'owner_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'owner_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'private_to_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'private_to_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_spaces_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_spaces_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_spaces_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_spaces_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_spaces_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_spaces_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_spaces"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_spaces_references();
CREATE FUNCTION security.valid_knowledge_space_members_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_space_members_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_space_members_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_space_members_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_space_members_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_space_members_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_space_members_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_space_members"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_space_members_references();
CREATE FUNCTION security.valid_knowledge_pages_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'parent_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'parent_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'published_version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'published_version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'private_to_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'private_to_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_pages_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_pages_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_pages_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_pages_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_pages_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_pages_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_pages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_pages_references();
CREATE FUNCTION security.valid_spreadsheet_heads_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'snapshot_version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'snapshot_version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_spreadsheet_heads_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_spreadsheet_heads_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_spreadsheet_heads_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_spreadsheet_heads_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_spreadsheet_heads_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_spreadsheet_heads_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."spreadsheet_heads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_spreadsheet_heads_references();
CREATE FUNCTION security.valid_spreadsheet_op_batches_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_credential_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_access_credentials" t WHERE t."id"::text=r->>'agent_credential_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_spreadsheet_op_batches_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_spreadsheet_op_batches_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_spreadsheet_op_batches_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_spreadsheet_op_batches_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_spreadsheet_op_batches_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_spreadsheet_op_batches_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."spreadsheet_op_batches"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_spreadsheet_op_batches_references();
CREATE FUNCTION security.valid_knowledge_page_shares_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'grantee_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'grantee_user_id'))) AND
  ((r->>'space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_shares_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_shares_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_shares_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_shares_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_shares_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_shares_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_shares"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_shares_references();
CREATE FUNCTION security.valid_knowledge_page_versions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'author_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_versions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_versions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_versions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_versions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_versions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_versions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_versions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_versions_references();
CREATE FUNCTION security.valid_knowledge_document_evidence_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'source_type' WHEN 'message' THEN (EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'document_version' THEN (EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'run' THEN (EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'outcome' THEN (false) ELSE false END) AND ((r->>'source_type'='document_version' AND r->>'source_version_id'=r->>'source_id') OR (r->>'source_type' IN ('message','run') AND r->>'source_version_id' IS NULL))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_document_evidence_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_document_evidence_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_document_evidence_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_document_evidence_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_document_evidence_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_document_evidence_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_document_evidence"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_document_evidence_references();
CREATE FUNCTION security.valid_agent_core_documents_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_core_documents_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_core_documents_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_core_documents_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_core_documents_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_core_documents_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_core_documents_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_core_documents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_core_documents_references();
CREATE FUNCTION security.valid_personal_agent_core_overlays_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_personal_agent_core_overlays_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_personal_agent_core_overlays_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_personal_agent_core_overlays_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_personal_agent_core_overlays_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_personal_agent_core_overlays_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_personal_agent_core_overlays_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."personal_agent_core_overlays"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_personal_agent_core_overlays_references();
CREATE FUNCTION security.valid_run_core_document_snapshots_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_run_core_document_snapshots_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_run_core_document_snapshots_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_core_document_snapshots_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_run_core_document_snapshots_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_run_core_document_snapshots_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_run_core_document_snapshots_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."run_core_document_snapshots"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_core_document_snapshots_references();
CREATE FUNCTION security.valid_agent_core_document_migrations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_core_document_migrations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_core_document_migrations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_core_document_migrations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_core_document_migrations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_core_document_migrations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_core_document_migrations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_core_document_migrations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_core_document_migrations_references();
CREATE FUNCTION security.valid_knowledge_page_version_basis_scopes_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email' THEN (EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'email_conversation' THEN (EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_version_basis_scopes_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_version_basis_scopes_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_version_basis_scopes_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_version_basis_scopes_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_version_basis_scopes_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_version_basis_scopes_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_version_basis_scopes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_version_basis_scopes_references();
CREATE FUNCTION security.valid_knowledge_page_version_disclosure_sources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'source_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'source_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'source_author_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_version_disclosure_sources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_version_disclosure_sources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_version_disclosure_sources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_version_disclosure_sources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_version_disclosure_sources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_version_disclosure_sources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_version_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_version_disclosure_sources_references();
CREATE FUNCTION security.valid_knowledge_page_chunks_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'private_to_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'private_to_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_chunks_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_chunks_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_chunks_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_chunks_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_chunks_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_chunks_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_chunks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_chunks_references();
CREATE FUNCTION security.valid_knowledge_page_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'source_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'source_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'target_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'target_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_links_references();
CREATE FUNCTION security.valid_page_labels_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_page_labels_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_page_labels_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_page_labels_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_page_labels_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_page_labels_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_page_labels_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."page_labels"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_page_labels_references();
CREATE FUNCTION security.valid_knowledge_page_annotations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'parent_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_annotations" t WHERE t."id"::text=r->>'parent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'space_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'space_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'author_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  ((r->>'delegated_by_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'delegated_by_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'anchor_version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'anchor_version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (((r->>'resolved_by_id' IS NULL AND r->>'resolved_by_type' IS NULL) OR (r->>'resolved_by_id' IS NOT NULL AND (CASE r->>'resolved_by_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'resolved_by_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'resolved_by_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_annotations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_annotations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_annotations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_annotations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_annotations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_annotations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_annotations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_annotations_references();
CREATE FUNCTION security.valid_knowledge_page_annotation_reactions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'annotation_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_annotations" t WHERE t."id"::text=r->>'annotation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_knowledge_page_annotation_reactions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_knowledge_page_annotation_reactions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_annotation_reactions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_knowledge_page_annotation_reactions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_knowledge_page_annotation_reactions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_knowledge_page_annotation_reactions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."knowledge_page_annotation_reactions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_annotation_reactions_references();
CREATE FUNCTION security.valid_thought_reasonings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thought_id' IS NULL OR EXISTS(SELECT 1 FROM public."thoughts" t WHERE t."id"::text=r->>'thought_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thought_reasonings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thought_reasonings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_reasonings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thought_reasonings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thought_reasonings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thought_reasonings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thought_reasonings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_reasonings_references();
CREATE FUNCTION security.valid_thought_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."thoughts" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'target_id' IS NULL OR EXISTS(SELECT 1 FROM public."thoughts" t WHERE t."id"::text=r->>'target_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thought_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thought_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thought_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thought_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thought_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thought_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_links_references();
CREATE FUNCTION security.valid_thought_audit_logs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thought_id' IS NULL OR EXISTS(SELECT 1 FROM public."thoughts" t WHERE t."id"::text=r->>'thought_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'actor_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'service' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) WHEN 'system' THEN (r->>'actor_id' IN ('executor-pairing','executor-lease-expiry','spreadsheet-compaction','worker.attachment-thumbnail','mailbox-send-sweep','worker.dashboard-refresh','spreadsheet-engine-migrate','gmail-draft-dispatch','automatic-membership','execution-lease-sweep','worker.board-source-sync') OR (security.verified_scope()->>'principalKind'='service' AND r->>'actor_id'=security.verified_scope()->>'principalId')) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thought_audit_logs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thought_audit_logs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_audit_logs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thought_audit_logs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thought_audit_logs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thought_audit_logs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thought_audit_logs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_audit_logs_references();
CREATE FUNCTION security.valid_thought_recalls_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'thought_id' IS NULL OR EXISTS(SELECT 1 FROM public."thoughts" t WHERE t."id"::text=r->>'thought_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'requester_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requester_user_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (((r->>'output_audience_id' IS NULL AND r->>'output_audience_type' IS NULL) OR (r->>'output_audience_id' IS NOT NULL AND (CASE r->>'output_audience_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'output_audience_id')) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'output_audience_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'output_audience_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'output_audience_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'output_audience_id'=r->>'organization_id') ELSE false END)))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_thought_recalls_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_thought_recalls_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_recalls_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_thought_recalls_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_thought_recalls_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_thought_recalls_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."thought_recalls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_recalls_references();
CREATE FUNCTION security.valid_calls_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'started_by_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'started_by_id'))) AND
  ((r->>'created_via_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'created_via_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_calls_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_calls_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_calls_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_calls_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_calls_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_calls_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."calls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_calls_references();
CREATE FUNCTION security.valid_call_invites_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'call_id' IS NULL OR EXISTS(SELECT 1 FROM public."calls" t WHERE t."id"::text=r->>'call_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_call_invites_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_call_invites_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_call_invites_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_call_invites_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_call_invites_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_call_invites_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."call_invites"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_call_invites_references();
CREATE FUNCTION security.valid_call_participants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'call_id' IS NULL OR EXISTS(SELECT 1 FROM public."calls" t WHERE t."id"::text=r->>'call_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_call_participants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_call_participants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_call_participants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_call_participants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_call_participants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_call_participants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."call_participants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_call_participants_references();
CREATE FUNCTION security.valid_mcp_oauth_secret_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mcp_oauth_secret_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_oauth_secret_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_oauth_secret_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_oauth_secret_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_oauth_secret_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_oauth_secret_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_oauth_secret"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_oauth_secret_references();
CREATE FUNCTION security.valid_secrets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'scope_type' WHEN 'personal' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'scope_id')) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'scope_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'scope_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'scope_id'=r->>'organization_id') ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_secrets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_secrets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_secrets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_secrets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_secrets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_secrets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."secrets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_secrets_references();
CREATE FUNCTION security.valid_secret_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'secret_id' IS NULL OR EXISTS(SELECT 1 FROM public."secrets" t WHERE t."id"::text=r->>'secret_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'principal_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'principal_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'principal_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'principal_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'organization' THEN (r->>'principal_id'=r->>'organization_id') ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_secret_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_secret_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_secret_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_secret_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_secret_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_secret_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."secret_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_secret_grants_references();
CREATE FUNCTION security.valid_product_webhook_secrets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_product_webhook_secrets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_product_webhook_secrets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_product_webhook_secrets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_product_webhook_secrets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_product_webhook_secrets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_product_webhook_secrets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."product_webhook_secrets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_product_webhook_secrets_references();
CREATE FUNCTION security.valid_mcp_oauth_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mcp_oauth_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_oauth_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_oauth_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_oauth_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_oauth_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_oauth_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_oauth_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_oauth_states_references();
CREATE FUNCTION security.valid_mcp_oauth_clients_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_CLIENT') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_mcp_oauth_clients_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mcp_oauth_clients_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_oauth_clients_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mcp_oauth_clients_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mcp_oauth_clients_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mcp_oauth_clients_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mcp_oauth_clients"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_oauth_clients_references();
CREATE FUNCTION security.valid_attachments_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'uploader_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'uploader_id'))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'knowledge_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'knowledge_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'email_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."email_messages" t WHERE t."id"::text=r->>'email_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_comment_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_comments" t WHERE t."id"::text=r->>'task_comment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'removed_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'removed_by_user_id'))) AND
  ((r->>'removed_by_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'removed_by_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'executor_command_id' IS NULL OR EXISTS(SELECT 1 FROM public."executor_commands" t WHERE t."id"::text=r->>'executor_command_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_attachments_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_attachments_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_attachments_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_attachments_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_attachments_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_attachments_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."attachments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_attachments_references();
CREATE FUNCTION security.valid_feedback_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_feedback_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_feedback_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_feedback_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_feedback_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_feedback_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_feedback_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."feedback"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_feedback_references();
CREATE FUNCTION security.valid_device_tokens_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_device_tokens_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_device_tokens_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_device_tokens_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_device_tokens_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_device_tokens_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_device_tokens_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."device_tokens"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_device_tokens_references();
CREATE FUNCTION security.valid_web_push_subscriptions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_web_push_subscriptions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_web_push_subscriptions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_web_push_subscriptions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_web_push_subscriptions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_web_push_subscriptions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_web_push_subscriptions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."web_push_subscriptions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_web_push_subscriptions_references();
CREATE FUNCTION security.valid_push_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'updated_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'updated_by_user_id'))),false)
$references$;
ALTER FUNCTION security.valid_push_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_push_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_push_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_push_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_push_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_push_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."push_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_push_credentials_references();
CREATE FUNCTION security.valid_push_deliveries_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_push_deliveries_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_push_deliveries_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_push_deliveries_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_push_deliveries_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_push_deliveries_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_push_deliveries_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."push_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_push_deliveries_references();
CREATE FUNCTION security.valid_push_send_claims_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_push_send_claims_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_push_send_claims_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_push_send_claims_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_push_send_claims_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_push_send_claims_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_push_send_claims_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."push_send_claims"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_push_send_claims_references();
CREATE FUNCTION security.valid_comms_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_connections_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_connections_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_connections_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_connections_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_connections_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_connections_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_connections_references();
CREATE FUNCTION security.valid_gmail_draft_actions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_gmail_draft_actions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_gmail_draft_actions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_gmail_draft_actions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_gmail_draft_actions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_gmail_draft_actions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_gmail_draft_actions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."gmail_draft_actions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_gmail_draft_actions_references();
CREATE FUNCTION security.valid_send_authorization_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_send_authorization_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_send_authorization_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_send_authorization_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_send_authorization_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_send_authorization_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_send_authorization_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."send_authorization_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_send_authorization_grants_references();
CREATE FUNCTION security.valid_comms_connection_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_connection_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_connection_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_connection_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_connection_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_connection_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_connection_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_connection_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_connection_credentials_references();
CREATE FUNCTION security.valid_comms_oauth_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_oauth_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_oauth_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_oauth_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_oauth_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_oauth_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_oauth_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_oauth_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_oauth_states_references();
CREATE FUNCTION security.valid_comms_resources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_resources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_resources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_resources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_resources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_resources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_resources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_resources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_resources_references();
CREATE FUNCTION security.valid_comms_sync_jobs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'resource_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_resources" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_sync_jobs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_sync_jobs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_sync_jobs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_sync_jobs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_sync_jobs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_sync_jobs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_sync_jobs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_sync_jobs_references();
CREATE FUNCTION security.valid_comms_events_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_events_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_events_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_events_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_events_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_events_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_events_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_events_references();
CREATE FUNCTION security.valid_comms_subscriptions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'resource_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_resources" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_subscriptions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_subscriptions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_subscriptions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_subscriptions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_subscriptions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_subscriptions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_subscriptions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_subscriptions_references();
CREATE FUNCTION security.valid_bootstrap_tokens_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_bootstrap_tokens_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_bootstrap_tokens_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_bootstrap_tokens_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_bootstrap_tokens_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_bootstrap_tokens_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_bootstrap_tokens_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."bootstrap_tokens"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_bootstrap_tokens_references();
CREATE FUNCTION security.valid_rate_limit_buckets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_rate_limit_buckets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_rate_limit_buckets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_rate_limit_buckets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_rate_limit_buckets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_rate_limit_buckets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_rate_limit_buckets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."rate_limit_buckets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_rate_limit_buckets_references();
CREATE FUNCTION security.valid_dashboards_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboards_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboards_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboards_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboards_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboards_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboards_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboards_references();
CREATE FUNCTION security.valid_dashboard_data_sources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'authority_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'authority_user_id'))) AND
  ((r->>'latest_dataset_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_datasets" t WHERE t."id"::text=r->>'latest_dataset_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_data_sources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_data_sources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_data_sources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_data_sources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_data_sources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_data_sources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_data_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_data_sources_references();
CREATE FUNCTION security.valid_dashboard_datasets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_data_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_datasets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_datasets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_datasets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_datasets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_datasets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_datasets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_datasets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_datasets_references();
CREATE FUNCTION security.valid_dashboard_source_materials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_data_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'original_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'original_attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_source_materials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_source_materials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_source_materials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_source_materials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_source_materials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_source_materials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_source_materials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_source_materials_references();
CREATE FUNCTION security.valid_dashboard_widgets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'dashboard_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboards" t WHERE t."id"::text=r->>'dashboard_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_data_sources" t WHERE t."id"::text=r->>'source_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_widgets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_widgets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_widgets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_widgets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_widgets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_widgets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_widgets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_widgets_references();
CREATE FUNCTION security.valid_dashboard_widget_snapshots_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'dataset_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_datasets" t WHERE t."id"::text=r->>'dataset_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'widget_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_widgets" t WHERE t."id"::text=r->>'widget_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'dashboard_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboards" t WHERE t."id"::text=r->>'dashboard_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'taken_by_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'taken_by_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_widget_snapshots_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_widget_snapshots_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_widget_snapshots_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_widget_snapshots_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_widget_snapshots_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_widget_snapshots_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_widget_snapshots"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_widget_snapshots_references();
CREATE FUNCTION security.valid_dashboard_versions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'dashboard_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboards" t WHERE t."id"::text=r->>'dashboard_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'author_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_versions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_versions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_versions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_versions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_versions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_versions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_versions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_versions_references();
CREATE FUNCTION security.valid_dashboard_deltas_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'dashboard_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboards" t WHERE t."id"::text=r->>'dashboard_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'author_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_deltas_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_deltas_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_deltas_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_deltas_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_deltas_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_deltas_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_deltas"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_deltas_references();
CREATE FUNCTION security.valid_dashboard_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((CASE r->>'resource_type' WHEN 'dashboard' THEN (EXISTS(SELECT 1 FROM public."dashboards" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'widget' THEN (EXISTS(SELECT 1 FROM public."dashboard_widgets" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'widget_snapshot' THEN (EXISTS(SELECT 1 FROM public."dashboard_widget_snapshots" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  ((CASE r->>'subject_type' WHEN 'user' THEN (EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'subject_id')) WHEN 'agent' THEN (EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'subject_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'channel' THEN (EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'subject_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'team' THEN (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'subject_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) WHEN 'project' THEN (EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'subject_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'knowledge_space' THEN (EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t."id"::text=r->>'subject_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_grants_references();
CREATE FUNCTION security.valid_dashboard_embed_placements_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'widget_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_widgets" t WHERE t."id"::text=r->>'widget_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'widget_snapshot_id' IS NULL OR EXISTS(SELECT 1 FROM public."dashboard_widget_snapshots" t WHERE t."id"::text=r->>'widget_snapshot_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((CASE r->>'target_type' WHEN 'message' THEN (EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'target_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) WHEN 'knowledge_page_version' THEN (EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'target_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))) ELSE false END)) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_dashboard_embed_placements_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_dashboard_embed_placements_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_embed_placements_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_dashboard_embed_placements_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_dashboard_embed_placements_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_dashboard_embed_placements_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."dashboard_embed_placements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_embed_placements_references();
CREATE FUNCTION security.valid_agent_mailboxes_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'domain_id' IS NULL OR EXISTS(SELECT 1 FROM public."email_domains" t WHERE t."id"::text=r->>'domain_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG')) OR (t.data_kind IN ('ORG_DOMAIN_AUTHORITY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_mailboxes_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_mailboxes_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_mailboxes_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_mailboxes_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_mailboxes_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_mailboxes_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_mailboxes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_mailboxes_references();
CREATE FUNCTION security.valid_email_domains_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_MAIL_DOMAIN_CONFIG') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_email_domains_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_email_domains_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_email_domains_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_email_domains_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_email_domains_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_email_domains_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."email_domains"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_email_domains_references();
CREATE FUNCTION security.valid_email_conversations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'mailbox_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t."id"::text=r->>'mailbox_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_email_conversations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_email_conversations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_email_conversations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_email_conversations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_email_conversations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_email_conversations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."email_conversations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_email_conversations_references();
CREATE FUNCTION security.valid_email_messages_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'mailbox_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t."id"::text=r->>'mailbox_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'conversation_id' IS NULL OR EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t."id"::text=r->>'conversation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'sent_by_run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'sent_by_run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'approval_id' IS NULL OR EXISTS(SELECT 1 FROM public."approval_requests" t WHERE t."id"::text=r->>'approval_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_email_messages_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_email_messages_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_email_messages_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_email_messages_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_email_messages_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_email_messages_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."email_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_email_messages_references();
CREATE FUNCTION security.valid_email_suppressions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(true,false)
$references$;
ALTER FUNCTION security.valid_email_suppressions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_email_suppressions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_email_suppressions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_email_suppressions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_email_suppressions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_email_suppressions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."email_suppressions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_email_suppressions_references();
CREATE FUNCTION security.valid_voice_installations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))),false)
$references$;
ALTER FUNCTION security.valid_voice_installations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_voice_installations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_voice_installations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_voice_installations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_voice_installations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_voice_installations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."voice_installations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_voice_installations_references();
CREATE FUNCTION security.valid_voice_device_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'installation_id' IS NULL OR EXISTS(SELECT 1 FROM public."voice_installations" t WHERE t."id"::text=r->>'installation_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_voice_device_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_voice_device_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_voice_device_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_voice_device_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_voice_device_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_voice_device_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."voice_device_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_voice_device_credentials_references();
CREATE FUNCTION security.valid_voice_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'installation_id' IS NULL OR EXISTS(SELECT 1 FROM public."voice_installations" t WHERE t."id"::text=r->>'installation_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'transcript_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'transcript_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'uoa_subject' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'uoa_subject'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_voice_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_voice_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_voice_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_voice_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_voice_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_voice_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."voice_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_voice_sessions_references();
CREATE FUNCTION security.valid_model_subscriptions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_model_subscriptions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_subscriptions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscriptions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_model_subscriptions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_model_subscriptions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_subscriptions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."model_subscriptions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscriptions_references();
CREATE FUNCTION security.valid_model_subscription_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'subscription_id' IS NULL OR EXISTS(SELECT 1 FROM public."model_subscriptions" t WHERE t."id"::text=r->>'subscription_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_model_subscription_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_subscription_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscription_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_model_subscription_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_model_subscription_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_subscription_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."model_subscription_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscription_credentials_references();
CREATE FUNCTION security.valid_model_subscription_vault_tombstones_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_model_subscription_vault_tombstones_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_subscription_vault_tombstones_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscription_vault_tombstones_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_model_subscription_vault_tombstones_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_model_subscription_vault_tombstones_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_subscription_vault_tombstones_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."model_subscription_vault_tombstones"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscription_vault_tombstones_references();
CREATE FUNCTION security.valid_model_subscription_auth_states_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_model_subscription_auth_states_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_subscription_auth_states_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscription_auth_states_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_model_subscription_auth_states_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_model_subscription_auth_states_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_subscription_auth_states_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."model_subscription_auth_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscription_auth_states_references();
CREATE FUNCTION security.valid_scoped_settings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'organization_id' IS NULL OR r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'user_id'))) AND
  ((r->>'updated_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'updated_by_user_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
ALTER FUNCTION security.valid_scoped_settings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_scoped_settings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_scoped_settings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_scoped_settings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_scoped_settings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_scoped_settings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."scoped_settings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_scoped_settings_references();
CREATE FUNCTION security.valid_local_inference_hosts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'custodian_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'custodian_user_id'))) AND
  ((r->>'inference_resource_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_resources" t WHERE t."id"::text=r->>'inference_resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_local_inference_hosts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_hosts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_hosts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_hosts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_hosts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_hosts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_hosts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_hosts_references();
CREATE FUNCTION security.valid_local_inference_host_sequences_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_local_inference_host_sequences_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_host_sequences_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_host_sequences_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_host_sequences_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_host_sequences_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_host_sequences_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_host_sequences"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_host_sequences_references();
CREATE FUNCTION security.valid_local_inference_policy_versions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))),false)
$references$;
ALTER FUNCTION security.valid_local_inference_policy_versions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_policy_versions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_policy_versions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_policy_versions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_policy_versions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_policy_versions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_policy_versions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_policy_versions_references();
CREATE FUNCTION security.valid_agent_local_inference_bindings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'prepared_editor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'prepared_editor_user_id'))) AND
  ((r->>'consented_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'consented_by_user_id'))) AND
  ((r->>'prepared_editor_uoa_subject' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'prepared_editor_uoa_subject'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_local_inference_bindings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_local_inference_bindings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_local_inference_bindings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_local_inference_bindings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_local_inference_bindings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_local_inference_bindings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_local_inference_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_local_inference_bindings_references();
CREATE FUNCTION security.valid_local_inference_challenges_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_local_inference_challenges_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_challenges_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_challenges_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_challenges_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_challenges_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_challenges_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_challenges"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_challenges_references();
CREATE FUNCTION security.valid_local_inference_attempts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'resource_admission_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_resource_admissions" t WHERE t."id"::text=r->>'resource_admission_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'host_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t."id"::text=r->>'host_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_local_inference_attempts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_attempts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_attempts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_attempts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_attempts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_attempts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_attempts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_attempts_references();
CREATE FUNCTION security.valid_local_inference_frames_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'attempt_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_attempts" t WHERE t."id"::text=r->>'attempt_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_local_inference_frames_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_frames_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_frames_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_frames_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_frames_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_frames_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_frames"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_frames_references();
CREATE FUNCTION security.valid_cloud_browser_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'user_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_cloud_browser_connections_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_cloud_browser_connections_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_cloud_browser_connections_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_cloud_browser_connections_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_cloud_browser_connections_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_cloud_browser_connections_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."cloud_browser_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_cloud_browser_connections_references();
CREATE FUNCTION security.valid_cloud_browser_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."cloud_browser_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'agent_browser_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_browsers" t WHERE t."id"::text=r->>'agent_browser_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requested_by_user_id'))) AND
  ((r->>'controlled_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'controlled_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_cloud_browser_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_cloud_browser_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_cloud_browser_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_cloud_browser_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_cloud_browser_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_cloud_browser_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."cloud_browser_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_cloud_browser_sessions_references();
CREATE FUNCTION security.valid_browser_personal_access_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'user_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR r->>'agent_id' IS NULL OR r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t."agent_id"::text=r->>'agent_id' AND t."thread_id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'session_id' IS NULL OR EXISTS(SELECT 1 FROM public."cloud_browser_sessions" t WHERE t."id"::text=r->>'session_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_browser_personal_access_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_browser_personal_access_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_browser_personal_access_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_browser_personal_access_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_browser_personal_access_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_browser_personal_access_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."browser_personal_access_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_browser_personal_access_grants_references();
CREATE FUNCTION security.valid_browser_cookie_imports_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'actor_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'actor_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_browser_cookie_imports_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_browser_cookie_imports_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_browser_cookie_imports_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_browser_cookie_imports_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_browser_cookie_imports_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_browser_cookie_imports_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."browser_cookie_imports"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_browser_cookie_imports_references();
CREATE FUNCTION security.valid_agent_browsers_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."cloud_browser_connections" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'principal_user_id'))) AND
  ((r->>'handed_back_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'handed_back_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_browsers_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_browsers_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_browsers_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_browsers_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_browsers_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_browsers_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_browsers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_browsers_references();
CREATE FUNCTION security.valid_agent_browser_tabs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_browser_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_browsers" t WHERE t."id"::text=r->>'agent_browser_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_browser_tabs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_browser_tabs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_browser_tabs_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_browser_tabs_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_browser_tabs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_browser_tabs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_browser_tabs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_browser_tabs_references();
CREATE FUNCTION security.valid_agent_browser_logins_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_browser_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_browsers" t WHERE t."id"::text=r->>'agent_browser_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_browser_logins_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_browser_logins_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_browser_logins_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_browser_logins_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_browser_logins_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_browser_logins_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_browser_logins"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_browser_logins_references();
CREATE FUNCTION security.valid_mailbox_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'organization_id' IS NULL OR r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."organization_members" t WHERE t."organization_id"::text=r->>'organization_id' AND t."user_id"::text=r->>'owner_user_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mailbox_connections_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mailbox_connections_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_connections_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mailbox_connections_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mailbox_connections_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mailbox_connections_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mailbox_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_connections_references();
CREATE FUNCTION security.valid_mailbox_send_actions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."mailbox_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mailbox_send_actions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mailbox_send_actions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_send_actions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mailbox_send_actions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mailbox_send_actions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mailbox_send_actions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mailbox_send_actions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_send_actions_references();
CREATE FUNCTION security.valid_mailbox_connection_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."mailbox_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mailbox_connection_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mailbox_connection_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_connection_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mailbox_connection_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mailbox_connection_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mailbox_connection_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mailbox_connection_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_connection_credentials_references();
CREATE FUNCTION security.valid_mailbox_connection_agent_access_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."mailbox_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_mailbox_connection_agent_access_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_mailbox_connection_agent_access_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_connection_agent_access_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_mailbox_connection_agent_access_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_mailbox_connection_agent_access_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_mailbox_connection_agent_access_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."mailbox_connection_agent_access"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_connection_agent_access_references();
CREATE FUNCTION security.valid_voice_tool_calls_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'voice_session_id' IS NULL OR EXISTS(SELECT 1 FROM public."voice_sessions" t WHERE t."id"::text=r->>'voice_session_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_voice_tool_calls_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_voice_tool_calls_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_voice_tool_calls_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_voice_tool_calls_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_voice_tool_calls_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_voice_tool_calls_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."voice_tool_calls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_voice_tool_calls_references();
CREATE FUNCTION security.valid_automatic_membership_domains_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=NULL::text))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))),false)
$references$;
ALTER FUNCTION security.valid_automatic_membership_domains_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_automatic_membership_domains_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_automatic_membership_domains_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_automatic_membership_domains_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_automatic_membership_domains_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_automatic_membership_domains_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."automatic_membership_domains"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_automatic_membership_domains_references();
CREATE FUNCTION security.valid_automatic_membership_rules_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'domain_id' IS NULL OR EXISTS(SELECT 1 FROM public."automatic_membership_domains" t WHERE t."id"::text=r->>'domain_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_automatic_membership_rules_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_automatic_membership_rules_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_automatic_membership_rules_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_automatic_membership_rules_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_automatic_membership_rules_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_automatic_membership_rules_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."automatic_membership_rules"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_automatic_membership_rules_references();
CREATE FUNCTION security.valid_automatic_membership_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'rule_id' IS NULL OR EXISTS(SELECT 1 FROM public."automatic_membership_rules" t WHERE t."id"::text=r->>'rule_id' AND t.isolation_state='active' AND (t."organization_id"::text=NULL::text AND t."team_id"::text=NULL::text)))),false)
$references$;
ALTER FUNCTION security.valid_automatic_membership_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_automatic_membership_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_automatic_membership_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_automatic_membership_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_automatic_membership_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_automatic_membership_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."automatic_membership_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_automatic_membership_grants_references();
CREATE FUNCTION security.valid_automatic_membership_reconciliations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'domain_id' IS NULL OR EXISTS(SELECT 1 FROM public."automatic_membership_domains" t WHERE t."id"::text=r->>'domain_id'))) AND
  ((r->>'requested_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'requested_by_user_id'))),false)
$references$;
ALTER FUNCTION security.valid_automatic_membership_reconciliations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_automatic_membership_reconciliations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_automatic_membership_reconciliations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_automatic_membership_reconciliations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_automatic_membership_reconciliations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_automatic_membership_reconciliations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."automatic_membership_reconciliations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_automatic_membership_reconciliations_references();
CREATE FUNCTION security.valid_agent_authorization_requests_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'approved_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'approved_by_user_id'))) AND
  ((r->>'approved_organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'approved_organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'approved_project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'approved_project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'approved_team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'approved_team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_authorization_requests_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_authorization_requests_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_authorization_requests_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_authorization_requests_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_authorization_requests_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_authorization_requests_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_authorization_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_authorization_requests_references();
CREATE FUNCTION security.valid_agent_access_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_access_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_access_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_access_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_access_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_access_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_access_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_access_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_access_credentials_references();
CREATE FUNCTION security.valid_local_inference_resources_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'custodian_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'custodian_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_local_inference_resources_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_inference_resources_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_resources_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_inference_resources_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_inference_resources_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_inference_resources_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_inference_resources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_resources_references();
CREATE FUNCTION security.valid_inference_resource_admissions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'resource_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_resources" t WHERE t."id"::text=r->>'resource_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'attempt_id' IS NULL OR EXISTS(SELECT 1 FROM public."local_inference_attempts" t WHERE t."id"::text=r->>'attempt_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_inference_resource_admissions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_inference_resource_admissions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_resource_admissions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_inference_resource_admissions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_inference_resource_admissions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_inference_resource_admissions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."inference_resource_admissions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_resource_admissions_references();
CREATE FUNCTION security.valid_task_sets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'source_version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'source_version_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  ((r->>'execution_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'execution_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'execution_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'execution_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'source_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'source_attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'current_item_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_set_items" t WHERE t."id"::text=r->>'current_item_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'origin_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."messages" t WHERE t."id"::text=r->>'origin_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'output_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'output_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_sets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_sets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_sets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_sets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_sets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_sets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_sets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_sets_references();
CREATE FUNCTION security.valid_task_set_items_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'task_set_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_sets" t WHERE t."id"::text=r->>'task_set_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'output_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'output_page_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'current_attempt_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_set_attempts" t WHERE t."id"::text=r->>'current_attempt_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_set_items_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_set_items_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_items_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_set_items_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_set_items_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_set_items_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_set_items"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_items_references();
CREATE FUNCTION security.valid_task_set_attempts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'item_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_set_items" t WHERE t."id"::text=r->>'item_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'task_id' IS NULL OR EXISTS(SELECT 1 FROM public."tasks" t WHERE t."id"::text=r->>'task_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_set_attempts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_set_attempts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_attempts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_set_attempts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_set_attempts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_set_attempts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_set_attempts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_attempts_references();
CREATE FUNCTION security.valid_task_set_item_revisions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'item_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_set_items" t WHERE t."id"::text=r->>'item_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_set_item_revisions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_set_item_revisions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_item_revisions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_set_item_revisions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_set_item_revisions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_set_item_revisions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_set_item_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_item_revisions_references();
CREATE FUNCTION security.valid_task_set_steps_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'attempt_id' IS NULL OR EXISTS(SELECT 1 FROM public."task_set_attempts" t WHERE t."id"::text=r->>'attempt_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_task_set_steps_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_task_set_steps_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_steps_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_task_set_steps_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_task_set_steps_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_task_set_steps_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."task_set_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_steps_references();
CREATE FUNCTION security.valid_agent_conversation_suggestions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_agent_conversation_suggestions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_agent_conversation_suggestions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_conversation_suggestions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_agent_conversation_suggestions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_agent_conversation_suggestions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_agent_conversation_suggestions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."agent_conversation_suggestions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_conversation_suggestions_references();
CREATE FUNCTION security.valid_comms_endpoints_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'mailbox_connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."mailbox_connections" t WHERE t."id"::text=r->>'mailbox_connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'meta_page_connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_meta_page_connections" t WHERE t."id"::text=r->>'meta_page_connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'room_channel_id' IS NULL OR EXISTS(SELECT 1 FROM public."channels" t WHERE t."id"::text=r->>'room_channel_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'monitor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'monitor_user_id'))) AND
  ((r->>'sender_activated_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'sender_activated_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_endpoints_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_endpoints_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_endpoints_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_endpoints_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_endpoints_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_endpoints_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_endpoints"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_endpoints_references();
CREATE FUNCTION security.valid_comms_endpoint_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'endpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'endpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_endpoint_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_endpoint_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_endpoint_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_endpoint_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_endpoint_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_endpoint_grants_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_endpoint_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_endpoint_grants_references();
CREATE FUNCTION security.valid_comms_streams_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'endpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'endpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'identity_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contact_identities" t WHERE t."id"::text=r->>'identity_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_streams_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_streams_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_streams_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_streams_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_streams_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_streams_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_streams"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_streams_references();
CREATE FUNCTION security.valid_comms_conversations_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'agent_thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'assigned_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'assigned_user_id'))) AND
  ((r->>'previous_assigned_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'previous_assigned_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_conversations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_conversations_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_conversations_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_conversations_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_conversations_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_conversations_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_conversations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_conversations_references();
CREATE FUNCTION security.valid_comms_conversation_streams_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'conversation_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_conversations" t WHERE t."id"::text=r->>'conversation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'stream_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_streams" t WHERE t."id"::text=r->>'stream_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_conversation_streams_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_conversation_streams_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_conversation_streams_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_conversation_streams_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_conversation_streams_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_conversation_streams_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_conversation_streams"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_conversation_streams_references();
CREATE FUNCTION security.valid_comms_messages_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'conversation_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_conversations" t WHERE t."id"::text=r->>'conversation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'stream_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_streams" t WHERE t."id"::text=r->>'stream_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'send_action_id' IS NULL OR EXISTS(SELECT 1 FROM public.comms_streams s JOIN public.comms_endpoints e ON e.id=s.endpoint_id WHERE s.id::text=r->>'stream_id' AND s.isolation_state='active' AND e.isolation_state='active' AND s.organization_id::text=r->>'organization_id' AND s.team_id::text=r->>'team_id' AND e.organization_id=s.organization_id AND e.team_id=s.team_id AND e.provider='email' AND EXISTS(SELECT 1 FROM public."mailbox_send_actions" t WHERE t.connection_id=e.mailbox_connection_id AND t."id"::text=r->>'send_action_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))))) AND
  ((r->>'reply_to_message_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_messages" t WHERE t."id"::text=r->>'reply_to_message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'author_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'author_user_id'))) AND
  ((r->>'author_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_messages_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_messages_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_messages_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_messages_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_messages_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_messages_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_messages_references();
CREATE FUNCTION security.valid_comms_activities_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'endpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'endpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'conversation_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_conversations" t WHERE t."id"::text=r->>'conversation_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'message_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_messages" t WHERE t."id"::text=r->>'message_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'actor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_user_id'))) AND
  ((r->>'actor_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'actor_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_activities_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_activities_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_activities_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_activities_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_activities_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_activities_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_activities"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_activities_references();
CREATE FUNCTION security.valid_comms_meta_page_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'connected_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'connected_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_meta_page_connections_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_meta_page_connections_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_page_connections_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_meta_page_connections_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_meta_page_connections_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_meta_page_connections_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_meta_page_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_page_connections_references();
CREATE FUNCTION security.valid_comms_meta_page_credentials_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_meta_page_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_meta_page_credentials_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_meta_page_credentials_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_page_credentials_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_meta_page_credentials_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_meta_page_credentials_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_meta_page_credentials_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_meta_page_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_page_credentials_references();
CREATE FUNCTION security.valid_comms_meta_comments_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'endpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'endpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_meta_page_connections" t WHERE t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'author_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'author_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'sent_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'sent_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_meta_comments_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_meta_comments_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_comments_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_meta_comments_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_meta_comments_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_meta_comments_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_meta_comments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_comments_references();
CREATE FUNCTION security.valid_comms_meta_connect_sessions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_meta_connect_sessions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_meta_connect_sessions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_connect_sessions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_meta_connect_sessions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_meta_connect_sessions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_meta_connect_sessions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_meta_connect_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_connect_sessions_references();
CREATE FUNCTION security.valid_comms_endpoint_agent_access_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'endpoint_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t."id"::text=r->>'endpoint_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'granted_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'granted_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_endpoint_agent_access_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_endpoint_agent_access_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_endpoint_agent_access_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_endpoint_agent_access_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_endpoint_agent_access_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_endpoint_agent_access_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_endpoint_agent_access"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_endpoint_agent_access_references();
CREATE FUNCTION security.valid_comms_crm_authorities_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_crm_authorities_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_crm_authorities_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_crm_authorities_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_crm_authorities_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_crm_authorities_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_crm_authorities_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_crm_authorities"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_crm_authorities_references();
CREATE FUNCTION security.valid_comms_contacts_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'merged_into_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'merged_into_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contacts_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contacts_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contacts_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contacts_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contacts_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contacts_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contacts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contacts_references();
CREATE FUNCTION security.valid_comms_contact_identities_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contact_identities_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contact_identities_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_identities_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contact_identities_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contact_identities_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contact_identities_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contact_identities"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_identities_references();
CREATE FUNCTION security.valid_comms_contact_name_embeddings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'identity_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contact_identities" t WHERE t."id"::text=r->>'identity_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contact_name_embeddings_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contact_name_embeddings_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_name_embeddings_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contact_name_embeddings_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contact_name_embeddings_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contact_name_embeddings_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contact_name_embeddings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_name_embeddings_references();
CREATE FUNCTION security.valid_comms_contact_record_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'authority_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_crm_authorities" t WHERE t."id"::text=r->>'authority_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'linked_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'linked_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contact_record_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contact_record_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_record_links_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contact_record_links_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contact_record_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contact_record_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contact_record_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_record_links_references();
CREATE FUNCTION security.valid_comms_contact_suggestions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'other_contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'other_contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'authority_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_crm_authorities" t WHERE t."id"::text=r->>'authority_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'resolved_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'resolved_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contact_suggestions_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contact_suggestions_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_suggestions_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contact_suggestions_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contact_suggestions_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contact_suggestions_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contact_suggestions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_suggestions_references();
CREATE FUNCTION security.valid_comms_contact_judgements_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'other_contact_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'other_contact_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'origin_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'origin_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contact_judgements_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contact_judgements_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_judgements_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contact_judgements_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contact_judgements_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contact_judgements_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contact_judgements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_judgements_references();
CREATE FUNCTION security.valid_comms_contact_merges_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'survivor_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'survivor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'merged_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contacts" t WHERE t."id"::text=r->>'merged_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'suggestion_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contact_suggestions" t WHERE t."id"::text=r->>'suggestion_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'actor_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_user_id'))) AND
  ((r->'moved_identity_ids' IS NULL OR r->'moved_identity_ids'='null'::jsonb OR (jsonb_typeof(r->'moved_identity_ids')='array' AND jsonb_array_length(r->'moved_identity_ids')<=10000 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'moved_identity_ids') item WHERE jsonb_typeof(item)<>'string' OR NOT (EXISTS(SELECT 1 FROM public."comms_contact_identities" t WHERE t."id"::text=item#>>'{}' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id'))))))) AND
  ((r->>'moved_link_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contact_record_links" t WHERE t."id"::text=r->>'moved_link_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'superseded_link_id' IS NULL OR EXISTS(SELECT 1 FROM public."comms_contact_record_links" t WHERE t."id"::text=r->>'superseded_link_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'unmerged_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'unmerged_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
ALTER FUNCTION security.valid_comms_contact_merges_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_contact_merges_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_merges_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_contact_merges_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_comms_contact_merges_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_contact_merges_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."comms_contact_merges"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_merges_references();
CREATE FUNCTION security.valid_local_directory_assets_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE((EXISTS(SELECT 1 FROM public.organizations o WHERE o.id::text=r->>'organization_id' AND o.external_org_id IS NULL)) AND
  (((r->>'purpose'='local_org_brand' AND r->>'user_id' IS NULL) OR (r->>'purpose'='local_profile' AND EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'user_id' AND u.uoa_sub IS NULL)))),false)
$references$;
ALTER FUNCTION security.valid_local_directory_assets_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_local_directory_assets_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_directory_assets_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_local_directory_assets_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_local_directory_assets_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_local_directory_assets_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public."local_directory_assets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_directory_assets_references();
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_access_credentials" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_access_credentials" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_browsers" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_browsers" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_cards" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_cards" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_delegations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_delegations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_local_inference_bindings" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_local_inference_bindings" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_mailbox_messages" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_mailbox_messages" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_mailboxes" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_mailboxes" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_specialists" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_specialists" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_ticket_work" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_ticket_work" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","team_id") ON public."agent_todo_templates" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_todo_templates" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_todos" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_todos" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_trigger_deliveries" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_trigger_deliveries" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_triggers" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agent_triggers" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agents" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."agents" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."approval_requests" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."approval_requests" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."attachments" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."attachments" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."automatic_membership_domains" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."automatic_membership_domains" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."automatic_membership_rules" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."automatic_membership_rules" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","id","isolation_state","organization_id","team_id") ON public."board_columns" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."board_columns" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","isolation_state","organization_id","project_id","source_organization_id","team_id") ON public."board_share_publications" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."board_share_publications" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."board_source_connections" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."board_source_connections" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."board_sources" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."board_sources" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."boards" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."boards" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."browser_personal_access_grants" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."browser_personal_access_grants" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."budget_alerts" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."budget_alerts" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."calls" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."calls" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","isolation_state","organization_id","team_id","user_id") ON public."channel_members" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."channel_members" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."channels" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."channels" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."cloud_browser_connections" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."cloud_browser_connections" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."cloud_browser_sessions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."cloud_browser_sessions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_connections" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_connections" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_identities" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_contact_identities" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_record_links" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_contact_record_links" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_suggestions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_contact_suggestions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contacts" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_contacts" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_conversations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_conversations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_crm_authorities" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_crm_authorities" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","mailbox_connection_id","organization_id","provider","team_id") ON public."comms_endpoints" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_endpoints" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_messages" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_messages" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_meta_page_connections" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_meta_page_connections" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_resources" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_resources" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("endpoint_id","id","isolation_state","organization_id","team_id") ON public."comms_streams" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."comms_streams" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_data_sources" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."dashboard_data_sources" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_datasets" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."dashboard_datasets" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_widget_snapshots" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."dashboard_widget_snapshots" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_widgets" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."dashboard_widgets" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboards" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."dashboards" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."email_conversations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."email_conversations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."email_domains" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."email_domains" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."email_messages" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."email_messages" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."execution_environment_instances" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."execution_environment_instances" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."execution_environment_templates" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."execution_environment_templates" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."execution_runners" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."execution_runners" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_bindings" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_bindings" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_capability_revisions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_capability_revisions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_commands" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_commands" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_continuations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_continuations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_conversation_leases" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_conversation_leases" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("executor_id","isolation_state","organization_id","session_id","team_id") ON public."executor_host_sessions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_host_sessions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_sessions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_sessions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_standing_policies" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executor_standing_policies" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executors" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."executors" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_credential_bindings" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."inference_credential_bindings" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_models" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."inference_models" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_providers" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."inference_providers" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."inference_resource_admissions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."inference_resource_admissions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_routing_profile_revisions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."inference_routing_profile_revisions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_routing_profiles" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."inference_routing_profiles" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("slug") ON public."integrated_products" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."integrated_products" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."iterations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."iterations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."knowledge_page_annotations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."knowledge_page_annotations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."knowledge_page_versions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."knowledge_page_versions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."knowledge_pages" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."knowledge_pages" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."knowledge_spaces" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."knowledge_spaces" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","organization_id","purpose","user_id") ON public."local_directory_assets" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."local_directory_assets" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."local_inference_attempts" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."local_inference_attempts" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."local_inference_hosts" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."local_inference_hosts" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."local_inference_resources" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."local_inference_resources" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."mailbox_connections" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."mailbox_connections" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","id","isolation_state","organization_id","team_id") ON public."mailbox_send_actions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."mailbox_send_actions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."mcp_catalog_entries" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."mcp_catalog_entries" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."mcp_server_instances" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."mcp_server_instances" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."messages" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."messages" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."model_pricing_profiles" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."model_pricing_profiles" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."model_subscriptions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."model_subscriptions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("organization_id","user_id") ON public."organization_members" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."organization_members" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("external_org_id","id") ON public."organizations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."organizations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."outcome_job_setup_revisions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."outcome_job_setup_revisions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."outcome_jobs" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."outcome_jobs" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."plan_steps" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."plan_steps" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."plans" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."plans" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."platform_news_articles" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."platform_news_articles" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."policy_rules" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."policy_rules" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."product_team_enablements" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."product_team_enablements" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."projects" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."projects" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("data_kind","id","isolation_state","organization_id","team_id") ON public."queue_jobs" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."queue_jobs" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."refresh_tokens" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."refresh_tokens" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_checkpoints" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."run_checkpoints" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_document_sessions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."run_document_sessions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","team_id","thread_id") ON public."runs" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."runs" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."secrets" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."secrets" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_checklists" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_checklists" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_comments" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_comments" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_events" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_events" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."task_field_definitions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_field_definitions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_labels" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_labels" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_set_attempts" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_set_attempts" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_set_items" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_set_items" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_sets" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_sets" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_types" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."task_types" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."tasks" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."tasks" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","organization_id","system_managed") ON public."teams" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."teams" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."thoughts" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."thoughts" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."threads" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."threads" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."tool_bundles" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."tool_bundles" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."tool_calls" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."tool_calls" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."tool_registry_entries" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."tool_registry_entries" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("family_id") ON public."uoa_session_credentials" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."uoa_session_credentials" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."user_statuses" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."user_statuses" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","uoa_sub") ON public."users" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."users" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."voice_installations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."voice_installations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."voice_sessions" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."voice_sessions" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."workflow_installations" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."workflow_installations" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."workflow_runs" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."workflow_runs" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."workflow_step_runs" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."workflow_step_runs" TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."workflow_templates" TO nessie_reference_guard_owner;
CREATE POLICY reference_metadata ON public."workflow_templates" TO nessie_reference_guard_owner USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('valid_users_references','enforce_users_references','valid_platform_banners_references','enforce_platform_banners_references','valid_platform_news_articles_references','enforce_platform_news_articles_references','valid_platform_news_images_references','enforce_platform_news_images_references','valid_platform_news_read_states_references','enforce_platform_news_read_states_references','valid_push_registration_generations_references','enforce_push_registration_generations_references','valid_refresh_tokens_references','enforce_refresh_tokens_references','valid_auth_sessions_references','enforce_auth_sessions_references','valid_uoa_session_credentials_references','enforce_uoa_session_credentials_references','valid_uoa_team_switch_intents_references','enforce_uoa_team_switch_intents_references','valid_organizations_references','enforce_organizations_references','valid_integrated_products_references','enforce_integrated_products_references','valid_product_account_links_references','enforce_product_account_links_references','valid_product_team_enablements_references','enforce_product_team_enablements_references','valid_product_integration_runs_references','enforce_product_integration_runs_references','valid_organization_members_references','enforce_organization_members_references','valid_projects_references','enforce_projects_references','valid_task_field_definitions_references','enforce_task_field_definitions_references','valid_boards_references','enforce_boards_references','valid_resource_shares_references','enforce_resource_shares_references','valid_board_share_publications_references','enforce_board_share_publications_references','valid_board_shared_fields_references','enforce_board_shared_fields_references','valid_board_shared_iterations_references','enforce_board_shared_iterations_references','valid_board_shared_resources_references','enforce_board_shared_resources_references','valid_board_watchers_references','enforce_board_watchers_references','valid_board_watch_notifications_references','enforce_board_watch_notifications_references','valid_board_columns_references','enforce_board_columns_references','valid_task_board_placements_references','enforce_task_board_placements_references','valid_board_source_connections_references','enforce_board_source_connections_references','valid_board_source_connection_credentials_references','enforce_board_source_connection_credentials_references','valid_board_source_oauth_states_references','enforce_board_source_oauth_states_references','valid_board_sources_references','enforce_board_sources_references','valid_task_external_links_references','enforce_task_external_links_references','valid_task_labels_references','enforce_task_labels_references','valid_task_types_references','enforce_task_types_references','valid_task_label_links_references','enforce_task_label_links_references','valid_task_comments_references','enforce_task_comments_references','valid_task_external_assets_references','enforce_task_external_assets_references','valid_board_source_identity_links_references','enforce_board_source_identity_links_references','valid_iterations_references','enforce_iterations_references','valid_project_members_references','enforce_project_members_references','valid_teams_references','enforce_teams_references','valid_team_inference_model_availability_references','enforce_team_inference_model_availability_references','valid_team_members_references','enforce_team_members_references','valid_channels_references','enforce_channels_references','valid_channel_members_references','enforce_channel_members_references','valid_threads_references','enforce_threads_references','valid_thread_read_states_references','enforce_thread_read_states_references','valid_message_conversation_read_states_references','enforce_message_conversation_read_states_references','valid_user_alerts_references','enforce_user_alerts_references','valid_announcement_deliveries_references','enforce_announcement_deliveries_references','valid_thread_stream_events_references','enforce_thread_stream_events_references','valid_realtime_events_references','enforce_realtime_events_references','valid_realtime_prune_state_references','enforce_realtime_prune_state_references','valid_user_presence_references','enforce_user_presence_references','valid_user_push_surface_presence_references','enforce_user_push_surface_presence_references','valid_user_statuses_references','enforce_user_statuses_references','valid_user_status_schedules_references','enforce_user_status_schedules_references','valid_user_status_rules_references','enforce_user_status_rules_references','valid_messages_references','enforce_messages_references','valid_message_embeddings_references','enforce_message_embeddings_references','valid_message_basis_scopes_references','enforce_message_basis_scopes_references','valid_run_checkpoint_disclosure_sources_references','enforce_run_checkpoint_disclosure_sources_references','valid_thought_disclosure_sources_references','enforce_thought_disclosure_sources_references','valid_message_disclosure_sources_references','enforce_message_disclosure_sources_references','valid_disclosure_grants_references','enforce_disclosure_grants_references','valid_scope_disclosure_grants_references','enforce_scope_disclosure_grants_references','valid_run_basis_scopes_references','enforce_run_basis_scopes_references','valid_message_thread_follows_references','enforce_message_thread_follows_references','valid_message_reactions_references','enforce_message_reactions_references','valid_favorites_references','enforce_favorites_references','valid_agents_references','enforce_agents_references','valid_agent_specialists_references','enforce_agent_specialists_references','valid_agent_specialist_graph_revisions_references','enforce_agent_specialist_graph_revisions_references','valid_agent_delegations_references','enforce_agent_delegations_references','valid_outcome_jobs_references','enforce_outcome_jobs_references','valid_outcome_job_setup_revisions_references','enforce_outcome_job_setup_revisions_references','valid_outcome_job_specialists_references','enforce_outcome_job_specialists_references','valid_outcome_job_configured_agents_references','enforce_outcome_job_configured_agents_references','valid_outcome_job_access_blocks_references','enforce_outcome_job_access_blocks_references','valid_outcome_job_artifacts_references','enforce_outcome_job_artifacts_references','valid_inference_providers_references','enforce_inference_providers_references','valid_inference_credential_bindings_references','enforce_inference_credential_bindings_references','valid_inference_models_references','enforce_inference_models_references','valid_inference_routing_profiles_references','enforce_inference_routing_profiles_references','valid_inference_routing_profile_revisions_references','enforce_inference_routing_profile_revisions_references','valid_agent_bindings_references','enforce_agent_bindings_references','valid_runs_references','enforce_runs_references','valid_agent_cards_references','enforce_agent_cards_references','valid_agent_app_connection_requests_references','enforce_agent_app_connection_requests_references','valid_agent_handoff_requests_references','enforce_agent_handoff_requests_references','valid_run_checkpoints_references','enforce_run_checkpoints_references','valid_run_tool_effects_references','enforce_run_tool_effects_references','valid_run_document_sessions_references','enforce_run_document_sessions_references','valid_run_document_chunks_references','enforce_run_document_chunks_references','valid_run_thinking_chunks_references','enforce_run_thinking_chunks_references','valid_run_thread_pending_messages_references','enforce_run_thread_pending_messages_references','valid_agent_triggers_references','enforce_agent_triggers_references','valid_agent_trigger_deliveries_references','enforce_agent_trigger_deliveries_references','valid_agent_trigger_subject_threads_references','enforce_agent_trigger_subject_threads_references','valid_agent_ticket_work_references','enforce_agent_ticket_work_references','valid_agent_reminders_references','enforce_agent_reminders_references','valid_plans_references','enforce_plans_references','valid_agent_todo_templates_references','enforce_agent_todo_templates_references','valid_agent_todos_references','enforce_agent_todos_references','valid_agent_todo_steps_references','enforce_agent_todo_steps_references','valid_plan_steps_references','enforce_plan_steps_references','valid_agent_mailbox_messages_references','enforce_agent_mailbox_messages_references','valid_workflow_templates_references','enforce_workflow_templates_references','valid_workflow_installations_references','enforce_workflow_installations_references','valid_workflow_state_entries_references','enforce_workflow_state_entries_references','valid_workflow_runs_references','enforce_workflow_runs_references','valid_workflow_step_runs_references','enforce_workflow_step_runs_references','valid_execution_environment_templates_references','enforce_execution_environment_templates_references','valid_execution_environment_instances_references','enforce_execution_environment_instances_references','valid_execution_runners_references','enforce_execution_runners_references','valid_execution_leases_references','enforce_execution_leases_references','valid_execution_usage_ledger_references','enforce_execution_usage_ledger_references','valid_resource_locks_references','enforce_resource_locks_references','valid_tool_registry_entries_references','enforce_tool_registry_entries_references','valid_mcp_catalog_entries_references','enforce_mcp_catalog_entries_references','valid_mcp_catalog_organization_locks_references','enforce_mcp_catalog_organization_locks_references','valid_mcp_registry_sync_runs_references','enforce_mcp_registry_sync_runs_references','valid_mcp_server_health_references','enforce_mcp_server_health_references','valid_mcp_server_instances_references','enforce_mcp_server_instances_references','valid_mcp_server_credential_overrides_references','enforce_mcp_server_credential_overrides_references','valid_tool_bundles_references','enforce_tool_bundles_references','valid_tool_grants_references','enforce_tool_grants_references','valid_temporary_context_sessions_references','enforce_temporary_context_sessions_references','valid_tasks_references','enforce_tasks_references','valid_task_embeddings_references','enforce_task_embeddings_references','valid_task_checklists_references','enforce_task_checklists_references','valid_task_checklist_steps_references','enforce_task_checklist_steps_references','valid_task_events_references','enforce_task_events_references','valid_tool_calls_references','enforce_tool_calls_references','valid_queue_jobs_references','enforce_queue_jobs_references','valid_executors_references','enforce_executors_references','valid_executor_team_access_references','enforce_executor_team_access_references','valid_executor_project_access_references','enforce_executor_project_access_references','valid_executor_host_sessions_references','enforce_executor_host_sessions_references','valid_executor_host_session_shares_references','enforce_executor_host_session_shares_references','valid_executor_pairing_codes_references','enforce_executor_pairing_codes_references','valid_executor_enrollments_references','enforce_executor_enrollments_references','valid_executor_capability_revisions_references','enforce_executor_capability_revisions_references','valid_executor_private_assignments_references','enforce_executor_private_assignments_references','valid_executor_agent_operation_grants_references','enforce_executor_agent_operation_grants_references','valid_executor_sessions_references','enforce_executor_sessions_references','valid_executor_bindings_references','enforce_executor_bindings_references','valid_executor_conversation_leases_references','enforce_executor_conversation_leases_references','valid_executor_coding_session_close_requests_references','enforce_executor_coding_session_close_requests_references','valid_executor_availability_candidates_references','enforce_executor_availability_candidates_references','valid_executor_standing_policies_references','enforce_executor_standing_policies_references','valid_executor_standing_policy_executors_references','enforce_executor_standing_policy_executors_references','valid_executor_standing_policy_daily_spend_references','enforce_executor_standing_policy_daily_spend_references','valid_executor_commands_references','enforce_executor_commands_references','valid_executor_continuations_references','enforce_executor_continuations_references','valid_executor_daemon_challenges_references','enforce_executor_daemon_challenges_references','valid_policy_rules_references','enforce_policy_rules_references','valid_policy_bindings_references','enforce_policy_bindings_references','valid_approval_requests_references','enforce_approval_requests_references','valid_audit_logs_references','enforce_audit_logs_references','valid_token_ledger_events_references','enforce_token_ledger_events_references','valid_budgets_references','enforce_budgets_references','valid_budget_alerts_references','enforce_budget_alerts_references','valid_budget_reservations_references','enforce_budget_reservations_references','valid_model_pricing_profiles_references','enforce_model_pricing_profiles_references','valid_connector_usage_events_references','enforce_connector_usage_events_references','valid_storage_usage_events_references','enforce_storage_usage_events_references','valid_thoughts_references','enforce_thoughts_references','valid_knowledge_spaces_references','enforce_knowledge_spaces_references','valid_knowledge_space_members_references','enforce_knowledge_space_members_references','valid_knowledge_pages_references','enforce_knowledge_pages_references','valid_spreadsheet_heads_references','enforce_spreadsheet_heads_references','valid_spreadsheet_op_batches_references','enforce_spreadsheet_op_batches_references','valid_knowledge_page_shares_references','enforce_knowledge_page_shares_references','valid_knowledge_page_versions_references','enforce_knowledge_page_versions_references','valid_knowledge_document_evidence_references','enforce_knowledge_document_evidence_references','valid_agent_core_documents_references','enforce_agent_core_documents_references','valid_personal_agent_core_overlays_references','enforce_personal_agent_core_overlays_references','valid_run_core_document_snapshots_references','enforce_run_core_document_snapshots_references','valid_agent_core_document_migrations_references','enforce_agent_core_document_migrations_references','valid_knowledge_page_version_basis_scopes_references','enforce_knowledge_page_version_basis_scopes_references','valid_knowledge_page_version_disclosure_sources_references','enforce_knowledge_page_version_disclosure_sources_references','valid_knowledge_page_chunks_references','enforce_knowledge_page_chunks_references','valid_knowledge_page_links_references','enforce_knowledge_page_links_references','valid_page_labels_references','enforce_page_labels_references','valid_knowledge_page_annotations_references','enforce_knowledge_page_annotations_references','valid_knowledge_page_annotation_reactions_references','enforce_knowledge_page_annotation_reactions_references','valid_thought_reasonings_references','enforce_thought_reasonings_references','valid_thought_links_references','enforce_thought_links_references','valid_thought_audit_logs_references','enforce_thought_audit_logs_references','valid_thought_recalls_references','enforce_thought_recalls_references','valid_calls_references','enforce_calls_references','valid_call_invites_references','enforce_call_invites_references','valid_call_participants_references','enforce_call_participants_references','valid_mcp_oauth_secret_references','enforce_mcp_oauth_secret_references','valid_secrets_references','enforce_secrets_references','valid_secret_grants_references','enforce_secret_grants_references','valid_product_webhook_secrets_references','enforce_product_webhook_secrets_references','valid_mcp_oauth_states_references','enforce_mcp_oauth_states_references','valid_mcp_oauth_clients_references','enforce_mcp_oauth_clients_references','valid_attachments_references','enforce_attachments_references','valid_feedback_references','enforce_feedback_references','valid_device_tokens_references','enforce_device_tokens_references','valid_web_push_subscriptions_references','enforce_web_push_subscriptions_references','valid_push_credentials_references','enforce_push_credentials_references','valid_push_deliveries_references','enforce_push_deliveries_references','valid_push_send_claims_references','enforce_push_send_claims_references','valid_comms_connections_references','enforce_comms_connections_references','valid_gmail_draft_actions_references','enforce_gmail_draft_actions_references','valid_send_authorization_grants_references','enforce_send_authorization_grants_references','valid_comms_connection_credentials_references','enforce_comms_connection_credentials_references','valid_comms_oauth_states_references','enforce_comms_oauth_states_references','valid_comms_resources_references','enforce_comms_resources_references','valid_comms_sync_jobs_references','enforce_comms_sync_jobs_references','valid_comms_events_references','enforce_comms_events_references','valid_comms_subscriptions_references','enforce_comms_subscriptions_references','valid_bootstrap_tokens_references','enforce_bootstrap_tokens_references','valid_rate_limit_buckets_references','enforce_rate_limit_buckets_references','valid_dashboards_references','enforce_dashboards_references','valid_dashboard_data_sources_references','enforce_dashboard_data_sources_references','valid_dashboard_datasets_references','enforce_dashboard_datasets_references','valid_dashboard_source_materials_references','enforce_dashboard_source_materials_references','valid_dashboard_widgets_references','enforce_dashboard_widgets_references','valid_dashboard_widget_snapshots_references','enforce_dashboard_widget_snapshots_references','valid_dashboard_versions_references','enforce_dashboard_versions_references','valid_dashboard_deltas_references','enforce_dashboard_deltas_references','valid_dashboard_grants_references','enforce_dashboard_grants_references','valid_dashboard_embed_placements_references','enforce_dashboard_embed_placements_references','valid_agent_mailboxes_references','enforce_agent_mailboxes_references','valid_email_domains_references','enforce_email_domains_references','valid_email_conversations_references','enforce_email_conversations_references','valid_email_messages_references','enforce_email_messages_references','valid_email_suppressions_references','enforce_email_suppressions_references','valid_voice_installations_references','enforce_voice_installations_references','valid_voice_device_credentials_references','enforce_voice_device_credentials_references','valid_voice_sessions_references','enforce_voice_sessions_references','valid_model_subscriptions_references','enforce_model_subscriptions_references','valid_model_subscription_credentials_references','enforce_model_subscription_credentials_references','valid_model_subscription_vault_tombstones_references','enforce_model_subscription_vault_tombstones_references','valid_model_subscription_auth_states_references','enforce_model_subscription_auth_states_references','valid_scoped_settings_references','enforce_scoped_settings_references','valid_local_inference_hosts_references','enforce_local_inference_hosts_references','valid_local_inference_host_sequences_references','enforce_local_inference_host_sequences_references','valid_local_inference_policy_versions_references','enforce_local_inference_policy_versions_references','valid_agent_local_inference_bindings_references','enforce_agent_local_inference_bindings_references','valid_local_inference_challenges_references','enforce_local_inference_challenges_references','valid_local_inference_attempts_references','enforce_local_inference_attempts_references','valid_local_inference_frames_references','enforce_local_inference_frames_references','valid_cloud_browser_connections_references','enforce_cloud_browser_connections_references','valid_cloud_browser_sessions_references','enforce_cloud_browser_sessions_references','valid_browser_personal_access_grants_references','enforce_browser_personal_access_grants_references','valid_browser_cookie_imports_references','enforce_browser_cookie_imports_references','valid_agent_browsers_references','enforce_agent_browsers_references','valid_agent_browser_tabs_references','enforce_agent_browser_tabs_references','valid_agent_browser_logins_references','enforce_agent_browser_logins_references','valid_mailbox_connections_references','enforce_mailbox_connections_references','valid_mailbox_send_actions_references','enforce_mailbox_send_actions_references','valid_mailbox_connection_credentials_references','enforce_mailbox_connection_credentials_references','valid_mailbox_connection_agent_access_references','enforce_mailbox_connection_agent_access_references','valid_voice_tool_calls_references','enforce_voice_tool_calls_references','valid_automatic_membership_domains_references','enforce_automatic_membership_domains_references','valid_automatic_membership_rules_references','enforce_automatic_membership_rules_references','valid_automatic_membership_grants_references','enforce_automatic_membership_grants_references','valid_automatic_membership_reconciliations_references','enforce_automatic_membership_reconciliations_references','valid_agent_authorization_requests_references','enforce_agent_authorization_requests_references','valid_agent_access_credentials_references','enforce_agent_access_credentials_references','valid_local_inference_resources_references','enforce_local_inference_resources_references','valid_inference_resource_admissions_references','enforce_inference_resource_admissions_references','valid_task_sets_references','enforce_task_sets_references','valid_task_set_items_references','enforce_task_set_items_references','valid_task_set_attempts_references','enforce_task_set_attempts_references','valid_task_set_item_revisions_references','enforce_task_set_item_revisions_references','valid_task_set_steps_references','enforce_task_set_steps_references','valid_agent_conversation_suggestions_references','enforce_agent_conversation_suggestions_references','valid_comms_endpoints_references','enforce_comms_endpoints_references','valid_comms_endpoint_grants_references','enforce_comms_endpoint_grants_references','valid_comms_streams_references','enforce_comms_streams_references','valid_comms_conversations_references','enforce_comms_conversations_references','valid_comms_conversation_streams_references','enforce_comms_conversation_streams_references','valid_comms_messages_references','enforce_comms_messages_references','valid_comms_activities_references','enforce_comms_activities_references','valid_comms_meta_page_connections_references','enforce_comms_meta_page_connections_references','valid_comms_meta_page_credentials_references','enforce_comms_meta_page_credentials_references','valid_comms_meta_comments_references','enforce_comms_meta_comments_references','valid_comms_meta_connect_sessions_references','enforce_comms_meta_connect_sessions_references','valid_comms_endpoint_agent_access_references','enforce_comms_endpoint_agent_access_references','valid_comms_crm_authorities_references','enforce_comms_crm_authorities_references','valid_comms_contacts_references','enforce_comms_contacts_references','valid_comms_contact_identities_references','enforce_comms_contact_identities_references','valid_comms_contact_name_embeddings_references','enforce_comms_contact_name_embeddings_references','valid_comms_contact_record_links_references','enforce_comms_contact_record_links_references','valid_comms_contact_suggestions_references','enforce_comms_contact_suggestions_references','valid_comms_contact_judgements_references','enforce_comms_contact_judgements_references','valid_comms_contact_merges_references','enforce_comms_contact_merges_references','valid_local_directory_assets_references','enforce_local_directory_assets_references');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('verified_scope') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['users','platform_banners','platform_news_articles','platform_news_images','platform_news_read_states','push_registration_generations','refresh_tokens','auth_sessions','uoa_session_credentials','uoa_team_switch_intents','organizations','integrated_products','product_account_links','product_team_enablements','product_integration_runs','organization_members','projects','task_field_definitions','boards','resource_shares','board_share_publications','board_shared_fields','board_shared_iterations','board_shared_resources','board_watchers','board_watch_notifications','board_columns','task_board_placements','board_source_connections','board_source_connection_credentials','board_source_oauth_states','board_sources','task_external_links','task_labels','task_types','task_label_links','task_comments','task_external_assets','board_source_identity_links','iterations','project_members','teams','team_inference_model_availability','team_members','channels','channel_members','threads','thread_read_states','message_conversation_read_states','user_alerts','announcement_deliveries','thread_stream_events','realtime_events','realtime_prune_state','user_presence','user_push_surface_presence','user_statuses','user_status_schedules','user_status_rules','messages','message_embeddings','message_basis_scopes','run_checkpoint_disclosure_sources','thought_disclosure_sources','message_disclosure_sources','disclosure_grants','scope_disclosure_grants','run_basis_scopes','message_thread_follows','message_reactions','favorites','agents','agent_specialists','agent_specialist_graph_revisions','agent_delegations','outcome_jobs','outcome_job_setup_revisions','outcome_job_specialists','outcome_job_configured_agents','outcome_job_access_blocks','outcome_job_artifacts','inference_providers','inference_credential_bindings','inference_models','inference_routing_profiles','inference_routing_profile_revisions','agent_bindings','runs','agent_cards','agent_app_connection_requests','agent_handoff_requests','run_checkpoints','run_tool_effects','run_document_sessions','run_document_chunks','run_thinking_chunks','run_thread_pending_messages','agent_triggers','agent_trigger_deliveries','agent_trigger_subject_threads','agent_ticket_work','agent_reminders','plans','agent_todo_templates','agent_todos','agent_todo_steps','plan_steps','agent_mailbox_messages','workflow_templates','workflow_installations','workflow_state_entries','workflow_runs','workflow_step_runs','execution_environment_templates','execution_environment_instances','execution_runners','execution_leases','execution_usage_ledger','resource_locks','tool_registry_entries','mcp_catalog_entries','mcp_catalog_organization_locks','mcp_registry_sync_runs','mcp_server_health','mcp_server_instances','mcp_server_credential_overrides','tool_bundles','tool_grants','temporary_context_sessions','tasks','task_embeddings','task_checklists','task_checklist_steps','task_events','tool_calls','queue_jobs','executors','executor_team_access','executor_project_access','executor_host_sessions','executor_host_session_shares','executor_pairing_codes','executor_enrollments','executor_capability_revisions','executor_private_assignments','executor_agent_operation_grants','executor_sessions','executor_bindings','executor_conversation_leases','executor_coding_session_close_requests','executor_availability_candidates','executor_standing_policies','executor_standing_policy_executors','executor_standing_policy_daily_spend','executor_commands','executor_continuations','executor_daemon_challenges','policy_rules','policy_bindings','approval_requests','audit_logs','token_ledger_events','budgets','budget_alerts','budget_reservations','model_pricing_profiles','connector_usage_events','storage_usage_events','thoughts','knowledge_spaces','knowledge_space_members','knowledge_pages','spreadsheet_heads','spreadsheet_op_batches','knowledge_page_shares','knowledge_page_versions','knowledge_document_evidence','agent_core_documents','personal_agent_core_overlays','run_core_document_snapshots','agent_core_document_migrations','knowledge_page_version_basis_scopes','knowledge_page_version_disclosure_sources','knowledge_page_chunks','knowledge_page_links','page_labels','knowledge_page_annotations','knowledge_page_annotation_reactions','thought_reasonings','thought_links','thought_audit_logs','thought_recalls','calls','call_invites','call_participants','mcp_oauth_secret','secrets','secret_grants','product_webhook_secrets','mcp_oauth_states','mcp_oauth_clients','attachments','feedback','device_tokens','web_push_subscriptions','push_credentials','push_deliveries','push_send_claims','comms_connections','gmail_draft_actions','send_authorization_grants','comms_connection_credentials','comms_oauth_states','comms_resources','comms_sync_jobs','comms_events','comms_subscriptions','bootstrap_tokens','rate_limit_buckets','dashboards','dashboard_data_sources','dashboard_datasets','dashboard_source_materials','dashboard_widgets','dashboard_widget_snapshots','dashboard_versions','dashboard_deltas','dashboard_grants','dashboard_embed_placements','agent_mailboxes','email_domains','email_conversations','email_messages','email_suppressions','voice_installations','voice_device_credentials','voice_sessions','model_subscriptions','model_subscription_credentials','model_subscription_vault_tombstones','model_subscription_auth_states','scoped_settings','local_inference_hosts','local_inference_host_sequences','local_inference_policy_versions','agent_local_inference_bindings','local_inference_challenges','local_inference_attempts','local_inference_frames','cloud_browser_connections','cloud_browser_sessions','browser_personal_access_grants','browser_cookie_imports','agent_browsers','agent_browser_tabs','agent_browser_logins','mailbox_connections','mailbox_send_actions','mailbox_connection_credentials','mailbox_connection_agent_access','voice_tool_calls','automatic_membership_domains','automatic_membership_rules','automatic_membership_grants','automatic_membership_reconciliations','agent_authorization_requests','agent_access_credentials','local_inference_resources','inference_resource_admissions','task_sets','task_set_items','task_set_attempts','task_set_item_revisions','task_set_steps','agent_conversation_suggestions','comms_endpoints','comms_endpoint_grants','comms_streams','comms_conversations','comms_conversation_streams','comms_messages','comms_activities','comms_meta_page_connections','comms_meta_page_credentials','comms_meta_comments','comms_meta_connect_sessions','comms_endpoint_agent_access','comms_crm_authorities','comms_contacts','comms_contact_identities','comms_contact_name_embeddings','comms_contact_record_links','comms_contact_suggestions','comms_contact_judgements','comms_contact_merges','local_directory_assets']);
