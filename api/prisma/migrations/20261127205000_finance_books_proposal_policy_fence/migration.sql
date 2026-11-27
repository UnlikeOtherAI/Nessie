-- Books proposals read View and Admin together. Fence both verbs with one key
-- so a transaction holding View also pins the Admin decision against rule edits.
CREATE OR REPLACE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN resource = 'finance_books' AND verb IN ('view', 'admin')
      THEN hashtextextended('finance-native-policy:' || org_id::text || ':finance_books', 0)
    WHEN resource IN ('finance_draft','finance_issuer','finance_invoice','finance_credit',
      'finance_settlement','finance_forecast','finance_cash')
      THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;
