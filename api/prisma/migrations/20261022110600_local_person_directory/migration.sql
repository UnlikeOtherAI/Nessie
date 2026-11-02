-- Local identity changes notify only local, unbound selected-team directories.
CREATE FUNCTION nessie_local_person_hint(person_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE audience record;
BEGIN
  FOR audience IN SELECT DISTINCT p.organization_id,t.id AS team_id
    FROM team_members m JOIN teams t ON t.id=m.team_id JOIN projects p ON p.id=t.project_id
    JOIN organizations o ON o.id=p.organization_id
    WHERE m.user_id=person_id AND o.external_org_id IS NULL AND NOT t.system_managed LOOP
    PERFORM nessie_notify_directory(audience.organization_id,audience.team_id,
      jsonb_build_object('kind','person','id',person_id,'source','local'));
  END LOOP;
END $$;
CREATE FUNCTION nessie_local_person_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE resource jsonb; person_id uuid; audience record;
BEGIN
  resource := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  IF TG_TABLE_NAME='users' THEN
    IF resource->>'uoa_sub' IS NOT NULL THEN RETURN OLD; END IF;
    PERFORM nessie_local_person_hint((resource->>'id')::uuid);
  ELSE
    person_id := (resource->>'user_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id=person_id AND uoa_sub IS NULL) THEN RETURN NULL; END IF;
    PERFORM nessie_local_person_hint(person_id);
    IF TG_TABLE_NAME='team_members' THEN
      SELECT p.organization_id,t.id team_id INTO audience FROM teams t JOIN projects p ON p.id=t.project_id
        JOIN organizations o ON o.id=p.organization_id WHERE t.id=(resource->>'team_id')::uuid
        AND o.external_org_id IS NULL AND NOT t.system_managed;
      IF FOUND THEN PERFORM nessie_notify_directory(audience.organization_id,audience.team_id,
        jsonb_build_object('kind','person','id',person_id,'source','local')); END IF;
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER local_user_directory_update AFTER UPDATE ON users FOR EACH ROW
WHEN ((OLD.display_name,OLD.email,OLD.avatar_url,OLD.avatar_attachment_id)
  IS DISTINCT FROM (NEW.display_name,NEW.email,NEW.avatar_url,NEW.avatar_attachment_id))
EXECUTE FUNCTION nessie_local_person_changed();
CREATE TRIGGER local_user_directory_delete BEFORE DELETE ON users FOR EACH ROW
EXECUTE FUNCTION nessie_local_person_changed();
CREATE TRIGGER local_team_person_directory AFTER INSERT OR DELETE ON team_members FOR EACH ROW
EXECUTE FUNCTION nessie_local_person_changed();
CREATE TRIGGER local_org_person_directory AFTER UPDATE OR DELETE ON organization_members FOR EACH ROW
EXECUTE FUNCTION nessie_local_person_changed();
