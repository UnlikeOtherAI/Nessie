-- Keep explicit source-link overrides local even when a later feed briefly matches them.
CREATE OR REPLACE FUNCTION "protect_owned_mcp_catalog_projection"() RETURNS TRIGGER AS $$
DECLARE field_name TEXT;
BEGIN
  IF OLD.owned_catalog_id IS NOT NULL THEN
    IF NEW.owned_catalog_id IS DISTINCT FROM OLD.owned_catalog_id THEN
      RAISE EXCEPTION 'Owned catalog identity cannot be detached or replaced';
    END IF;
    IF NEW.owned_catalog_sequence IS NULL OR NEW.owned_catalog_sequence < OLD.owned_catalog_sequence THEN
      RAISE EXCEPTION 'Owned catalog publication cannot move backwards';
    END IF;
    IF NEW.owned_catalog_sequence IS NOT DISTINCT FROM OLD.owned_catalog_sequence THEN
      IF NEW.upstream IS DISTINCT FROM OLD.upstream THEN
        RAISE EXCEPTION 'Owned catalog provenance requires a new publication';
      END IF;
      FOREACH field_name IN ARRAY ARRAY[
        'label', 'description', 'display_name', 'short_description', 'long_description',
        'vendor', 'source_url', 'website_url', 'documentation_url', 'repository_url', 'icon_url',
        'primary_category', 'categories', 'tags', 'aliases', 'protocol', 'auth_method',
        'auth_config', 'default_transport_config'
      ] LOOP
        IF to_jsonb(NEW)->field_name IS DISTINCT FROM to_jsonb(OLD)->field_name THEN
          NEW.catalog_field_ownership := NEW.catalog_field_ownership
            || jsonb_build_object(field_name, 'local');
        END IF;
      END LOOP;
      IF NEW.protocol IS DISTINCT FROM OLD.protocol
        OR NEW.auth_method IS DISTINCT FROM OLD.auth_method
        OR NEW.auth_config IS DISTINCT FROM OLD.auth_config
        OR NEW.default_transport_config IS DISTINCT FROM OLD.default_transport_config
      THEN
        NEW.nessie_approved := FALSE;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
