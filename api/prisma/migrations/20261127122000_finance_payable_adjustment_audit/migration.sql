BEGIN;

-- Old mutations name the bill, so they cannot reliably attribute its adjustments.
ALTER TABLE "finance_payable_adjustments"
  ADD COLUMN "operation_key" UUID,
  ADD COLUMN "operation_actor_id" UUID,
  ADD CONSTRAINT "finance_payable_adjustments_operation_facts_check"
    CHECK (("operation_key" IS NULL) = ("operation_actor_id" IS NULL)),
  ADD CONSTRAINT "finance_payable_adjustments_operation_fkey"
    FOREIGN KEY ("book_id", "operation_key") REFERENCES "finance_cash_mutations"("book_id", "key")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE UNIQUE INDEX "finance_payable_adjustments_operation_key"
  ON "finance_payable_adjustments"("book_id", "operation_key");

CREATE FUNCTION keep_finance_payable_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Finance payable adjustments are immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "finance_payable_adjustments_immutable"
  BEFORE UPDATE OR DELETE ON "finance_payable_adjustments"
  FOR EACH ROW EXECUTE FUNCTION keep_finance_payable_adjustment();

COMMIT;
