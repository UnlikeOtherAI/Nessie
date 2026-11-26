-- Cash-book writes use the native authority lock. Include their policy rules in
-- both the shared read lock and the existing exclusive writer triggers.
CREATE OR REPLACE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN resource IN ('finance_draft','finance_issuer','finance_invoice','finance_credit',
    'finance_settlement','finance_forecast','finance_cash')
    THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;
