-- Existing instance publications are member-readable, never Team publications.
-- Publication authoring, draft reads and the publication sequence stay closed.
GRANT SELECT(id,text,link_url,active,revision,updated_at)
 ON public.platform_banners TO nessie_runtime;
CREATE POLICY original_human_published_banner ON public.platform_banners FOR SELECT TO nessie_runtime
 USING(id='current' AND active
  AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND security.verified_scope()->>'organizationId' IS NOT NULL
  AND security.verified_scope()->>'teamId' IS NOT NULL);

GRANT SELECT(id,title,body,image_url,youtube_url,published_at,publication_version,created_at,updated_at)
 ON public.platform_news_articles TO nessie_runtime;
CREATE POLICY original_human_published_news ON public.platform_news_articles FOR SELECT TO nessie_runtime
 USING(published_at IS NOT NULL AND publication_version IS NOT NULL
  AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND security.verified_scope()->>'organizationId' IS NOT NULL
  AND security.verified_scope()->>'teamId' IS NOT NULL);

GRANT SELECT(article_id,mime,bytes) ON public.platform_news_images TO nessie_runtime;
CREATE POLICY original_human_published_news_image ON public.platform_news_images FOR SELECT TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND security.verified_scope()->>'organizationId' IS NOT NULL
  AND security.verified_scope()->>'teamId' IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.platform_news_articles a WHERE a.id=article_id
   AND a.published_at IS NOT NULL AND a.publication_version IS NOT NULL));

-- This marker belongs to the original person across their Teams, as before.
-- The caller cannot name another person or mutate a publication through it.
GRANT SELECT(user_id,last_seen_publication_version,notifications_muted),
 INSERT(user_id,last_seen_publication_version,notifications_muted),
 UPDATE(last_seen_publication_version,notifications_muted)
 ON public.platform_news_read_states TO nessie_runtime;
CREATE POLICY original_human_news_state ON public.platform_news_read_states TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND security.verified_scope()->>'organizationId' IS NOT NULL
  AND security.verified_scope()->>'teamId' IS NOT NULL
  AND user_id=(security.verified_scope()->>'principalId')::uuid)
 WITH CHECK(security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND security.verified_scope()->>'organizationId' IS NOT NULL
  AND security.verified_scope()->>'teamId' IS NOT NULL
  AND user_id=(security.verified_scope()->>'principalId')::uuid);

-- Page-presence writes come only from the actual original human, including when
-- a helper is invoked internally. The existing exact-Team ownership policy,
-- immutable owner trigger and physical Team key continue to apply.
CREATE POLICY original_human_page_presence_insert ON public.user_push_surface_presence
 AS RESTRICTIVE FOR INSERT TO nessie_runtime
 WITH CHECK(security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND user_id=(security.verified_scope()->>'principalId')::uuid);
CREATE POLICY original_human_page_presence_update ON public.user_push_surface_presence
 AS RESTRICTIVE FOR UPDATE TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND user_id=(security.verified_scope()->>'principalId')::uuid)
 WITH CHECK(security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='human_session'
  AND user_id=(security.verified_scope()->>'principalId')::uuid);

SELECT security.record_table_contracts('public',ARRAY['platform_banners','platform_news_articles',
 'platform_news_images','platform_news_read_states','user_push_surface_presence']);
