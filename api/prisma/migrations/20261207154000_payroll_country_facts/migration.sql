BEGIN;
CREATE TABLE payroll_country_facts (
  seq BIGSERIAL PRIMARY KEY,
  book_id UUID NOT NULL,
  employee_id UUID NOT NULL,
  country CHAR(2) NOT NULL,
  policy_version VARCHAR(100) NOT NULL,
  field_key VARCHAR(128) NOT NULL,
  effective_from DATE NOT NULL,
  value JSONB NOT NULL,
  source VARCHAR(250) NOT NULL,
  actor_id UUID NOT NULL,
  recorded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT payroll_country_facts_book_id_employee_id_fkey FOREIGN KEY (book_id, employee_id)
    REFERENCES payroll_employees(book_id,id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX payroll_country_facts_latest ON payroll_country_facts
  (book_id, employee_id, country, policy_version, field_key, effective_from DESC, seq DESC);
CREATE TRIGGER payroll_country_fact_immutable BEFORE UPDATE OR DELETE ON payroll_country_facts
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
COMMIT;
