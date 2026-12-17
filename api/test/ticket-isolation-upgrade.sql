-- Run with psql on an empty database after main's migrations. Run again with
-- -v verify=1 after deploying the isolation migrations on that same database.
\set ON_ERROR_STOP on
SET statement_timeout = '5s';
\if :{?verify}
DO $$
DECLARE fixture record;
BEGIN
  IF (SELECT count(*) FROM tasks t JOIN task_external_links l ON l.task_id=t.id
      WHERE t.imported_source_id=l.source_id AND t.imported_repository_id IS NULL
        AND l.external_key LIKE 'isolation-upgrade-%') <> 3 THEN
    RAISE EXCEPTION 'Missing or incorrectly trusted source provenance';
  END IF;
  FOR fixture IN SELECT task_id, external_key FROM task_external_links
    WHERE external_key LIKE 'isolation-upgrade-%'
  LOOP
    BEGIN
      UPDATE tasks SET updated_at=now() WHERE id=fixture.task_id;
      IF fixture.external_key <> 'isolation-upgrade-active' THEN
        RAISE EXCEPTION 'Archive allowed an application write';
      END IF;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM IS DISTINCT FROM (CASE fixture.external_key
        WHEN 'isolation-upgrade-board' THEN 'BOARD_ARCHIVED'
        WHEN 'isolation-upgrade-project' THEN 'PROJECT_ARCHIVED' END) THEN RAISE; END IF;
    END;
  END LOOP;
END $$;
\else
DO $$
DECLARE org uuid := gen_random_uuid(); person uuid := gen_random_uuid(); conn uuid := gen_random_uuid();
  p uuid; b uuid; t uuid; src uuid; kind text;
BEGIN
  INSERT INTO organizations(id,updated_at) VALUES(org,now());
  INSERT INTO users(id,updated_at) VALUES(person,now());
  INSERT INTO board_source_connections(id,organization_id,owner_user_id,provider,external_account_id,updated_at)
    VALUES(conn,org,person,'github','fixture',now());
  FOREACH kind IN ARRAY ARRAY['active','board','project'] LOOP
    p := gen_random_uuid(); b := gen_random_uuid(); t := gen_random_uuid(); src := gen_random_uuid();
    INSERT INTO projects(id,organization_id,name,updated_at) VALUES(p,org,kind,now());
    INSERT INTO boards(id,project_id,organization_id,name,position,updated_at) VALUES(b,p,org,kind,1,now());
    INSERT INTO board_sources(id,organization_id,project_id,connection_id,provider,name,container,
      container_key,created_by_user_id,updated_at) VALUES(src,org,p,conn,'github',kind,'{}',kind,person,now());
    INSERT INTO tasks(id,organization_id,project_id,board_id,updated_at) VALUES(t,org,p,b,now());
    INSERT INTO task_external_links(id,organization_id,task_id,source_id,external_id,external_key,external_url,updated_at)
      VALUES(gen_random_uuid(),org,t,src,kind,'isolation-upgrade-'||kind,'https://example.org/'||kind,now());
    IF kind='board' THEN UPDATE boards SET archived_at=now() WHERE id=b; END IF;
    IF kind='project' THEN UPDATE projects SET archived_at=now() WHERE id=p; END IF;
  END LOOP;
END $$;
\endif
