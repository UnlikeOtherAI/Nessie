-- UNAPPLIED / UNACCEPTED candidate. Parent applies the complete file transactionally on its
-- exclusive Maxis database before installing verified bytes in a new canonical migration.
-- No grants, identity rows, financial effects or existing failed-history changes.

CREATE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN resource IN ('finance_issuer','finance_invoice','finance_credit',
    'finance_settlement','finance_forecast')
    THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;

-- Shared locks let independent native ledgers proceed together. Every policy mutation takes
-- the exclusive equivalent, even for a newly inserted deny with no previously lockable row.
CREATE FUNCTION finance_native_lock_policy(org_id UUID, resource TEXT, verb TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE lock_key BIGINT;
BEGIN
  lock_key := finance_native_policy_lock_key(org_id, resource, verb);
  IF lock_key IS NULL THEN RAISE EXCEPTION 'unsupported native policy fence'; END IF;
  PERFORM pg_advisory_xact_lock_shared(lock_key);
END $$;

CREATE FUNCTION finance_native_policy_rule_fence()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE keys BIGINT[] := ARRAY[]::BIGINT[]; lock_key BIGINT;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    keys := array_append(keys, finance_native_policy_lock_key(
      OLD.organization_id, OLD.resource_type::text, OLD.action::text));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    keys := array_append(keys, finance_native_policy_lock_key(
      NEW.organization_id, NEW.resource_type::text, NEW.action::text));
  END IF;
  -- A move fences both the removed and the newly applicable decision scope.
  FOR lock_key IN SELECT DISTINCT k FROM unnest(keys) AS k WHERE k IS NOT NULL ORDER BY k LOOP
    PERFORM pg_advisory_xact_lock(lock_key);
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_policy_rule_fence
BEFORE INSERT OR UPDATE OR DELETE ON policy_rules
FOR EACH ROW EXECUTE FUNCTION finance_native_policy_rule_fence();

CREATE FUNCTION finance_native_policy_binding_fence()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE old_rule UUID; new_rule UUID; parent RECORD;
  keys BIGINT[] := ARRAY[]::BIGINT[]; lock_key BIGINT;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_rule := OLD.policy_rule_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_rule := NEW.policy_rule_id; END IF;
  -- Lock the parents before deriving keys: a concurrent rule move cannot leave a binding
  -- mutation holding only its former key. A cascading deletion has already fenced its rule.
  FOR parent IN SELECT organization_id, resource_type, action FROM policy_rules
    WHERE id IN (old_rule, new_rule) ORDER BY id FOR SHARE LOOP
    keys := array_append(keys, finance_native_policy_lock_key(
      parent.organization_id, parent.resource_type::text, parent.action::text));
  END LOOP;
  FOR lock_key IN SELECT DISTINCT k FROM unnest(keys) AS k WHERE k IS NOT NULL ORDER BY k LOOP
    PERFORM pg_advisory_xact_lock(lock_key);
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_policy_binding_fence
BEFORE INSERT OR UPDATE OR DELETE ON policy_bindings
FOR EACH ROW EXECUTE FUNCTION finance_native_policy_binding_fence();
