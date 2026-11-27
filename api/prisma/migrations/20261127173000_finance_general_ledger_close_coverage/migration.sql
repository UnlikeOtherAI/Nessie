ALTER TABLE finance_gl_operations ADD COLUMN close_coverage JSONB;

CREATE FUNCTION finance_gl_require_close_coverage() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'close' THEN
    IF NEW.close_coverage IS NULL OR jsonb_typeof(NEW.close_coverage) <> 'object'
      OR NOT (NEW.close_coverage ?& ARRAY['from', 'until', 'pending', 'hash'])
      OR NEW.close_coverage->>'until' IS DISTINCT FROM to_char(NEW.effective_on, 'YYYY-MM-DD')
      OR COALESCE(NEW.close_coverage->>'pending', '') !~ '^[0-9]+$'
      OR COALESCE(NEW.close_coverage->>'hash', '') !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'general ledger close coverage is missing or invalid' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.close_coverage IS NOT NULL THEN
    RAISE EXCEPTION 'general ledger close coverage requires a close' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_gl_require_close_coverage BEFORE INSERT ON finance_gl_operations
  FOR EACH ROW EXECUTE FUNCTION finance_gl_require_close_coverage();
