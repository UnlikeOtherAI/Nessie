-- Generated from every approved owning FK; unknown structural edges fail the coverage check.
CREATE UNIQUE INDEX "iso_ref_197aacc35c7817996063" ON public."mcp_server_instances"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.mcp_server_instances'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connector_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_93411ec90264dabda1c8" FOREIGN KEY("connector_id","organization_id","team_id","isolation_state") REFERENCES public."mcp_server_instances"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("connector_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_a9770cd19ace5a6f74d3" ON public."channels"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_85836bab2d92b8c1cce3" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_f4a1a981dd7fb166f7e2" ON public."threads"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_d959c6f67b1749e1bdf3" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("thread_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_efe1d5866703ab19ccdf" ON public."messages"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_e9608f31a001677bfae9" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_b5f1f936d174f4bdbedb" ON public."knowledge_pages"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['knowledge_page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_9ce69a44289e92806062" FOREIGN KEY("knowledge_page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("knowledge_page_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_671889b874720c824097" ON public."agents"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_fcd29b646ce5db1106fc" FOREIGN KEY("origin_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("origin_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_3f89f3dc3e7d2d9249c8" ON public."runs"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_a6fed70878a26b98f02e" FOREIGN KEY("origin_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("origin_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_31204b68073e7fe280ed" ON public."attachments"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.attachments'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['report_file_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_bad8e1322f1fa4879e7f" FOREIGN KEY("report_file_id","organization_id","team_id","isolation_state") REFERENCES public."attachments"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("report_file_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.attachments'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['sources_file_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_5a63a4b80ac1f266a3bf" FOREIGN KEY("sources_file_id","organization_id","team_id","isolation_state") REFERENCES public."attachments"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("sources_file_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['result_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_a5ed9792f46b3224d099" FOREIGN KEY("result_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("result_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.product_integration_runs'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['wake_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'product_integration_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_fk_4caa9d03be462dfc1ca3" FOREIGN KEY("wake_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("wake_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.projects'::regclass AND c.confrelid='public.attachments'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['avatar_attachment_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','projects',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'projects',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."projects" ADD CONSTRAINT "iso_fk_4872a91b9133d5c58966" FOREIGN KEY("avatar_attachment_id","organization_id","team_id","isolation_state") REFERENCES public."attachments"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("avatar_attachment_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_9676fc6bafc016db5a30" ON public."projects"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_field_definitions'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_field_definitions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_field_definitions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_field_definitions" ADD CONSTRAINT "iso_fk_200a03793f5d3c465307" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.boards'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','boards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'boards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."boards" ADD CONSTRAINT "iso_fk_d452167e48d8b476cac0" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_47a03cbeedf00062bc8f" ON public."boards"("id","project_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_share_publications'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','project_id','organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_share_publications',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_share_publications',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_share_publications" ADD CONSTRAINT "iso_fk_d09d1954a36de0ac3d7b" FOREIGN KEY("board_id","project_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","project_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_share_publications'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_share_publications',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_share_publications',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_share_publications" ADD CONSTRAINT "iso_fk_ca6d5081da8a6c29a477" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_89ef26fd108c9bfcc7fe" ON public."board_share_publications"("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_shared_fields'::regclass AND c.confrelid='public.board_share_publications'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_shared_fields',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_shared_fields',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_shared_fields" ADD CONSTRAINT "iso_fk_78fd71df7d4a8e807aec" FOREIGN KEY("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state") REFERENCES public."board_share_publications"("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_d8ae3c4e6456afd2b31b" ON public."task_field_definitions"("id","project_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_shared_fields'::regclass AND c.confrelid='public.task_field_definitions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['field_definition_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','project_id','organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_shared_fields',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_shared_fields',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_shared_fields" ADD CONSTRAINT "iso_fk_05dbea404d988a9d3f20" FOREIGN KEY("field_definition_id","project_id","organization_id","team_id","isolation_state") REFERENCES public."task_field_definitions"("id","project_id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_shared_iterations'::regclass AND c.confrelid='public.board_share_publications'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_shared_iterations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_shared_iterations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_shared_iterations" ADD CONSTRAINT "iso_fk_5e7a2001640ae04f580c" FOREIGN KEY("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state") REFERENCES public."board_share_publications"("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_103da6918ed91ecddb7d" ON public."iterations"("id","project_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_shared_iterations'::regclass AND c.confrelid='public.iterations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['iteration_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','project_id','organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_shared_iterations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_shared_iterations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_shared_iterations" ADD CONSTRAINT "iso_fk_f13c96cda31aa9dd924c" FOREIGN KEY("iteration_id","project_id","organization_id","team_id","isolation_state") REFERENCES public."iterations"("id","project_id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_shared_resources'::regclass AND c.confrelid='public.board_share_publications'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['board_id','project_id','source_organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_shared_resources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_shared_resources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_shared_resources" ADD CONSTRAINT "iso_fk_1a4e2049bea2daf08cc9" FOREIGN KEY("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state") REFERENCES public."board_share_publications"("board_id","project_id","source_organization_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_9626d974412332ceb1d0" ON public."knowledge_pages"("id","project_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_shared_resources'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id','project_id','source_organization_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','project_id','organization_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_shared_resources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_shared_resources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_shared_resources" ADD CONSTRAINT "iso_fk_eae39dbf4ff0d0b57277" FOREIGN KEY("page_id","project_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","project_id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_bb1e05215796624438d5" ON public."boards"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_watchers'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_watchers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_watchers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_watchers" ADD CONSTRAINT "iso_fk_f96b5266a6616f9f3199" FOREIGN KEY("board_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_watchers'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_watchers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_watchers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_watchers" ADD CONSTRAINT "iso_fk_c9e275673c50dd99ad92" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_04bc4c0fe784fdb87178" ON public."tasks"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_watch_notifications'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_watch_notifications',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_watch_notifications',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_watch_notifications" ADD CONSTRAINT "iso_fk_af3c16ceec4f51c764ba" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_columns'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_columns',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_columns',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_columns" ADD CONSTRAINT "iso_fk_0c0f87aa4700a8dc5246" FOREIGN KEY("board_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_board_placements'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_board_placements',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_board_placements',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_board_placements" ADD CONSTRAINT "iso_fk_4497dc88d07b3762431a" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_board_placements'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_board_placements',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_board_placements',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_board_placements" ADD CONSTRAINT "iso_fk_37319ff801262a2510d6" FOREIGN KEY("board_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_3b8362d3b777841b79e3" ON public."board_columns"("id","board_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_board_placements'::regclass AND c.confrelid='public.board_columns'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['column_id','board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','board_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_board_placements',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_board_placements',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_board_placements" ADD CONSTRAINT "iso_fk_e364908e88cc2bf93d4d" FOREIGN KEY("column_id","board_id","organization_id","team_id","isolation_state") REFERENCES public."board_columns"("id","board_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_d4114745f1f2dd682939" ON public."board_source_connections"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_source_connection_credentials'::regclass AND c.confrelid='public.board_source_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_source_connection_credentials',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_source_connection_credentials',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_source_connection_credentials" ADD CONSTRAINT "iso_fk_688d3e861f60982d2f9c" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."board_source_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_sources'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_sources" ADD CONSTRAINT "iso_fk_0ef97528ee69074c26fd" FOREIGN KEY("board_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_sources'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_sources" ADD CONSTRAINT "iso_fk_43d435b326f154a9b8a8" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_sources'::regclass AND c.confrelid='public.board_source_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_sources" ADD CONSTRAINT "iso_fk_f2e22d3b9eab5edc39c7" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."board_source_connections"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_external_links'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_external_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_external_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_external_links" ADD CONSTRAINT "iso_fk_2590dd82300d59a2e943" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_e8c1aa6914fc1c13c916" ON public."board_sources"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_external_links'::regclass AND c.confrelid='public.board_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_external_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_external_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_external_links" ADD CONSTRAINT "iso_fk_1978ccd3cd895fdcfa66" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."board_sources"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_labels'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_labels',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_labels',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_labels" ADD CONSTRAINT "iso_fk_6e21e75c844561eb7bd1" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_labels'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id','project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','project_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_labels',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_labels',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_labels" ADD CONSTRAINT "iso_fk_b21c2517daaacd71b756" FOREIGN KEY("board_id","project_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","project_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_labels'::regclass AND c.confrelid='public.board_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_labels',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_labels',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_labels" ADD CONSTRAINT "iso_fk_ef643db63fe3fc7e0a32" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."board_sources"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("source_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_types'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_types',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_types',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_types" ADD CONSTRAINT "iso_fk_78c804019cbd9866995b" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_types'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id','project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','project_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_types',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_types',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_types" ADD CONSTRAINT "iso_fk_3c5f711b7111a94bc917" FOREIGN KEY("board_id","project_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","project_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_label_links'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_label_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_label_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_label_links" ADD CONSTRAINT "iso_fk_9a2028b040bcbf4e5f48" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_f47cbf2a343106c2f49f" ON public."task_labels"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_label_links'::regclass AND c.confrelid='public.task_labels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['label_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_label_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_label_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_label_links" ADD CONSTRAINT "iso_fk_494da076db5cf9c6de7f" FOREIGN KEY("label_id","organization_id","team_id","isolation_state") REFERENCES public."task_labels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_comments'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_comments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_comments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_comments" ADD CONSTRAINT "iso_fk_6b8b91b11191fff64675" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_comments'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['author_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_comments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_comments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_comments" ADD CONSTRAINT "iso_fk_38a80d247a9f7cb5fdfd" FOREIGN KEY("author_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("author_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_comments'::regclass AND c.confrelid='public.board_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_comments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_comments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_comments" ADD CONSTRAINT "iso_fk_12a5fda6dbcbecf1ab29" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."board_sources"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("source_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_external_assets'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_external_assets',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_external_assets',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_external_assets" ADD CONSTRAINT "iso_fk_15d484342806227a4014" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_external_assets'::regclass AND c.confrelid='public.board_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_external_assets',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_external_assets',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_external_assets" ADD CONSTRAINT "iso_fk_4d13c6690af53866573b" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."board_sources"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.board_source_identity_links'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_source_identity_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'board_source_identity_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."board_source_identity_links" ADD CONSTRAINT "iso_fk_2b81502f59b9158c86b3" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.iterations'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','iterations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'iterations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."iterations" ADD CONSTRAINT "iso_fk_92b9624b4ce1fe8ac6b9" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.project_members'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','project_members',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'project_members',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."project_members" ADD CONSTRAINT "iso_fk_c30b6f251fd7be10799e" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.channels'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','channels',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'channels',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."channels" ADD CONSTRAINT "iso_fk_a0859c3ddfb5a2111b93" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.channel_members'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','channel_members',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'channel_members',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."channel_members" ADD CONSTRAINT "iso_fk_4c31d00813df0ea98fc9" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.threads'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','threads',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'threads',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."threads" ADD CONSTRAINT "iso_fk_a6337f1170de53701e5f" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.threads'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','threads',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'threads',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."threads" ADD CONSTRAINT "iso_fk_0e237a50827a51bb6060" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thread_read_states'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thread_read_states',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thread_read_states',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thread_read_states" ADD CONSTRAINT "iso_fk_8a68412e2d070a0c45fe" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_conversation_read_states'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_conversation_read_states',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_conversation_read_states',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_conversation_read_states" ADD CONSTRAINT "iso_fk_732eaccfca3d4e899e9c" FOREIGN KEY("root_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_7774576262b14bb360b4" ON public."task_sets"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.task_sets'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_set_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_26dd8b89ec53e57c9d68" FOREIGN KEY("task_set_id","organization_id","team_id","isolation_state") REFERENCES public."task_sets"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_6498e681f579cf6d027b" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_72b868455a7b3421c49c" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_e87c1da003b9ecc32256" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_749975cff5dd0871ee47" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_d20cafcebbc293adce5a" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['knowledge_page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_c5cf1756c8c6ebc5084f" FOREIGN KEY("knowledge_page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_8cb00ed7349b4fd028b2" ON public."approval_requests"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.approval_requests'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['approval_request_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_f26455a7b85494c7a419" FOREIGN KEY("approval_request_id","organization_id","team_id","isolation_state") REFERENCES public."approval_requests"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_67717044ef27d5ec06a2" ON public."agent_triggers"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_2fa172f7f74fc15d3db8" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_24b9a6fa2cf0995e48ad" ON public."calls"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.calls'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['call_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_3c1c020980ac8d6087c2" FOREIGN KEY("call_id","organization_id","team_id","isolation_state") REFERENCES public."calls"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_9460b9575aac59e849cd" ON public."automatic_membership_rules"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.automatic_membership_rules'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['automatic_membership_rule_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_433110ee507c4a5dd3b7" FOREIGN KEY("automatic_membership_rule_id","organization_id","team_id","isolation_state") REFERENCES public."automatic_membership_rules"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.board_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_41c3c985629769e78b26" FOREIGN KEY("board_source_id","organization_id","team_id","isolation_state") REFERENCES public."board_sources"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_a3c31f59ea586982b908" ON public."workflow_runs"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.workflow_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_1f00f44a3627b187bc98" FOREIGN KEY("workflow_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_b6db64132b4a16d547d0" ON public."local_inference_hosts"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.local_inference_hosts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['local_inference_host_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_4b5021f87ab0be3cc93b" FOREIGN KEY("local_inference_host_id","organization_id","team_id","isolation_state") REFERENCES public."local_inference_hosts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_a278d4f4121b1d8059bd" ON public."budget_alerts"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.budget_alerts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['budget_alert_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_e52cda80b2ea2c90fcca" FOREIGN KEY("budget_alert_id","organization_id","team_id","isolation_state") REFERENCES public."budget_alerts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_fa0e3be5eb2c4958acb1" ON public."comms_endpoints"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.comms_endpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['comms_endpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_b3868787b994decceb52" FOREIGN KEY("comms_endpoint_id","organization_id","team_id","isolation_state") REFERENCES public."comms_endpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_f1389d86c11979e7feb2" ON public."comms_conversations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.comms_conversations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['comms_conversation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_2f94a859eedeff285373" FOREIGN KEY("comms_conversation_id","organization_id","team_id","isolation_state") REFERENCES public."comms_conversations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_21077fa6f4f8eada7dc0" ON public."product_team_enablements"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.product_team_enablements'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['product_team_enablement_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_2d342b8014df347da69b" FOREIGN KEY("product_team_enablement_id","organization_id","team_id","isolation_state") REFERENCES public."product_team_enablements"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_alerts'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['actor_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_alerts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_alerts" ADD CONSTRAINT "iso_fk_f0f14c66e988e5347f07" FOREIGN KEY("actor_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("actor_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.announcement_deliveries'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','announcement_deliveries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'announcement_deliveries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."announcement_deliveries" ADD CONSTRAINT "iso_fk_65cd84e0d81708c03f50" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thread_stream_events'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thread_stream_events',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thread_stream_events',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thread_stream_events" ADD CONSTRAINT "iso_fk_9babf6d31ee1c0f55ac6" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_push_surface_presence'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_push_surface_presence',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_push_surface_presence',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_push_surface_presence" ADD CONSTRAINT "iso_fk_680b42fee49a215f5cec" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_push_surface_presence'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_push_surface_presence',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_push_surface_presence',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_push_surface_presence" ADD CONSTRAINT "iso_fk_3b99195df4371542af13" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_push_surface_presence'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_push_surface_presence',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_push_surface_presence',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_push_surface_presence" ADD CONSTRAINT "iso_fk_f4b79f7fa7bea29d9d47" FOREIGN KEY("root_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_push_surface_presence'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_push_surface_presence',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_push_surface_presence',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_push_surface_presence" ADD CONSTRAINT "iso_fk_0b943f2eab568098cb2b" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_73ac03727c458e108aab" ON public."knowledge_spaces"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_push_surface_presence'::regclass AND c.confrelid='public.knowledge_spaces'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['knowledge_space_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_push_surface_presence',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_push_surface_presence',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_push_surface_presence" ADD CONSTRAINT "iso_fk_fa371a282fcf9e5842cd" FOREIGN KEY("knowledge_space_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_spaces"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_6748544a3c0505dc4658" ON public."user_statuses"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_status_schedules'::regclass AND c.confrelid='public.user_statuses'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['status_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_status_schedules',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_status_schedules',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_status_schedules" ADD CONSTRAINT "iso_fk_c71c55c04978a90ecc3b" FOREIGN KEY("status_id","organization_id","team_id","isolation_state") REFERENCES public."user_statuses"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_status_rules'::regclass AND c.confrelid='public.user_statuses'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['status_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_status_rules',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_status_rules',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_status_rules" ADD CONSTRAINT "iso_fk_fe94b1b6537df606c65a" FOREIGN KEY("status_id","organization_id","team_id","isolation_state") REFERENCES public."user_statuses"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_status_rules'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_status_rules',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_status_rules',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_status_rules" ADD CONSTRAINT "iso_fk_a8e2c4649b53cedb75a0" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_status_rules'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_status_rules',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_status_rules',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_status_rules" ADD CONSTRAINT "iso_fk_797d051b4ca8af567ad9" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.user_status_rules'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_status_rules',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'user_status_rules',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."user_status_rules" ADD CONSTRAINT "iso_fk_c65eca1fee53644b9e16" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.messages'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."messages" ADD CONSTRAINT "iso_fk_6caa48bf004ad1a98244" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.messages'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."messages" ADD CONSTRAINT "iso_fk_421a504eac59d96bf96d" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.messages'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."messages" ADD CONSTRAINT "iso_fk_5f7b5d4ba126280a0a99" FOREIGN KEY("root_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("root_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_embeddings'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_embeddings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_embeddings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_embeddings" ADD CONSTRAINT "iso_fk_d5ed00df30541fc820c1" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_basis_scopes'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_basis_scopes',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_basis_scopes',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_basis_scopes" ADD CONSTRAINT "iso_fk_f2a9aef36a1def645d67" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_dca835c6d7f99e32b301" ON public."run_checkpoints"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_checkpoint_disclosure_sources'::regclass AND c.confrelid='public.run_checkpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['checkpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_checkpoint_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_checkpoint_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_checkpoint_disclosure_sources" ADD CONSTRAINT "iso_fk_d98e0cd3c78f94569e07" FOREIGN KEY("checkpoint_id","organization_id","team_id","isolation_state") REFERENCES public."run_checkpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_checkpoint_disclosure_sources'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_checkpoint_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_checkpoint_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_checkpoint_disclosure_sources" ADD CONSTRAINT "iso_fk_445db38f7f2f21ff077e" FOREIGN KEY("source_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_152641c9f033f883b2da" ON public."thoughts"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_disclosure_sources'::regclass AND c.confrelid='public.thoughts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thought_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_disclosure_sources" ADD CONSTRAINT "iso_fk_94009c1b75cc69879259" FOREIGN KEY("thought_id","organization_id","team_id","isolation_state") REFERENCES public."thoughts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_disclosure_sources'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_disclosure_sources" ADD CONSTRAINT "iso_fk_9ad45cf5664c02ee0517" FOREIGN KEY("source_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_disclosure_sources'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_disclosure_sources" ADD CONSTRAINT "iso_fk_7cfb9c8a9e7ca5ffa7a5" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_disclosure_sources'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_disclosure_sources" ADD CONSTRAINT "iso_fk_38f0c7713bc52862c11e" FOREIGN KEY("source_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.disclosure_grants'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','disclosure_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'disclosure_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."disclosure_grants" ADD CONSTRAINT "iso_fk_c0b7cc29400937075988" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.scope_disclosure_grants'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['destination_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','scope_disclosure_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'scope_disclosure_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."scope_disclosure_grants" ADD CONSTRAINT "iso_fk_f7fa44da38f49c193241" FOREIGN KEY("destination_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.scope_disclosure_grants'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','scope_disclosure_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'scope_disclosure_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."scope_disclosure_grants" ADD CONSTRAINT "iso_fk_9df4e226f57e471f5528" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_basis_scopes'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_basis_scopes',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_basis_scopes',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_basis_scopes" ADD CONSTRAINT "iso_fk_fe53ea760277c4a80456" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_thread_follows'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_thread_follows',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_thread_follows',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_thread_follows" ADD CONSTRAINT "iso_fk_450197729df9076a71eb" FOREIGN KEY("root_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_reactions'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_reactions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_reactions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_reactions" ADD CONSTRAINT "iso_fk_0259abda4a2fe256664a" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.message_reactions'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','message_reactions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'message_reactions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."message_reactions" ADD CONSTRAINT "iso_fk_ece43b373ac1b7d0fd76" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agents'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['parent_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agents" ADD CONSTRAINT "iso_fk_9ff1dd5346a63a5fc796" FOREIGN KEY("parent_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("parent_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agents'::regclass AND c.confrelid='public.attachments'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['avatar_attachment_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agents" ADD CONSTRAINT "iso_fk_0e02ed532e6c17dd208c" FOREIGN KEY("avatar_attachment_id","organization_id","team_id","isolation_state") REFERENCES public."attachments"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("avatar_attachment_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agents'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','owner_user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agents',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."agents" ADD CONSTRAINT "iso_subject_4c4f11f6f1ad1829be24" FOREIGN KEY("owner_user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
CREATE UNIQUE INDEX "iso_ref_da8aafb46053e5504cad" ON public."model_subscriptions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agents'::regclass AND c.confrelid='public.model_subscriptions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['model_subscription_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agents" ADD CONSTRAINT "iso_fk_c73613dc8bac9b8f0d92" FOREIGN KEY("model_subscription_id","organization_id","team_id","isolation_state") REFERENCES public."model_subscriptions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("model_subscription_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_733a3eeab4913796893a" ON public."agents"("organization_id","id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_specialists'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','coordinator_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_specialists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_specialists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_specialists" ADD CONSTRAINT "iso_fk_afe5a563618a52c5f0cd" FOREIGN KEY("organization_id","coordinator_agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_specialists'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','specialist_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_specialists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_specialists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_specialists" ADD CONSTRAINT "iso_fk_caebf9ad82db81f52609" FOREIGN KEY("organization_id","specialist_agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_specialist_graph_revisions'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','root_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_specialist_graph_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_specialist_graph_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_specialist_graph_revisions" ADD CONSTRAINT "iso_fk_e3f074485bffe985890b" FOREIGN KEY("organization_id","root_agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','coordinator_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_f8ac98b17749663b038f" FOREIGN KEY("organization_id","coordinator_agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','target_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_435fb3404ca50a14d5ae" FOREIGN KEY("organization_id","target_agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_2215130355a2a883a1a1" FOREIGN KEY("root_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['parent_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_1002d1dd658cb5d99e10" FOREIGN KEY("parent_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['target_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_878665ed3c9aca737473" FOREIGN KEY("target_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("target_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['continuation_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_ad785e53019860678fbe" FOREIGN KEY("continuation_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("continuation_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_2a6135c1ac898e07b784" ON public."agent_specialists"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.agent_specialists'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['relationship_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_2083bb8db29650e4df2d" FOREIGN KEY("relationship_id","organization_id","team_id","isolation_state") REFERENCES public."agent_specialists"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("relationship_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_0918ffb65691526ddad2" ON public."outcome_jobs"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_delegations'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_delegations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_fk_3a6a6e1760cd8f2f4787" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("outcome_job_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_fbf440666e5fa32c6621" ON public."outcome_job_setup_revisions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.outcome_job_setup_revisions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['current_setup_revision_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_e436f52125e8a958d01d" FOREIGN KEY("current_setup_revision_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_job_setup_revisions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("current_setup_revision_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.outcome_job_setup_revisions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['approved_setup_revision_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_25b54baf3866bedebfbc" FOREIGN KEY("approved_setup_revision_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_job_setup_revisions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("approved_setup_revision_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_f9601dc74bfb9a7ac9ea" FOREIGN KEY("origin_thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_5ca186fafd5ee2eb51e8" FOREIGN KEY("root_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("root_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['lead_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_37fe02ec8162cc3fc303" FOREIGN KEY("lead_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['saved_lead_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_6b9be243e6a65fe60514" FOREIGN KEY("saved_lead_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("saved_lead_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_9e23d501c138ba9dad79" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("project_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_jobs'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_fk_4e285efed3920107c8e0" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("task_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_setup_revisions'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_setup_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_setup_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_setup_revisions" ADD CONSTRAINT "iso_fk_8423b1046dd5cc188a8c" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_setup_revisions'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['proposed_by_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_setup_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_setup_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_setup_revisions" ADD CONSTRAINT "iso_fk_5369cc02a4823e5b4406" FOREIGN KEY("proposed_by_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("proposed_by_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_setup_revisions'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['proposed_by_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_setup_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_setup_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_setup_revisions" ADD CONSTRAINT "iso_fk_b250bf1718584624fdd4" FOREIGN KEY("proposed_by_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("proposed_by_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_d492f9d40148020c8528" ON public."agent_cards"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_setup_revisions'::regclass AND c.confrelid='public.agent_cards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['approval_card_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_setup_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_setup_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_setup_revisions" ADD CONSTRAINT "iso_fk_202f2858e859f6a6cc4c" FOREIGN KEY("approval_card_id","organization_id","team_id","isolation_state") REFERENCES public."agent_cards"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("approval_card_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_specialists'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_specialists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_specialists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_specialists" ADD CONSTRAINT "iso_fk_1ff09f6e2dc4c4be79c1" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_specialists'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['coordinator_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_specialists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_specialists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_specialists" ADD CONSTRAINT "iso_fk_8c7a393e91d580d703a4" FOREIGN KEY("coordinator_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_specialists'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['specialist_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_specialists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_specialists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_specialists" ADD CONSTRAINT "iso_fk_f18be886d0c3f5a5310f" FOREIGN KEY("specialist_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_specialists'::regclass AND c.confrelid='public.outcome_job_setup_revisions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['setup_revision_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_specialists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_specialists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_specialists" ADD CONSTRAINT "iso_fk_18940c1b5a3176e2b9fd" FOREIGN KEY("setup_revision_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_job_setup_revisions"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_configured_agents'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_configured_agents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_configured_agents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_configured_agents" ADD CONSTRAINT "iso_fk_e0cc09addbbd627104dd" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_configured_agents'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_configured_agents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_configured_agents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_configured_agents" ADD CONSTRAINT "iso_fk_7863359ae163b1a97781" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_access_blocks'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_access_blocks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_access_blocks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_access_blocks" ADD CONSTRAINT "iso_fk_ca13613e87bc021f815d" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_access_blocks'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_access_blocks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_access_blocks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_access_blocks" ADD CONSTRAINT "iso_fk_163cde4871fea1605d51" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_access_blocks'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_access_blocks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_access_blocks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_access_blocks" ADD CONSTRAINT "iso_fk_712bed1889daebee8139" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_8faa2905980e7f1a4669" ON public."agent_delegations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_access_blocks'::regclass AND c.confrelid='public.agent_delegations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['delegation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_access_blocks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_access_blocks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_access_blocks" ADD CONSTRAINT "iso_fk_22f783a071596d2ee48c" FOREIGN KEY("delegation_id","organization_id","team_id","isolation_state") REFERENCES public."agent_delegations"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("delegation_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_artifacts'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_artifacts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_artifacts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_artifacts" ADD CONSTRAINT "iso_fk_c1e5ce4cd30da378b3d8" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_artifacts'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['produced_by_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_artifacts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_artifacts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_artifacts" ADD CONSTRAINT "iso_fk_2104803ca938cb4795d0" FOREIGN KEY("produced_by_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("produced_by_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.outcome_job_artifacts'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['produced_by_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','outcome_job_artifacts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'outcome_job_artifacts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."outcome_job_artifacts" ADD CONSTRAINT "iso_fk_0de6245049d0c9cdef3a" FOREIGN KEY("produced_by_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("produced_by_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_bindings'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_bindings" ADD CONSTRAINT "iso_fk_00fe6e95b12bd7435a97" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_bindings'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_bindings" ADD CONSTRAINT "iso_fk_6d5b86e16f9e054d166f" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.model_subscriptions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['model_subscription_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_0205bd36017dc6aeba46" FOREIGN KEY("model_subscription_id","organization_id","team_id","isolation_state") REFERENCES public."model_subscriptions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("model_subscription_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_e2f708c743a7e5275ad0" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_cf7b83e17a1820a8b0f1" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_8e82b67d8e347f63f26c" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_824e017f725c230f0cc1" ON public."agent_trigger_deliveries"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.agent_trigger_deliveries'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_delivery_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_197103ad194b329dae4b" FOREIGN KEY("trigger_delivery_id","organization_id","team_id","isolation_state") REFERENCES public."agent_trigger_deliveries"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_delivery_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_5f7463201d8c16681ebc" FOREIGN KEY("trigger_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['restart_of_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_5b4d6cbf2a4475694cf7" FOREIGN KEY("restart_of_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("restart_of_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['continuation_of_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_c2bb835d47a1a4fafb26" FOREIGN KEY("continuation_of_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("continuation_of_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.agent_delegations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['delegation_invocation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_71e98994e73cc1263315" FOREIGN KEY("delegation_invocation_id","organization_id","team_id","isolation_state") REFERENCES public."agent_delegations"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("delegation_invocation_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.runs'::regclass AND c.confrelid='public.outcome_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['outcome_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."runs" ADD CONSTRAINT "iso_fk_7545258e9a4c0ee71f15" FOREIGN KEY("outcome_job_id","organization_id","team_id","isolation_state") REFERENCES public."outcome_jobs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("outcome_job_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_a18fb09276a335864584" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_efd9ea7e6f0cc876be99" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_b2964c809e2b512fb76c" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['response_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_ba285b4286c7dc65d7ea" FOREIGN KEY("response_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("response_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_dc3ae86db59ea5d57746" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_bedb271c44f3d888b818" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['wait_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_4e92e91689866ad78569" FOREIGN KEY("wait_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("wait_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['resumed_by_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_82baea92af8b8d853a05" FOREIGN KEY("resumed_by_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("resumed_by_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_4c785604466de7eb2b72" ON public."executor_continuations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.executor_continuations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_access_change_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_43d451272bf59634b514" FOREIGN KEY("executor_access_change_id","organization_id","team_id","isolation_state") REFERENCES public."executor_continuations"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("executor_access_change_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_cards'::regclass AND c.confrelid='public.executor_continuations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_workspace_promotion_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_cards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_cards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_cards" ADD CONSTRAINT "iso_fk_821e6e5efa8cc467d4d6" FOREIGN KEY("executor_workspace_promotion_id","organization_id","team_id","isolation_state") REFERENCES public."executor_continuations"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("executor_workspace_promotion_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_d8e4a5feae5008e90e22" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_db665e75db2c8a41834b" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_359ee140f04c45672c22" FOREIGN KEY("origin_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_trigger_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_fb8feb30aabb3c50c48a" FOREIGN KEY("origin_trigger_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("origin_trigger_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_8e8f24b75dc3f7ef56e3" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.mcp_server_instances'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['mcp_instance_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_2ce5db0200a98a4140f4" FOREIGN KEY("mcp_instance_id","organization_id","team_id","isolation_state") REFERENCES public."mcp_server_instances"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("mcp_instance_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_d5f54d7bfe80ae557286" ON public."comms_connections"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['comms_connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_f5074b930e4e60f8ddb4" FOREIGN KEY("comms_connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("comms_connection_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_app_connection_requests'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['continuation_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_app_connection_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_app_connection_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_app_connection_requests" ADD CONSTRAINT "iso_fk_81844dadda4db05808fc" FOREIGN KEY("continuation_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("continuation_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_handoff_requests'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['target_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_handoff_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_handoff_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_handoff_requests" ADD CONSTRAINT "iso_fk_bad8da17a8f75ee9533e" FOREIGN KEY("target_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_handoff_requests'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['from_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_handoff_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_handoff_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_handoff_requests" ADD CONSTRAINT "iso_fk_ceaee14fafc9a2853ce5" FOREIGN KEY("from_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_handoff_requests'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_handoff_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_handoff_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_handoff_requests" ADD CONSTRAINT "iso_fk_0acbb4895a09c3e075ef" FOREIGN KEY("origin_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_handoff_requests'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['destination_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_handoff_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_handoff_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_handoff_requests" ADD CONSTRAINT "iso_fk_88d2755c341c5af807fd" FOREIGN KEY("destination_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_handoff_requests'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['destination_thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_handoff_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_handoff_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_handoff_requests" ADD CONSTRAINT "iso_fk_e629a87a9da0772a04d5" FOREIGN KEY("destination_thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_handoff_requests'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['brief_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_handoff_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_handoff_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_handoff_requests" ADD CONSTRAINT "iso_fk_277fcb73da3bf55a4fa0" FOREIGN KEY("brief_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_checkpoints'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_checkpoints',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_checkpoints',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_checkpoints" ADD CONSTRAINT "iso_fk_a59256e5c57b35b5dde1" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_tool_effects'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_tool_effects',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_tool_effects',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_tool_effects" ADD CONSTRAINT "iso_fk_67d4c4a69e13dc912fc4" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_document_sessions'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_document_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_document_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_document_sessions" ADD CONSTRAINT "iso_fk_a8f8251929ddaa54be4a" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_f3a70efff2d7e48991ac" ON public."run_document_sessions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_document_chunks'::regclass AND c.confrelid='public.run_document_sessions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['session_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_document_chunks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_document_chunks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_document_chunks" ADD CONSTRAINT "iso_fk_614fee2ac15e66edc01e" FOREIGN KEY("session_id","organization_id","team_id","isolation_state") REFERENCES public."run_document_sessions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thinking_chunks'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thinking_chunks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thinking_chunks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thinking_chunks" ADD CONSTRAINT "iso_fk_a50ab32d27dcc42e9533" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thread_pending_messages'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thread_pending_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thread_pending_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_fk_22c7d70c3dc514a28c3e" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thread_pending_messages'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thread_pending_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thread_pending_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_fk_9b94f07f14d561a72200" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thread_pending_messages'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thread_pending_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thread_pending_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_fk_b1cf39278a0be8b68342" FOREIGN KEY("message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thread_pending_messages'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thread_pending_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thread_pending_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_fk_a5a5ca6d907e1e29af89" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thread_pending_messages'::regclass AND c.confrelid='public.agent_trigger_deliveries'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_delivery_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thread_pending_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thread_pending_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_fk_30307411168b200832b0" FOREIGN KEY("trigger_delivery_id","organization_id","team_id","isolation_state") REFERENCES public."agent_trigger_deliveries"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_delivery_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_c0c28f77404f2b4d5644" ON public."agent_mailbox_messages"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_thread_pending_messages'::regclass AND c.confrelid='public.agent_mailbox_messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['mailbox_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_thread_pending_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_thread_pending_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_fk_de3fce56c5c9b5f9a665" FOREIGN KEY("mailbox_message_id","organization_id","team_id","isolation_state") REFERENCES public."agent_mailbox_messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("mailbox_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_triggers'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_triggers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_fk_0c9e933173e6c4cf3ea3" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_6042adb9735c6b4ab1ab" ON public."workflow_installations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_triggers'::regclass AND c.confrelid='public.workflow_installations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_installation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_triggers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_fk_c328dce13ba7a78426b5" FOREIGN KEY("workflow_installation_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_installations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_triggers'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['target_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_triggers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_fk_c0a845a4c44690d00a99" FOREIGN KEY("target_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("target_channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_triggers'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['target_thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_triggers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_fk_e493b369e39178fb4841" FOREIGN KEY("target_thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("target_thread_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_triggers'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['scope_project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_triggers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_fk_af95c1e0760099d8bf08" FOREIGN KEY("scope_project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("scope_project_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_triggers'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['scope_board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_triggers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_fk_b0f4da1631caaca310a7" FOREIGN KEY("scope_board_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("scope_board_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_trigger_deliveries'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_trigger_deliveries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_trigger_deliveries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_trigger_deliveries" ADD CONSTRAINT "iso_fk_b1b7f0b1c82e56586a91" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_trigger_subject_threads'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_trigger_subject_threads',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_trigger_subject_threads',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_trigger_subject_threads" ADD CONSTRAINT "iso_fk_216a30573e05894fcc90" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_trigger_subject_threads'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_trigger_subject_threads',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_trigger_subject_threads',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_trigger_subject_threads" ADD CONSTRAINT "iso_fk_5e9961e27e18840d63dd" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_9f80e9b0ae8d361d97a8" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_b8fb37f7801051f3a4b8" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_21a33c89c8f0e9ba980c" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_f55f0e2ecc2453f71a01" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_dbad926c6e7d23cc25f9" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_fc15774aee9c5fd7f7da" ON public."executor_standing_policies"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.executor_standing_policies'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['policy_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_8792b3138d9d951f05a2" FOREIGN KEY("policy_id","organization_id","team_id","isolation_state") REFERENCES public."executor_standing_policies"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("policy_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_df6c43627b6b7a9d9b2b" ON public."executors"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_57ce0f4859f2f70d0d4e" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("executor_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_5d59f2d609489cdeada6" ON public."task_events"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_ticket_work'::regclass AND c.confrelid='public.task_events'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['started_by_event_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_ticket_work',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_ticket_work',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_fk_2b05624cd90d154c3fee" FOREIGN KEY("started_by_event_id","organization_id","team_id","isolation_state") REFERENCES public."task_events"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("started_by_event_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_reminders'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_reminders',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_reminders',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_reminders" ADD CONSTRAINT "iso_fk_5c0fb3927358276a82d8" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_reminders'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_reminders',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_reminders',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_reminders" ADD CONSTRAINT "iso_fk_cf11819cf6fdfc76e684" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_8f26ad91a5772aedd4b3" ON public."agent_ticket_work"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_reminders'::regclass AND c.confrelid='public.agent_ticket_work'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['work_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_reminders',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_reminders',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_reminders" ADD CONSTRAINT "iso_fk_424fddf0308749f51c00" FOREIGN KEY("work_id","organization_id","team_id","isolation_state") REFERENCES public."agent_ticket_work"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_reminders'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['created_by_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_reminders',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_reminders',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_reminders" ADD CONSTRAINT "iso_fk_51e0f14340fa7e42c725" FOREIGN KEY("created_by_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("created_by_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.plans'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','plans',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'plans',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."plans" ADD CONSTRAINT "iso_fk_b4b1bdb3e1c029fdf607" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("project_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.plans'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','plans',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'plans',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."plans" ADD CONSTRAINT "iso_fk_49ce78bb278292db7c09" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.plans'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','plans',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'plans',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."plans" ADD CONSTRAINT "iso_fk_795e37cea653ba01d0f2" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.plans'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','plans',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'plans',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."plans" ADD CONSTRAINT "iso_fk_77b2fb8eb998eaefb54d" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todo_templates'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todo_templates',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todo_templates',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todo_templates" ADD CONSTRAINT "iso_fk_eadf88fe5adc92188506" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todo_templates'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['proposed_by_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todo_templates',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todo_templates',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todo_templates" ADD CONSTRAINT "iso_fk_8118e60523d4b550b59c" FOREIGN KEY("proposed_by_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("proposed_by_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todos'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todos',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todos',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todos" ADD CONSTRAINT "iso_fk_387ffb888bcea614d70d" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_c0343133dc6d16b0ede4" ON public."agent_todo_templates"("agent_id","id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todos'::regclass AND c.confrelid='public.agent_todo_templates'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id','template_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['agent_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todos',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todos',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todos" ADD CONSTRAINT "iso_fk_bdc5e44214c69a4025d5" FOREIGN KEY("agent_id","template_id","organization_id","team_id","isolation_state") REFERENCES public."agent_todo_templates"("agent_id","id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todos'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todos',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todos',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todos" ADD CONSTRAINT "iso_fk_6a3f493b9eaffa4403d2" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todos'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todos',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todos',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todos" ADD CONSTRAINT "iso_fk_41916bcf2d6c9cd126c9" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("thread_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todos'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['active_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todos',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todos',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todos" ADD CONSTRAINT "iso_fk_ee7ac9f1bf9a8e070d42" FOREIGN KEY("active_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("active_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_1e5a66458f02a19805ae" ON public."agent_todos"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_todo_steps'::regclass AND c.confrelid='public.agent_todos'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['todo_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_todo_steps',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_todo_steps',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_todo_steps" ADD CONSTRAINT "iso_fk_709af9b2f8cfe4fad095" FOREIGN KEY("todo_id","organization_id","team_id","isolation_state") REFERENCES public."agent_todos"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_mailbox_messages'::regclass AND c.confrelid='public.task_sets'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_set_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_mailbox_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_mailbox_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_mailbox_messages" ADD CONSTRAINT "iso_fk_83b64fa5dcd9ac82aa7d" FOREIGN KEY("task_set_id","organization_id","team_id","isolation_state") REFERENCES public."task_sets"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_mailbox_messages'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_mailbox_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_mailbox_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_mailbox_messages" ADD CONSTRAINT "iso_fk_649acf9109c361bd6f23" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("thread_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_037f59ba6797b8750542" ON public."workflow_templates"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_installations'::regclass AND c.confrelid='public.workflow_templates'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_template_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_installations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_installations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_installations" ADD CONSTRAINT "iso_fk_526fb942537c19ef954c" FOREIGN KEY("workflow_template_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_templates"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_installations'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_installations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_installations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_installations" ADD CONSTRAINT "iso_fk_541ced38cd90d06b0148" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_state_entries'::regclass AND c.confrelid='public.workflow_installations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_installation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_state_entries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_state_entries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_state_entries" ADD CONSTRAINT "iso_fk_05f07e314da6ef38d90c" FOREIGN KEY("workflow_installation_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_installations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_state_entries'::regclass AND c.confrelid='public.workflow_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_state_entries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_state_entries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_state_entries" ADD CONSTRAINT "iso_fk_8d07b834d3c464e1fe01" FOREIGN KEY("workflow_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("workflow_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_41a69b02ece3b9ed9f5d" ON public."workflow_step_runs"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_state_entries'::regclass AND c.confrelid='public.workflow_step_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_step_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_state_entries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_state_entries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_state_entries" ADD CONSTRAINT "iso_fk_1c86894633375e4681b1" FOREIGN KEY("workflow_step_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_step_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("workflow_step_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.workflow_installations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['installation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_9dfbd45450f340562f91" FOREIGN KEY("installation_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_installations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_25a572963fb32184b333" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.agent_trigger_deliveries'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_delivery_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_5e8df89e618d54b6ba03" FOREIGN KEY("trigger_delivery_id","organization_id","team_id","isolation_state") REFERENCES public."agent_trigger_deliveries"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_delivery_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['parent_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_037ec227f8b2e06cab2b" FOREIGN KEY("parent_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("parent_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.workflow_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['retried_from_workflow_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_c07274a7477863f4f264" FOREIGN KEY("retried_from_workflow_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("retried_from_workflow_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_28fecef46a817f2e508b" ON public."plans"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.plans'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['plan_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_48210c37903afbe543d6" FOREIGN KEY("plan_id","organization_id","team_id","isolation_state") REFERENCES public."plans"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("plan_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_85ac37439de6982d6e93" ON public."plan_steps"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.plan_steps'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['plan_step_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_bd05d083a33014aa290e" FOREIGN KEY("plan_step_id","organization_id","team_id","isolation_state") REFERENCES public."plan_steps"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("plan_step_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_1302945110acb67edb7d" FOREIGN KEY("origin_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("origin_channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_aa4b5741fa3cee51ab70" FOREIGN KEY("origin_thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("origin_thread_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['origin_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_d84c0fc4b91dee091e53" FOREIGN KEY("origin_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("origin_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_runs'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['reply_root_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_runs" ADD CONSTRAINT "iso_fk_3b56ab63a50f0d4dfb1a" FOREIGN KEY("reply_root_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("reply_root_message_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_step_runs'::regclass AND c.confrelid='public.workflow_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_step_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_step_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_step_runs" ADD CONSTRAINT "iso_fk_c5fb11b3d8879b8c09de" FOREIGN KEY("workflow_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_step_runs'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['assigned_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_step_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_step_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_step_runs" ADD CONSTRAINT "iso_fk_69e14cea07c5609efbed" FOREIGN KEY("assigned_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("assigned_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_step_runs'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_step_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_step_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_step_runs" ADD CONSTRAINT "iso_fk_e54853522076b797f7b3" FOREIGN KEY("agent_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.workflow_step_runs'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','workflow_step_runs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'workflow_step_runs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."workflow_step_runs" ADD CONSTRAINT "iso_fk_6b261d57ca21311e7810" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("task_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_689c4bcacbd9b7146e88" ON public."execution_environment_templates"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_environment_instances'::regclass AND c.confrelid='public.execution_environment_templates'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['template_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_environment_instances',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_environment_instances',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_environment_instances" ADD CONSTRAINT "iso_fk_093eca754c79a029db97" FOREIGN KEY("template_id","organization_id","team_id","isolation_state") REFERENCES public."execution_environment_templates"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_environment_instances'::regclass AND c.confrelid='public.workflow_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_environment_instances',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_environment_instances',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_environment_instances" ADD CONSTRAINT "iso_fk_61a47959192b1b54dfc7" FOREIGN KEY("workflow_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("workflow_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_environment_instances'::regclass AND c.confrelid='public.workflow_step_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_step_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_environment_instances',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_environment_instances',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_environment_instances" ADD CONSTRAINT "iso_fk_4fcd87c81b796422d30f" FOREIGN KEY("workflow_step_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_step_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("workflow_step_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_environment_instances'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_environment_instances',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_environment_instances',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_environment_instances" ADD CONSTRAINT "iso_fk_d9469350db70e8b609ba" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_environment_instances'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_environment_instances',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_environment_instances',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_environment_instances" ADD CONSTRAINT "iso_fk_8662dd19401c775f6f0d" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_765a327b5ab30961d514" ON public."execution_environment_instances"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_leases'::regclass AND c.confrelid='public.execution_environment_instances'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['instance_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_leases',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_leases',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_leases" ADD CONSTRAINT "iso_fk_e7540fd28d744f5c2e80" FOREIGN KEY("instance_id","organization_id","team_id","isolation_state") REFERENCES public."execution_environment_instances"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_usage_ledger'::regclass AND c.confrelid='public.execution_environment_instances'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['instance_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_usage_ledger',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_usage_ledger',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_usage_ledger" ADD CONSTRAINT "iso_fk_29494723a429f813292d" FOREIGN KEY("instance_id","organization_id","team_id","isolation_state") REFERENCES public."execution_environment_instances"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_usage_ledger'::regclass AND c.confrelid='public.execution_environment_templates'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['template_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_usage_ledger',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_usage_ledger',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_usage_ledger" ADD CONSTRAINT "iso_fk_1bb6457bb501621b21a4" FOREIGN KEY("template_id","organization_id","team_id","isolation_state") REFERENCES public."execution_environment_templates"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_usage_ledger'::regclass AND c.confrelid='public.workflow_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_usage_ledger',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_usage_ledger',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_usage_ledger" ADD CONSTRAINT "iso_fk_de667955b354b2154140" FOREIGN KEY("workflow_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("workflow_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.execution_usage_ledger'::regclass AND c.confrelid='public.workflow_step_runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['workflow_step_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','execution_usage_ledger',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'execution_usage_ledger',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."execution_usage_ledger" ADD CONSTRAINT "iso_fk_ef1eeb3b8eb07229269e" FOREIGN KEY("workflow_step_run_id","organization_id","team_id","isolation_state") REFERENCES public."workflow_step_runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("workflow_step_run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.resource_locks'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','resource_locks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'resource_locks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."resource_locks" ADD CONSTRAINT "iso_fk_9272b4d13c242c22a371" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.resource_locks'::regclass AND c.confrelid='public.plans'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['plan_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','resource_locks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'resource_locks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."resource_locks" ADD CONSTRAINT "iso_fk_c578911e875fc8867870" FOREIGN KEY("plan_id","organization_id","team_id","isolation_state") REFERENCES public."plans"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("plan_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.resource_locks'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','resource_locks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'resource_locks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."resource_locks" ADD CONSTRAINT "iso_fk_c03b693600cf949ba36a" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_186879ccecf89076c6a9" ON public."tool_bundles"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tool_registry_entries'::regclass AND c.confrelid='public.tool_bundles'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['bundle_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_registry_entries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tool_registry_entries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tool_registry_entries" ADD CONSTRAINT "iso_fk_68d4567a50c1094bd764" FOREIGN KEY("bundle_id","organization_id","team_id","isolation_state") REFERENCES public."tool_bundles"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("bundle_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tool_registry_entries'::regclass AND c.confrelid='public.mcp_server_instances'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['mcp_instance_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_registry_entries',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tool_registry_entries',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tool_registry_entries" ADD CONSTRAINT "iso_fk_b4812af7153ea175e5c7" FOREIGN KEY("mcp_instance_id","organization_id","team_id","isolation_state") REFERENCES public."mcp_server_instances"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("mcp_instance_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.mcp_server_credential_overrides'::regclass AND c.confrelid='public.mcp_server_instances'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['instance_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_server_credential_overrides',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'mcp_server_credential_overrides',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."mcp_server_credential_overrides" ADD CONSTRAINT "iso_fk_3d8d4a99f39c570f8030" FOREIGN KEY("instance_id","organization_id","team_id","isolation_state") REFERENCES public."mcp_server_instances"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tool_grants'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tool_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tool_grants" ADD CONSTRAINT "iso_fk_1bd6ba1579a950c9a158" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_7cfd46d8443842daf35e" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_2afbc3d0a8ccffebabcc" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_a08993e5d54453e0a1bf" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("project_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.boards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['board_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_4080530437ea291aa44f" FOREIGN KEY("board_id","organization_id","team_id","isolation_state") REFERENCES public."boards"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("board_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_a03216d43b4e703ac747" ON public."iterations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.iterations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['iteration_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_465effcd20935a96b2f5" FOREIGN KEY("iteration_id","organization_id","team_id","isolation_state") REFERENCES public."iterations"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("iteration_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['assignee_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_c13d184215feca7e8773" FOREIGN KEY("assignee_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("assignee_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['parent_task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_b5e47b4478b6afa5b35e" FOREIGN KEY("parent_task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("parent_task_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_8020e417af9248dfcf17" ON public."task_types"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tasks'::regclass AND c.confrelid='public.task_types'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['type_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tasks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tasks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tasks" ADD CONSTRAINT "iso_fk_3118b47ed0fb732644b5" FOREIGN KEY("type_id","organization_id","team_id","isolation_state") REFERENCES public."task_types"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("type_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_embeddings'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_embeddings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_embeddings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_embeddings" ADD CONSTRAINT "iso_fk_e07587dc000ee5e4a197" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_checklists'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_checklists',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_checklists',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_checklists" ADD CONSTRAINT "iso_fk_efa390360b13e2b272d2" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_45f0a6eb4928ea54d156" ON public."task_checklists"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_checklist_steps'::regclass AND c.confrelid='public.task_checklists'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['checklist_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_checklist_steps',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_checklist_steps',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_checklist_steps" ADD CONSTRAINT "iso_fk_f08bc7d8e6b7d51896cd" FOREIGN KEY("checklist_id","organization_id","team_id","isolation_state") REFERENCES public."task_checklists"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_events'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_events',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_events',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_events" ADD CONSTRAINT "iso_fk_2ab24f4c0db26028a6b4" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tool_calls'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_calls',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tool_calls',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tool_calls" ADD CONSTRAINT "iso_fk_6b344dd7edf3d4ffee62" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_7f81b9d57092adb136be" ON public."executor_bindings"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.tool_calls'::regclass AND c.confrelid='public.executor_bindings'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_binding_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_calls',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'tool_calls',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."tool_calls" ADD CONSTRAINT "iso_fk_3f0bfdb8e97a815a6eb3" FOREIGN KEY("executor_binding_id","organization_id","team_id","isolation_state") REFERENCES public."executor_bindings"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("executor_binding_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executors'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executors',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executors',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executors" ADD CONSTRAINT "iso_fk_4d72972eaac079c88e7a" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_team_access'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_team_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_team_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_team_access" ADD CONSTRAINT "iso_fk_da442f94ff60cd8b3b9f" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_project_access'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_project_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_project_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_project_access" ADD CONSTRAINT "iso_fk_0cf35b3af67e99b525a8" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_project_access'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_project_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_project_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_project_access" ADD CONSTRAINT "iso_fk_cdb45369d4266bdd7e69" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_host_sessions'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_host_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_host_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_host_sessions" ADD CONSTRAINT "iso_fk_f588248e9e41ba720f03" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_6dcb7bea1afd3145bc56" ON public."executor_host_sessions"("executor_id","session_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_host_session_shares'::regclass AND c.confrelid='public.executor_host_sessions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id','session_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['executor_id','session_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_host_session_shares',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_host_session_shares',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_host_session_shares" ADD CONSTRAINT "iso_fk_dc6e061002d299f810c8" FOREIGN KEY("executor_id","session_id","organization_id","team_id","isolation_state") REFERENCES public."executor_host_sessions"("executor_id","session_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_pairing_codes'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_pairing_codes',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_pairing_codes',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_pairing_codes" ADD CONSTRAINT "iso_fk_d43955163448928b3f0c" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_enrollments'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_enrollments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_enrollments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_enrollments" ADD CONSTRAINT "iso_fk_b3e23adff0a8ada31a95" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_capability_revisions'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_capability_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_capability_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_capability_revisions" ADD CONSTRAINT "iso_fk_b09b9f68a64fa028d251" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_private_assignments'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_private_assignments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_private_assignments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_private_assignments" ADD CONSTRAINT "iso_fk_0ff20830ec05e0d9b954" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_private_assignments'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_private_assignments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_private_assignments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_private_assignments" ADD CONSTRAINT "iso_fk_c7e3b68cb60307d9161e" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_agent_operation_grants'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_agent_operation_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_agent_operation_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_agent_operation_grants" ADD CONSTRAINT "iso_fk_5936fb7759f5e6d90151" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_agent_operation_grants'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_agent_operation_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_agent_operation_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_agent_operation_grants" ADD CONSTRAINT "iso_fk_74b006aca7324b55b09b" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_sessions'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_sessions" ADD CONSTRAINT "iso_fk_a789c5fac01dc3eec448" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_sessions'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_sessions" ADD CONSTRAINT "iso_fk_e08ddfd64b0e29b09985" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_02d6544b71e6a142053c" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_a8dfd964d05996794054" ON public."executor_capability_revisions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.executor_capability_revisions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['capability_revision_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_2ad53f2f318818b58aae" FOREIGN KEY("capability_revision_id","organization_id","team_id","isolation_state") REFERENCES public."executor_capability_revisions"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_ed1b52b356a67a2b07e4" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_0e450fb486aa87f7ef36" ON public."executor_sessions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.executor_sessions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['session_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_d7e281d7f768144862ed" FOREIGN KEY("session_id","organization_id","team_id","isolation_state") REFERENCES public."executor_sessions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("session_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_00f715ba7e12a5a05f58" ON public."executor_conversation_leases"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.executor_conversation_leases'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['lease_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_a60e1a5a559fd23f1dcb" FOREIGN KEY("lease_id","organization_id","team_id","isolation_state") REFERENCES public."executor_conversation_leases"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.executor_standing_policies'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['standing_policy_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_85741b63630b422f251c" FOREIGN KEY("standing_policy_id","organization_id","team_id","isolation_state") REFERENCES public."executor_standing_policies"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("standing_policy_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_bindings'::regclass AND c.confrelid='public.agent_ticket_work'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['ticket_work_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_bindings" ADD CONSTRAINT "iso_fk_92df6c32f669bd954466" FOREIGN KEY("ticket_work_id","organization_id","team_id","isolation_state") REFERENCES public."agent_ticket_work"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("ticket_work_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_conversation_leases'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_conversation_leases',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_conversation_leases',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_conversation_leases" ADD CONSTRAINT "iso_fk_db08b7f164ebe4370d9a" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_conversation_leases'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_conversation_leases',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_conversation_leases',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_conversation_leases" ADD CONSTRAINT "iso_fk_4e45cca288fe83153d13" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_conversation_leases'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_conversation_leases',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_conversation_leases',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_conversation_leases" ADD CONSTRAINT "iso_fk_107c47f7fe45fea39a54" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_conversation_leases'::regclass AND c.confrelid='public.messages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['root_message_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_conversation_leases',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_conversation_leases',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_conversation_leases" ADD CONSTRAINT "iso_fk_b502cba717eb3ea0472e" FOREIGN KEY("root_message_id","organization_id","team_id","isolation_state") REFERENCES public."messages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_conversation_leases'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['launch_run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_conversation_leases',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_conversation_leases',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_conversation_leases" ADD CONSTRAINT "iso_fk_80d278cb081019572c1c" FOREIGN KEY("launch_run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_coding_session_close_requests'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_coding_session_close_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_coding_session_close_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_coding_session_close_requests" ADD CONSTRAINT "iso_fk_27e6575ad8d7df24c552" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_availability_candidates'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_availability_candidates',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_availability_candidates',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_availability_candidates" ADD CONSTRAINT "iso_fk_3a1b41c7c07c3896d052" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_availability_candidates'::regclass AND c.confrelid='public.executor_capability_revisions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['capability_revision_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_availability_candidates',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_availability_candidates',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_availability_candidates" ADD CONSTRAINT "iso_fk_ed4e698dd95fa8268974" FOREIGN KEY("capability_revision_id","organization_id","team_id","isolation_state") REFERENCES public."executor_capability_revisions"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_availability_candidates'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_availability_candidates',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_availability_candidates',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_availability_candidates" ADD CONSTRAINT "iso_fk_6bcaac1bf8aeb9467225" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_availability_candidates'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_availability_candidates',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_availability_candidates',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_availability_candidates" ADD CONSTRAINT "iso_fk_ea996ab69b5ded82ccce" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_standing_policies'::regclass AND c.confrelid='public.agent_triggers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['trigger_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_standing_policies',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_standing_policies',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_standing_policies" ADD CONSTRAINT "iso_fk_89d89e3cff08ca92603e" FOREIGN KEY("trigger_id","organization_id","team_id","isolation_state") REFERENCES public."agent_triggers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("trigger_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_standing_policies'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_standing_policies',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_standing_policies',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_standing_policies" ADD CONSTRAINT "iso_fk_118a3d03422da11722e6" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_standing_policy_executors'::regclass AND c.confrelid='public.executor_standing_policies'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['policy_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_standing_policy_executors',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_standing_policy_executors',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_standing_policy_executors" ADD CONSTRAINT "iso_fk_47cbe31a691cf26dd7c1" FOREIGN KEY("policy_id","organization_id","team_id","isolation_state") REFERENCES public."executor_standing_policies"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_standing_policy_executors'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_standing_policy_executors',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_standing_policy_executors',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_standing_policy_executors" ADD CONSTRAINT "iso_fk_6c2497e88ce36da2d654" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_standing_policy_daily_spend'::regclass AND c.confrelid='public.executor_standing_policies'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['policy_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_standing_policy_daily_spend',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_standing_policy_daily_spend',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_standing_policy_daily_spend" ADD CONSTRAINT "iso_fk_5536d4fb1602acc5551e" FOREIGN KEY("policy_id","organization_id","team_id","isolation_state") REFERENCES public."executor_standing_policies"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_commands'::regclass AND c.confrelid='public.executor_bindings'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['binding_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_commands',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_commands',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_commands" ADD CONSTRAINT "iso_fk_5b1e9ce6d49216c0fb16" FOREIGN KEY("binding_id","organization_id","team_id","isolation_state") REFERENCES public."executor_bindings"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_4ce8f017136986f62117" ON public."queue_jobs"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_commands'::regclass AND c.confrelid='public.queue_jobs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['queue_job_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_commands',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_commands',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_commands" ADD CONSTRAINT "iso_fk_1f4fe006732fdd6ac373" FOREIGN KEY("queue_job_id","organization_id","team_id","isolation_state") REFERENCES public."queue_jobs"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_7df4721edfeab576dee1" ON public."tool_calls"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_commands'::regclass AND c.confrelid='public.tool_calls'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['tool_call_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_commands',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_commands',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_commands" ADD CONSTRAINT "iso_fk_368cc599f327f62c4a17" FOREIGN KEY("tool_call_id","organization_id","team_id","isolation_state") REFERENCES public."tool_calls"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_continuations'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_continuations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_continuations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_continuations" ADD CONSTRAINT "iso_fk_18ebf75aa04312d7eb0c" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_continuations'::regclass AND c.confrelid='public.executor_bindings'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['binding_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_continuations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_continuations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_continuations" ADD CONSTRAINT "iso_fk_c1bc9b842c244a873053" FOREIGN KEY("binding_id","organization_id","team_id","isolation_state") REFERENCES public."executor_bindings"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("binding_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.executor_daemon_challenges'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','executor_daemon_challenges',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'executor_daemon_challenges',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."executor_daemon_challenges" ADD CONSTRAINT "iso_fk_0f9c2b465ec87f37f9cc" FOREIGN KEY("executor_id","organization_id","team_id","isolation_state") REFERENCES public."executors"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.approval_requests'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','approval_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'approval_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."approval_requests" ADD CONSTRAINT "iso_fk_489bb5c921afe4fb5390" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("project_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.approval_requests'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','approval_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'approval_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."approval_requests" ADD CONSTRAINT "iso_fk_4c2f9f1f9102a20dab59" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.approval_requests'::regclass AND c.confrelid='public.tasks'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','approval_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'approval_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."approval_requests" ADD CONSTRAINT "iso_fk_62c69d0726f8276eedac" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("task_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.approval_requests'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','approval_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'approval_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."approval_requests" ADD CONSTRAINT "iso_fk_9d8b66beadb88a2feaec" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("run_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.approval_requests'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','approval_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'approval_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."approval_requests" ADD CONSTRAINT "iso_fk_395f0d942c6ab45b2045" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_9b1484617a0a8a332d34" ON public."agent_access_credentials"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.approval_requests'::regclass AND c.confrelid='public.agent_access_credentials'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_access_credential_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','approval_requests',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'approval_requests',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."approval_requests" ADD CONSTRAINT "iso_fk_3cd57d799f1ff051719c" FOREIGN KEY("agent_access_credential_id","organization_id","team_id","isolation_state") REFERENCES public."agent_access_credentials"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.budget_reservations'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','budget_reservations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'budget_reservations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."budget_reservations" ADD CONSTRAINT "iso_fk_8af586a7bdcb1783974b" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_spaces'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_spaces',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_spaces',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_spaces" ADD CONSTRAINT "iso_fk_7a673f9d1fcfb229b3e7" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_spaces'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['owner_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_spaces',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_spaces',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_spaces" ADD CONSTRAINT "iso_fk_30db0bc79963809dedbc" FOREIGN KEY("owner_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_space_members'::regclass AND c.confrelid='public.knowledge_spaces'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['space_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_space_members',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_space_members',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_space_members" ADD CONSTRAINT "iso_fk_9876d6747e27b834204c" FOREIGN KEY("space_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_spaces"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_space_members'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_space_members',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_space_members',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_space_members" ADD CONSTRAINT "iso_fk_ac92fbb4f6b816d81849" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_pages'::regclass AND c.confrelid='public.knowledge_spaces'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['space_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_pages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_pages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_pages" ADD CONSTRAINT "iso_fk_581ccefe8f09183ff462" FOREIGN KEY("space_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_spaces"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_pages'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['parent_page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_pages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_pages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_pages" ADD CONSTRAINT "iso_fk_e4a469b3eff1fb9273f8" FOREIGN KEY("parent_page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("parent_page_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_4a4107782d902bd7909f" ON public."knowledge_page_versions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_pages'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['published_version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_pages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_pages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_pages" ADD CONSTRAINT "iso_fk_6af8d25a2aef185a24ab" FOREIGN KEY("published_version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("published_version_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_pages'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_pages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_pages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_pages" ADD CONSTRAINT "iso_fk_c391b694a7151d74a4a0" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.spreadsheet_heads'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','spreadsheet_heads',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'spreadsheet_heads',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."spreadsheet_heads" ADD CONSTRAINT "iso_fk_5bcd5419f5963ba7cd68" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.spreadsheet_op_batches'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','spreadsheet_op_batches',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'spreadsheet_op_batches',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."spreadsheet_op_batches" ADD CONSTRAINT "iso_fk_c9906d1bb67703ec651b" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_shares'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_shares',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_shares',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_shares" ADD CONSTRAINT "iso_fk_a3ddef0283468e81bcde" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_versions'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_versions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_versions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_versions" ADD CONSTRAINT "iso_fk_a6bb8a3879c6449a825b" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_document_evidence'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_document_evidence',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_document_evidence',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_document_evidence" ADD CONSTRAINT "iso_fk_42f17664d812834ccce7" FOREIGN KEY("version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_core_documents'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_core_documents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_core_documents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_core_documents" ADD CONSTRAINT "iso_fk_83369a337108860b8d01" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_core_documents'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_core_documents',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_core_documents',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_core_documents" ADD CONSTRAINT "iso_fk_47487b605b5b6c460947" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.personal_agent_core_overlays'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','personal_agent_core_overlays',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'personal_agent_core_overlays',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."personal_agent_core_overlays" ADD CONSTRAINT "iso_fk_6507879bb13edec1cef0" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.personal_agent_core_overlays'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','personal_agent_core_overlays',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'personal_agent_core_overlays',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."personal_agent_core_overlays" ADD CONSTRAINT "iso_fk_c8d8e40e7f087e1555e6" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_core_document_snapshots'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_core_document_snapshots',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_core_document_snapshots',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_core_document_snapshots" ADD CONSTRAINT "iso_fk_3d99948034aeef4d201e" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.run_core_document_snapshots'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','run_core_document_snapshots',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'run_core_document_snapshots',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."run_core_document_snapshots" ADD CONSTRAINT "iso_fk_19e0f102be9ed65f57be" FOREIGN KEY("version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_core_document_migrations'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_core_document_migrations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_core_document_migrations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_core_document_migrations" ADD CONSTRAINT "iso_fk_41c347304f7bdaf4b5ae" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_version_basis_scopes'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_version_basis_scopes',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_version_basis_scopes',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_version_basis_scopes" ADD CONSTRAINT "iso_fk_e13dcf3a3d0e1c14d8be" FOREIGN KEY("version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_version_disclosure_sources'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_version_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_version_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_version_disclosure_sources" ADD CONSTRAINT "iso_fk_7c93bde5b64930eb0078" FOREIGN KEY("version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_version_disclosure_sources'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_version_disclosure_sources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_version_disclosure_sources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_version_disclosure_sources" ADD CONSTRAINT "iso_fk_6a96bc78fb0c568c0463" FOREIGN KEY("source_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_chunks'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_chunks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_chunks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_chunks" ADD CONSTRAINT "iso_fk_c30475e7576e1f03f38e" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_chunks'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_chunks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_chunks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_chunks" ADD CONSTRAINT "iso_fk_0df37cf69eac3a3acdc9" FOREIGN KEY("version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_chunks'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_chunks',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_chunks',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_chunks" ADD CONSTRAINT "iso_fk_3fe280fac5200ec94190" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_links'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_links" ADD CONSTRAINT "iso_fk_86f62994bc64c5ea1903" FOREIGN KEY("source_page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_links'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['target_page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_links" ADD CONSTRAINT "iso_fk_60517c25d37babb0e048" FOREIGN KEY("target_page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("target_page_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.page_labels'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','page_labels',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'page_labels',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."page_labels" ADD CONSTRAINT "iso_fk_9b4aaf20acbc239fbed2" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_annotations'::regclass AND c.confrelid='public.knowledge_pages'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['page_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_annotations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_annotations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_annotations" ADD CONSTRAINT "iso_fk_2cd869d1c61690dc8447" FOREIGN KEY("page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_7aac4bacddf79ee5b705" ON public."knowledge_page_annotations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_annotations'::regclass AND c.confrelid='public.knowledge_page_annotations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['parent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_annotations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_annotations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_annotations" ADD CONSTRAINT "iso_fk_e0e35b5fd1a4e6033e3f" FOREIGN KEY("parent_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_annotations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.knowledge_page_annotation_reactions'::regclass AND c.confrelid='public.knowledge_page_annotations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['annotation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','knowledge_page_annotation_reactions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'knowledge_page_annotation_reactions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."knowledge_page_annotation_reactions" ADD CONSTRAINT "iso_fk_68a9d478b5e65a2679cf" FOREIGN KEY("annotation_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_annotations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_reasonings'::regclass AND c.confrelid='public.thoughts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thought_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_reasonings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_reasonings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_reasonings" ADD CONSTRAINT "iso_fk_e170f41942388d67cde3" FOREIGN KEY("thought_id","organization_id","team_id","isolation_state") REFERENCES public."thoughts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_links'::regclass AND c.confrelid='public.thoughts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_links" ADD CONSTRAINT "iso_fk_cd0bae39dbcc50935417" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."thoughts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_links'::regclass AND c.confrelid='public.thoughts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['target_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_links" ADD CONSTRAINT "iso_fk_71f50acfc3c80279fcea" FOREIGN KEY("target_id","organization_id","team_id","isolation_state") REFERENCES public."thoughts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_audit_logs'::regclass AND c.confrelid='public.thoughts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thought_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_audit_logs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_audit_logs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_audit_logs" ADD CONSTRAINT "iso_fk_3552d5d4e897bf2365c5" FOREIGN KEY("thought_id","organization_id","team_id","isolation_state") REFERENCES public."thoughts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.thought_recalls'::regclass AND c.confrelid='public.thoughts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thought_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','thought_recalls',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'thought_recalls',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."thought_recalls" ADD CONSTRAINT "iso_fk_1f51be8f3922d4b0765f" FOREIGN KEY("thought_id","organization_id","team_id","isolation_state") REFERENCES public."thoughts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.calls'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','calls',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'calls',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."calls" ADD CONSTRAINT "iso_fk_a6b4abb76f5e77c310ec" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.calls'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['created_via_agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','calls',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'calls',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."calls" ADD CONSTRAINT "iso_fk_43350e5f0e769c4aea2b" FOREIGN KEY("created_via_agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("created_via_agent_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.call_invites'::regclass AND c.confrelid='public.calls'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['call_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','call_invites',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'call_invites',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."call_invites" ADD CONSTRAINT "iso_fk_d1f7c3c195441dd8ea41" FOREIGN KEY("call_id","organization_id","team_id","isolation_state") REFERENCES public."calls"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.call_participants'::regclass AND c.confrelid='public.calls'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['call_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','call_participants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'call_participants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."call_participants" ADD CONSTRAINT "iso_fk_c085a3fe11cb11006185" FOREIGN KEY("call_id","organization_id","team_id","isolation_state") REFERENCES public."calls"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_032203ce942204dc00ad" ON public."secrets"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.secret_grants'::regclass AND c.confrelid='public.secrets'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['secret_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','secret_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'secret_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."secret_grants" ADD CONSTRAINT "iso_fk_0e02e53ceaa60e5cf543" FOREIGN KEY("secret_id","organization_id","team_id","isolation_state") REFERENCES public."secrets"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.feedback'::regclass AND c.confrelid='public.attachments'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['attachment_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','feedback',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'feedback',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."feedback" ADD CONSTRAINT "iso_fk_e7b5c07fef4aeb6e8e3c" FOREIGN KEY("attachment_id","organization_id","team_id","isolation_state") REFERENCES public."attachments"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("attachment_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.gmail_draft_actions'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','gmail_draft_actions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'gmail_draft_actions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."gmail_draft_actions" ADD CONSTRAINT "iso_fk_a9c5d0d6e3804dd652cb" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.send_authorization_grants'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','send_authorization_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'send_authorization_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."send_authorization_grants" ADD CONSTRAINT "iso_fk_e204ba2fca1c50218e8a" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.send_authorization_grants'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','send_authorization_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'send_authorization_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."send_authorization_grants" ADD CONSTRAINT "iso_fk_550f951a1ee252aad383" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_connection_credentials'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_connection_credentials',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_connection_credentials',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_connection_credentials" ADD CONSTRAINT "iso_fk_e8aea2e318e36912ae25" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_resources'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_resources',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_resources',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_resources" ADD CONSTRAINT "iso_fk_075c163d52aef4ef8a7b" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_sync_jobs'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_sync_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_sync_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_sync_jobs" ADD CONSTRAINT "iso_fk_f81602f3bac9d3769cc3" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_148569cc7c4ef0950d1d" ON public."comms_resources"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_sync_jobs'::regclass AND c.confrelid='public.comms_resources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['resource_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_sync_jobs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_sync_jobs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_sync_jobs" ADD CONSTRAINT "iso_fk_10f240408b0d1dc51693" FOREIGN KEY("resource_id","organization_id","team_id","isolation_state") REFERENCES public."comms_resources"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("resource_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_events'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_events',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_events',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_events" ADD CONSTRAINT "iso_fk_fd77b2bd9dea02cea5aa" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_subscriptions'::regclass AND c.confrelid='public.comms_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_subscriptions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_subscriptions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_subscriptions" ADD CONSTRAINT "iso_fk_faec20fc480330e8b3cf" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_subscriptions'::regclass AND c.confrelid='public.comms_resources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['resource_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_subscriptions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_subscriptions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_subscriptions" ADD CONSTRAINT "iso_fk_53b83b17e2ddf830eb8b" FOREIGN KEY("resource_id","organization_id","team_id","isolation_state") REFERENCES public."comms_resources"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("resource_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboards'::regclass AND c.confrelid='public.projects'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['project_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboards',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboards',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboards" ADD CONSTRAINT "iso_fk_dc82368e8a37d2e288d4" FOREIGN KEY("project_id","organization_id","team_id","isolation_state") REFERENCES public."projects"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_1de9c332a7ddd08e1904" ON public."dashboard_data_sources"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_datasets'::regclass AND c.confrelid='public.dashboard_data_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_datasets',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_datasets',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_datasets" ADD CONSTRAINT "iso_fk_97fb6a9c40312a2aa158" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."dashboard_data_sources"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_source_materials'::regclass AND c.confrelid='public.dashboard_data_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_source_materials',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_source_materials',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_source_materials" ADD CONSTRAINT "iso_fk_efc4177bad1664cc1cf2" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."dashboard_data_sources"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_ed6548a805017c078fec" ON public."dashboards"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_widgets'::regclass AND c.confrelid='public.dashboards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['dashboard_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_widgets',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_widgets',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_widgets" ADD CONSTRAINT "iso_fk_6a04afb864d7ee22981a" FOREIGN KEY("dashboard_id","organization_id","team_id","isolation_state") REFERENCES public."dashboards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_widgets'::regclass AND c.confrelid='public.dashboard_data_sources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_widgets',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_widgets',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_widgets" ADD CONSTRAINT "iso_fk_6961f9d4f9f70ff70976" FOREIGN KEY("source_id","organization_id","team_id","isolation_state") REFERENCES public."dashboard_data_sources"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_27b3af51ce10375cf662" ON public."dashboard_datasets"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_widget_snapshots'::regclass AND c.confrelid='public.dashboard_datasets'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['dataset_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_widget_snapshots',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_widget_snapshots',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_widget_snapshots" ADD CONSTRAINT "iso_fk_7f3d5a830f8dae8a5ea9" FOREIGN KEY("dataset_id","organization_id","team_id","isolation_state") REFERENCES public."dashboard_datasets"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_versions'::regclass AND c.confrelid='public.dashboards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['dashboard_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_versions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_versions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_versions" ADD CONSTRAINT "iso_fk_0c5a2a7e31edaf70c396" FOREIGN KEY("dashboard_id","organization_id","team_id","isolation_state") REFERENCES public."dashboards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.dashboard_deltas'::regclass AND c.confrelid='public.dashboards'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['dashboard_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_deltas',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'dashboard_deltas',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."dashboard_deltas" ADD CONSTRAINT "iso_fk_1ff0c2f420d4b777d813" FOREIGN KEY("dashboard_id","organization_id","team_id","isolation_state") REFERENCES public."dashboards"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_mailboxes'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_mailboxes',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_mailboxes',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_mailboxes" ADD CONSTRAINT "iso_fk_6ccb9e6f3b8b8babae8f" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_mailboxes'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_mailboxes',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_mailboxes',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_mailboxes" ADD CONSTRAINT "iso_fk_8a8e98887e2e56491ce2" FOREIGN KEY("channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_4d6d5dc2984a214bfb49" ON public."agent_mailboxes"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.email_conversations'::regclass AND c.confrelid='public.agent_mailboxes'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['mailbox_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_conversations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'email_conversations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."email_conversations" ADD CONSTRAINT "iso_fk_867ed908624bffaac4c3" FOREIGN KEY("mailbox_id","organization_id","team_id","isolation_state") REFERENCES public."agent_mailboxes"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.email_conversations'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_conversations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'email_conversations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."email_conversations" ADD CONSTRAINT "iso_fk_8a46efb37c83bdac5b24" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.email_messages'::regclass AND c.confrelid='public.agent_mailboxes'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['mailbox_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'email_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."email_messages" ADD CONSTRAINT "iso_fk_6c0eb2168a1cc32859a6" FOREIGN KEY("mailbox_id","organization_id","team_id","isolation_state") REFERENCES public."agent_mailboxes"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_2eba0942d6c693385834" ON public."email_conversations"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.email_messages'::regclass AND c.confrelid='public.email_conversations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['conversation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'email_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."email_messages" ADD CONSTRAINT "iso_fk_1e7b75b318aa9aa18526" FOREIGN KEY("conversation_id","organization_id","team_id","isolation_state") REFERENCES public."email_conversations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.model_subscriptions'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','model_subscriptions',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."model_subscriptions" ADD CONSTRAINT "iso_subject_68f4319c6db0cb8b7db6" FOREIGN KEY("user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.model_subscription_credentials'::regclass AND c.confrelid='public.model_subscriptions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['subscription_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','model_subscription_credentials',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'model_subscription_credentials',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."model_subscription_credentials" ADD CONSTRAINT "iso_fk_c6bb29cc628b946229d9" FOREIGN KEY("subscription_id","organization_id","team_id","isolation_state") REFERENCES public."model_subscriptions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.scoped_settings'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','scoped_settings',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."scoped_settings" ADD CONSTRAINT "iso_subject_c27ba088292872f09bb9" FOREIGN KEY("user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.cloud_browser_connections'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_connections',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."cloud_browser_connections" ADD CONSTRAINT "iso_subject_bf0be9fb9387d394d5ee" FOREIGN KEY("user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
CREATE UNIQUE INDEX "iso_ref_0aa7f6fb342c1e5b1211" ON public."cloud_browser_connections"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.cloud_browser_sessions'::regclass AND c.confrelid='public.cloud_browser_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'cloud_browser_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."cloud_browser_sessions" ADD CONSTRAINT "iso_fk_2937e90e697ccbb471c8" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."cloud_browser_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.cloud_browser_sessions'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'cloud_browser_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."cloud_browser_sessions" ADD CONSTRAINT "iso_fk_428cf89ed7d10afa54bb" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.cloud_browser_sessions'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'cloud_browser_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."cloud_browser_sessions" ADD CONSTRAINT "iso_fk_3275c60e47c40f857fa9" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.cloud_browser_sessions'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'cloud_browser_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."cloud_browser_sessions" ADD CONSTRAINT "iso_fk_a5e1cccaa37e190c67df" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_0bf6b82ccb13d0f41f4b" ON public."agent_browsers"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.cloud_browser_sessions'::regclass AND c.confrelid='public.agent_browsers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_browser_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_sessions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'cloud_browser_sessions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."cloud_browser_sessions" ADD CONSTRAINT "iso_fk_e598c50d6f89f8a6fb10" FOREIGN KEY("agent_browser_id","organization_id","team_id","isolation_state") REFERENCES public."agent_browsers"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_browser_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_personal_access_grants'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_personal_access_grants',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."browser_personal_access_grants" ADD CONSTRAINT "iso_subject_82b2e286f3cb408e6ef9" FOREIGN KEY("user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_personal_access_grants'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_personal_access_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_personal_access_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_personal_access_grants" ADD CONSTRAINT "iso_fk_4a6899131961c077a5e0" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_cbd3a7559a27b3582dcc" ON public."runs"("id","agent_id","thread_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_personal_access_grants'::regclass AND c.confrelid='public.runs'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['run_id','agent_id','thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id','agent_id','thread_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_personal_access_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_personal_access_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_personal_access_grants" ADD CONSTRAINT "iso_fk_4a61ea136f603aea3cb7" FOREIGN KEY("run_id","agent_id","thread_id","organization_id","team_id","isolation_state") REFERENCES public."runs"("id","agent_id","thread_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_personal_access_grants'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_personal_access_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_personal_access_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_personal_access_grants" ADD CONSTRAINT "iso_fk_7df334cbe276ab56da1d" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_745ee9abd7ce9712d620" ON public."cloud_browser_sessions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_personal_access_grants'::regclass AND c.confrelid='public.cloud_browser_sessions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['session_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_personal_access_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_personal_access_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_personal_access_grants" ADD CONSTRAINT "iso_fk_78ffcf4937c45e958e32" FOREIGN KEY("session_id","organization_id","team_id","isolation_state") REFERENCES public."cloud_browser_sessions"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("session_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_cookie_imports'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','actor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_cookie_imports',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."browser_cookie_imports" ADD CONSTRAINT "iso_subject_a8d3843fd85317b13874" FOREIGN KEY("actor_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_cookie_imports'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_cookie_imports',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_cookie_imports',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_cookie_imports" ADD CONSTRAINT "iso_fk_537d2f2f759bdee60c7a" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_cookie_imports'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_cookie_imports',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_cookie_imports',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_cookie_imports" ADD CONSTRAINT "iso_fk_e37d6c4b172e2bbc1f8d" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_25a02c6d247c1a07215f" ON public."executors"("organization_id","id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.browser_cookie_imports'::regclass AND c.confrelid='public.executors'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','executor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','browser_cookie_imports',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'browser_cookie_imports',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."browser_cookie_imports" ADD CONSTRAINT "iso_fk_e56e6d17108d1d50b405" FOREIGN KEY("organization_id","executor_id","team_id","isolation_state") REFERENCES public."executors"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_browsers'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_browsers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_browsers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_browsers" ADD CONSTRAINT "iso_fk_1f837c10ef6caac5a2e0" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_4bf58f9e426767ed57bd" ON public."cloud_browser_connections"("organization_id","id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_browsers'::regclass AND c.confrelid='public.cloud_browser_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_browsers',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_browsers',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_browsers" ADD CONSTRAINT "iso_fk_184c8e98ca20f70dca0e" FOREIGN KEY("organization_id","connection_id","team_id","isolation_state") REFERENCES public."cloud_browser_connections"("organization_id","id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_browsers'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','principal_user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_browsers',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."agent_browsers" ADD CONSTRAINT "iso_subject_9d57c7088167cf219b3f" FOREIGN KEY("principal_user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_browser_tabs'::regclass AND c.confrelid='public.agent_browsers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_browser_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_browser_tabs',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_browser_tabs',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_browser_tabs" ADD CONSTRAINT "iso_fk_f2a8f10b7b999a3ecf55" FOREIGN KEY("agent_browser_id","organization_id","team_id","isolation_state") REFERENCES public."agent_browsers"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_browser_logins'::regclass AND c.confrelid='public.agent_browsers'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_browser_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_browser_logins',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_browser_logins',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_browser_logins" ADD CONSTRAINT "iso_fk_855d5374d531c973de11" FOREIGN KEY("agent_browser_id","organization_id","team_id","isolation_state") REFERENCES public."agent_browsers"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_browser_logins'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_browser_logins',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."agent_browser_logins" ADD CONSTRAINT "iso_subject_1fbd3766cb394d225ee9" FOREIGN KEY("user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.mailbox_connections'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','owner_user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_connections',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."mailbox_connections" ADD CONSTRAINT "iso_subject_054a72b4e7ef0b838e2a" FOREIGN KEY("owner_user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
CREATE UNIQUE INDEX "iso_ref_a26cd67ff2f261fc2804" ON public."mailbox_connections"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.mailbox_send_actions'::regclass AND c.confrelid='public.mailbox_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_send_actions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'mailbox_send_actions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."mailbox_send_actions" ADD CONSTRAINT "iso_fk_06e2904caf7bc8dc2854" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."mailbox_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.mailbox_connection_credentials'::regclass AND c.confrelid='public.mailbox_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_connection_credentials',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'mailbox_connection_credentials',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."mailbox_connection_credentials" ADD CONSTRAINT "iso_fk_a3a25d62f0b8087f26c3" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."mailbox_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.mailbox_connection_agent_access'::regclass AND c.confrelid='public.mailbox_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_connection_agent_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'mailbox_connection_agent_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."mailbox_connection_agent_access" ADD CONSTRAINT "iso_fk_fa30362f6f2a26500cbe" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."mailbox_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.mailbox_connection_agent_access'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_connection_agent_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'mailbox_connection_agent_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."mailbox_connection_agent_access" ADD CONSTRAINT "iso_fk_4a67ede15a3e6eb5c284" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_74c6dc0adfd26891b524" ON public."voice_sessions"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.voice_tool_calls'::regclass AND c.confrelid='public.voice_sessions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['voice_session_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','voice_tool_calls',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'voice_tool_calls',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."voice_tool_calls" ADD CONSTRAINT "iso_fk_20bf53a1240bc022f0cd" FOREIGN KEY("voice_session_id","organization_id","team_id","isolation_state") REFERENCES public."voice_sessions"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_36a952cb213ffdc9252f" ON public."local_inference_resources"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.inference_resource_admissions'::regclass AND c.confrelid='public.local_inference_resources'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['resource_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','inference_resource_admissions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'inference_resource_admissions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."inference_resource_admissions" ADD CONSTRAINT "iso_fk_5433505fe33902046a82" FOREIGN KEY("resource_id","organization_id","team_id","isolation_state") REFERENCES public."local_inference_resources"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_set_items'::regclass AND c.confrelid='public.task_sets'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['task_set_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_set_items',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_set_items',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_set_items" ADD CONSTRAINT "iso_fk_9d25ea9cdc3b46867020" FOREIGN KEY("task_set_id","organization_id","team_id","isolation_state") REFERENCES public."task_sets"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_071648d58b5b9d52f669" ON public."task_set_items"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_set_attempts'::regclass AND c.confrelid='public.task_set_items'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['item_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_set_attempts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_set_attempts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_set_attempts" ADD CONSTRAINT "iso_fk_5a07f70c3be814cff063" FOREIGN KEY("item_id","organization_id","team_id","isolation_state") REFERENCES public."task_set_items"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_set_item_revisions'::regclass AND c.confrelid='public.task_set_items'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['item_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_set_item_revisions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_set_item_revisions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_set_item_revisions" ADD CONSTRAINT "iso_fk_7eb0d90362a725fe32cf" FOREIGN KEY("item_id","organization_id","team_id","isolation_state") REFERENCES public."task_set_items"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_ff17f9f3c6e6d8164e06" ON public."task_set_attempts"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_set_steps'::regclass AND c.confrelid='public.task_set_attempts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['attempt_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_set_steps',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_set_steps',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_set_steps" ADD CONSTRAINT "iso_fk_f28a84de366d928d0595" FOREIGN KEY("attempt_id","organization_id","team_id","isolation_state") REFERENCES public."task_set_attempts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_conversation_suggestions'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_conversation_suggestions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_conversation_suggestions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_conversation_suggestions" ADD CONSTRAINT "iso_fk_9ad03fa721b18ad762ab" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_endpoints'::regclass AND c.confrelid='public.mailbox_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['mailbox_connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoints',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_endpoints',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_endpoints" ADD CONSTRAINT "iso_fk_154696253111087fcd67" FOREIGN KEY("mailbox_connection_id","organization_id","team_id","isolation_state") REFERENCES public."mailbox_connections"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_98bcf06908523c310f26" ON public."comms_meta_page_connections"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_endpoints'::regclass AND c.confrelid='public.comms_meta_page_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['meta_page_connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoints',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_endpoints',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_endpoints" ADD CONSTRAINT "iso_fk_ec3cf3cb6b92aed5ed6c" FOREIGN KEY("meta_page_connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_meta_page_connections"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_endpoints'::regclass AND c.confrelid='public.channels'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['room_channel_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoints',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_endpoints',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_endpoints" ADD CONSTRAINT "iso_fk_459b1657725c2b30d200" FOREIGN KEY("room_channel_id","organization_id","team_id","isolation_state") REFERENCES public."channels"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("room_channel_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_endpoint_grants'::regclass AND c.confrelid='public.comms_endpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['endpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoint_grants',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_endpoint_grants',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_endpoint_grants" ADD CONSTRAINT "iso_fk_b31ad305b77c33a272cf" FOREIGN KEY("endpoint_id","organization_id","team_id","isolation_state") REFERENCES public."comms_endpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_streams'::regclass AND c.confrelid='public.comms_endpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['endpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_streams',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_streams',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_streams" ADD CONSTRAINT "iso_fk_0679560dbddb905aec5a" FOREIGN KEY("endpoint_id","organization_id","team_id","isolation_state") REFERENCES public."comms_endpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_e0830cd3e24ccca7786d" ON public."comms_contact_identities"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_streams'::regclass AND c.confrelid='public.comms_contact_identities'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['identity_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_streams',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_streams',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_streams" ADD CONSTRAINT "iso_fk_87fa406c5e75da343368" FOREIGN KEY("identity_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contact_identities"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_conversations'::regclass AND c.confrelid='public.threads'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['agent_thread_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_conversations',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_conversations',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_conversations" ADD CONSTRAINT "iso_fk_543dbd58ae063984e305" FOREIGN KEY("agent_thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"("id","organization_id","team_id","isolation_state") ON DELETE SET NULL ("agent_thread_id") ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_conversation_streams'::regclass AND c.confrelid='public.comms_conversations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['conversation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_conversation_streams',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_conversation_streams',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_conversation_streams" ADD CONSTRAINT "iso_fk_acdec9b21210093d831b" FOREIGN KEY("conversation_id","organization_id","team_id","isolation_state") REFERENCES public."comms_conversations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_bc1aa6ab1b397d37865a" ON public."comms_streams"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_conversation_streams'::regclass AND c.confrelid='public.comms_streams'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['stream_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_conversation_streams',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_conversation_streams',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_conversation_streams" ADD CONSTRAINT "iso_fk_8caa9abbf0bd7e008b66" FOREIGN KEY("stream_id","organization_id","team_id","isolation_state") REFERENCES public."comms_streams"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_messages'::regclass AND c.confrelid='public.comms_conversations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['conversation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_messages" ADD CONSTRAINT "iso_fk_245c93bc989d81cc07c8" FOREIGN KEY("conversation_id","organization_id","team_id","isolation_state") REFERENCES public."comms_conversations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_messages'::regclass AND c.confrelid='public.comms_streams'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['stream_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_messages',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_messages',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_messages" ADD CONSTRAINT "iso_fk_b5c0068688f61f980e7f" FOREIGN KEY("stream_id","organization_id","team_id","isolation_state") REFERENCES public."comms_streams"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_activities'::regclass AND c.confrelid='public.comms_endpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['endpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_activities',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_activities',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_activities" ADD CONSTRAINT "iso_fk_94b10c6d118cd879158c" FOREIGN KEY("endpoint_id","organization_id","team_id","isolation_state") REFERENCES public."comms_endpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_activities'::regclass AND c.confrelid='public.comms_conversations'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['conversation_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_activities',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_activities',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_activities" ADD CONSTRAINT "iso_fk_b7d0ff97776eee7edd2d" FOREIGN KEY("conversation_id","organization_id","team_id","isolation_state") REFERENCES public."comms_conversations"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_8223a08b1c5fb39b79c3" ON public."comms_contacts"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_activities'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['contact_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_activities',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_activities',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_activities" ADD CONSTRAINT "iso_fk_d0871f05a587a5505bf6" FOREIGN KEY("contact_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_meta_page_credentials'::regclass AND c.confrelid='public.comms_meta_page_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_meta_page_credentials',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_meta_page_credentials',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_meta_page_credentials" ADD CONSTRAINT "iso_fk_6ff2de9e993f1949c590" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_meta_page_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_meta_comments'::regclass AND c.confrelid='public.comms_endpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['endpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_meta_comments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_meta_comments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_meta_comments" ADD CONSTRAINT "iso_fk_aa7245e1f3c90b4dcc71" FOREIGN KEY("endpoint_id","organization_id","team_id","isolation_state") REFERENCES public."comms_endpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_meta_comments'::regclass AND c.confrelid='public.comms_meta_page_connections'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['connection_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_meta_comments',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_meta_comments',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_meta_comments" ADD CONSTRAINT "iso_fk_9e5ad411c43e856d2b1d" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."comms_meta_page_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_endpoint_agent_access'::regclass AND c.confrelid='public.comms_endpoints'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['endpoint_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoint_agent_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_endpoint_agent_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_endpoint_agent_access" ADD CONSTRAINT "iso_fk_11f1cb15d12e0fb8f05e" FOREIGN KEY("endpoint_id","organization_id","team_id","isolation_state") REFERENCES public."comms_endpoints"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_endpoint_agent_access'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoint_agent_access',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_endpoint_agent_access',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_endpoint_agent_access" ADD CONSTRAINT "iso_fk_35c0f40ba87c632af725" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contacts'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['merged_into_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contacts',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contacts',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contacts" ADD CONSTRAINT "iso_fk_8cf18df6b390f369bd59" FOREIGN KEY("merged_into_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_identities'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['contact_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_identities',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_identities',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_identities" ADD CONSTRAINT "iso_fk_46b2daa363d93cea9db8" FOREIGN KEY("contact_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_name_embeddings'::regclass AND c.confrelid='public.comms_contact_identities'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['identity_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_name_embeddings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_name_embeddings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_name_embeddings" ADD CONSTRAINT "iso_fk_305de9d25084f1fb9a71" FOREIGN KEY("identity_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contact_identities"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_record_links'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['contact_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_record_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_record_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_record_links" ADD CONSTRAINT "iso_fk_e82637d7edfcc673bedd" FOREIGN KEY("contact_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_9610cb3ec670ca8985d0" ON public."comms_crm_authorities"("id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_record_links'::regclass AND c.confrelid='public.comms_crm_authorities'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['authority_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_record_links',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_record_links',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_record_links" ADD CONSTRAINT "iso_fk_19628c9acd9f9a2e276d" FOREIGN KEY("authority_id","organization_id","team_id","isolation_state") REFERENCES public."comms_crm_authorities"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_suggestions'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['contact_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_suggestions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_suggestions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_suggestions" ADD CONSTRAINT "iso_fk_f627b953365ce4505159" FOREIGN KEY("contact_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_suggestions'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['other_contact_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_suggestions',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_suggestions',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_suggestions" ADD CONSTRAINT "iso_fk_93994d84e6c254ba4db5" FOREIGN KEY("other_contact_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_merges'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['survivor_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_merges',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_merges',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_merges" ADD CONSTRAINT "iso_fk_d412a443aa877be07f5b" FOREIGN KEY("survivor_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.comms_contact_merges'::regclass AND c.confrelid='public.comms_contacts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['merged_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_merges',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'comms_contact_merges',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."comms_contact_merges" ADD CONSTRAINT "iso_fk_b094d63f1aae249c759a" FOREIGN KEY("merged_id","organization_id","team_id","isolation_state") REFERENCES public."comms_contacts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_462f18fa2385a7d9c3bd" ON public."channel_members"("channel_id","user_id","organization_id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_bindings'::regclass AND c.confrelid='public.channel_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['channel_id','principal_user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['channel_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_bindings" ADD CONSTRAINT "iso_fk_8430f0dcc3584c85cf52" FOREIGN KEY("channel_id","principal_user_id","organization_id","team_id","isolation_state") REFERENCES public."channel_members"("channel_id","user_id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.local_inference_hosts'::regclass AND c.confrelid='public.organization_members'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','custodian_user_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','user_id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','local_inference_hosts',item.conname);
 END LOOP; END $edge$;
ALTER TABLE public."local_inference_hosts" ADD CONSTRAINT "iso_subject_5361b0085ee4345b8574" FOREIGN KEY("custodian_user_id") REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_local_inference_bindings'::regclass AND c.confrelid='public.agents'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','agent_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_local_inference_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_local_inference_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_local_inference_bindings" ADD CONSTRAINT "iso_fk_7be7b397bc732d3550ad" FOREIGN KEY("organization_id","agent_id","team_id","isolation_state") REFERENCES public."agents"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso_ref_c7209f493ca119678097" ON public."local_inference_hosts"("organization_id","id","team_id","isolation_state");
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.agent_local_inference_bindings'::regclass AND c.confrelid='public.local_inference_hosts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['organization_id','host_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['organization_id','id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_local_inference_bindings',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'agent_local_inference_bindings',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."agent_local_inference_bindings" ADD CONSTRAINT "iso_fk_79dbdaff59911cc42be4" FOREIGN KEY("organization_id","host_id","team_id","isolation_state") REFERENCES public."local_inference_hosts"("organization_id","id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.local_inference_host_sequences'::regclass AND c.confrelid='public.local_inference_hosts'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['host_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','local_inference_host_sequences',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'local_inference_host_sequences',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."local_inference_host_sequences" ADD CONSTRAINT "iso_fk_6625adfdbef3c09407af" FOREIGN KEY("host_id","organization_id","team_id","isolation_state") REFERENCES public."local_inference_hosts"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.task_sets'::regclass AND c.confrelid='public.knowledge_page_versions'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY['source_version_id']::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY['id']::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','task_sets',item.conname);
  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    'task_sets',item.conname,definition);
 END LOOP; END $edge$;
ALTER TABLE public."task_sets" ADD CONSTRAINT "iso_fk_12866c6b439a07e904f4" FOREIGN KEY("source_version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE RESTRICT ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
SELECT security.record_table_contracts('public',ARRAY['agent_access_credentials','agent_app_connection_requests','agent_bindings','agent_browser_logins','agent_browser_tabs','agent_browsers','agent_cards','agent_conversation_suggestions','agent_core_document_migrations','agent_core_documents','agent_delegations','agent_handoff_requests','agent_local_inference_bindings','agent_mailbox_messages','agent_mailboxes','agent_reminders','agent_specialist_graph_revisions','agent_specialists','agent_ticket_work','agent_todo_steps','agent_todo_templates','agent_todos','agent_trigger_deliveries','agent_trigger_subject_threads','agent_triggers','agents','announcement_deliveries','approval_requests','attachments','automatic_membership_rules','board_columns','board_share_publications','board_shared_fields','board_shared_iterations','board_shared_resources','board_source_connection_credentials','board_source_connections','board_source_identity_links','board_sources','board_watch_notifications','board_watchers','boards','browser_cookie_imports','browser_personal_access_grants','budget_alerts','budget_reservations','call_invites','call_participants','calls','channel_members','channels','cloud_browser_connections','cloud_browser_sessions','comms_activities','comms_connection_credentials','comms_connections','comms_contact_identities','comms_contact_merges','comms_contact_name_embeddings','comms_contact_record_links','comms_contact_suggestions','comms_contacts','comms_conversation_streams','comms_conversations','comms_crm_authorities','comms_endpoint_agent_access','comms_endpoint_grants','comms_endpoints','comms_events','comms_messages','comms_meta_comments','comms_meta_page_connections','comms_meta_page_credentials','comms_resources','comms_streams','comms_subscriptions','comms_sync_jobs','dashboard_data_sources','dashboard_datasets','dashboard_deltas','dashboard_source_materials','dashboard_versions','dashboard_widget_snapshots','dashboard_widgets','dashboards','disclosure_grants','email_conversations','email_messages','execution_environment_instances','execution_environment_templates','execution_leases','execution_usage_ledger','executor_agent_operation_grants','executor_availability_candidates','executor_bindings','executor_capability_revisions','executor_coding_session_close_requests','executor_commands','executor_continuations','executor_conversation_leases','executor_daemon_challenges','executor_enrollments','executor_host_session_shares','executor_host_sessions','executor_pairing_codes','executor_private_assignments','executor_project_access','executor_sessions','executor_standing_policies','executor_standing_policy_daily_spend','executor_standing_policy_executors','executor_team_access','executors','feedback','gmail_draft_actions','inference_resource_admissions','iterations','knowledge_document_evidence','knowledge_page_annotation_reactions','knowledge_page_annotations','knowledge_page_chunks','knowledge_page_links','knowledge_page_shares','knowledge_page_version_basis_scopes','knowledge_page_version_disclosure_sources','knowledge_page_versions','knowledge_pages','knowledge_space_members','knowledge_spaces','local_inference_host_sequences','local_inference_hosts','local_inference_resources','mailbox_connection_agent_access','mailbox_connection_credentials','mailbox_connections','mailbox_send_actions','mcp_server_credential_overrides','mcp_server_instances','message_basis_scopes','message_conversation_read_states','message_disclosure_sources','message_embeddings','message_reactions','message_thread_follows','messages','model_subscription_credentials','model_subscriptions','outcome_job_access_blocks','outcome_job_artifacts','outcome_job_configured_agents','outcome_job_setup_revisions','outcome_job_specialists','outcome_jobs','page_labels','personal_agent_core_overlays','plan_steps','plans','product_integration_runs','product_team_enablements','project_members','projects','queue_jobs','resource_locks','run_basis_scopes','run_checkpoint_disclosure_sources','run_checkpoints','run_core_document_snapshots','run_document_chunks','run_document_sessions','run_thinking_chunks','run_thread_pending_messages','run_tool_effects','runs','scope_disclosure_grants','scoped_settings','secret_grants','secrets','send_authorization_grants','spreadsheet_heads','spreadsheet_op_batches','task_board_placements','task_checklist_steps','task_checklists','task_comments','task_embeddings','task_events','task_external_assets','task_external_links','task_field_definitions','task_label_links','task_labels','task_set_attempts','task_set_item_revisions','task_set_items','task_set_steps','task_sets','task_types','tasks','thought_audit_logs','thought_disclosure_sources','thought_links','thought_reasonings','thought_recalls','thoughts','thread_read_states','thread_stream_events','threads','tool_bundles','tool_calls','tool_grants','tool_registry_entries','user_alerts','user_push_surface_presence','user_status_rules','user_status_schedules','user_statuses','voice_sessions','voice_tool_calls','workflow_installations','workflow_runs','workflow_state_entries','workflow_step_runs','workflow_templates']);
