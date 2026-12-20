-- Storage-level append-only immutability guard for finance_terms_acceptances.
-- Prevents any UPDATE or DELETE on recorded Finance & CFO legal acceptance rows.
CREATE OR REPLACE FUNCTION finance_terms_acceptances_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'finance_terms_acceptances is append-only and cannot be modified or deleted';
END;
$$;

DROP TRIGGER IF EXISTS finance_terms_acceptances_no_update_delete ON "finance_terms_acceptances";

CREATE TRIGGER finance_terms_acceptances_no_update_delete
BEFORE UPDATE OR DELETE ON "finance_terms_acceptances"
FOR EACH ROW
EXECUTE FUNCTION finance_terms_acceptances_immutable();
