ALTER TABLE "finance_cash_books"
  ADD COLUMN "reporting_timezone" varchar(30) NOT NULL DEFAULT 'UTC',
  ADD COLUMN "financial_year_month" integer NOT NULL DEFAULT 1,
  ADD COLUMN "financial_year_day" integer NOT NULL DEFAULT 1,
  ADD COLUMN "preferences_revision" integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT "finance_cash_reporting_settings_valid" CHECK (
    "reporting_timezone" IN ('UTC', 'Europe/London', 'Europe/Prague')
    AND "financial_year_month" BETWEEN 1 AND 12
    AND "financial_year_day" BETWEEN 1 AND CASE
      WHEN "financial_year_month" = 2 THEN 28
      WHEN "financial_year_month" IN (4, 6, 9, 11) THEN 30
      ELSE 31 END
    AND "preferences_revision" >= 0
  );

CREATE TABLE "finance_exchange_rates" (
  "id" uuid PRIMARY KEY,
  "book_id" uuid NOT NULL REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "from_currency" varchar(3) NOT NULL,
  "to_currency" varchar(3) NOT NULL,
  "effective_on" date NOT NULL,
  "rate" decimal(22, 12) NOT NULL,
  "source" varchar(240) NOT NULL,
  "revision" integer NOT NULL,
  "supersedes_id" uuid UNIQUE,
  "recorded_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "finance_exchange_rates_value_valid" CHECK (
    "from_currency" IN ('GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD')
    AND "to_currency" IN ('GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD')
    AND "from_currency" <> "to_currency"
    AND "effective_on" BETWEEN '0001-01-01' AND '9999-12-31'
    AND "rate" > 0 AND "rate" < 10000000000
    AND length(btrim("source")) > 0
    AND (("revision" = 1 AND "supersedes_id" IS NULL) OR ("revision" > 1 AND "supersedes_id" IS NOT NULL))
  ),
  CONSTRAINT "finance_exchange_rate_position" UNIQUE ("book_id", "from_currency", "to_currency", "effective_on", "revision"),
  CONSTRAINT "finance_exchange_rate_scoped_identity" UNIQUE ("id", "book_id", "from_currency", "to_currency", "effective_on"),
  CONSTRAINT "finance_exchange_rates_supersedes_fkey" FOREIGN KEY
    ("supersedes_id", "book_id", "from_currency", "to_currency", "effective_on")
    REFERENCES "finance_exchange_rates" ("id", "book_id", "from_currency", "to_currency", "effective_on")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "finance_exchange_rates_book_date_idx" ON "finance_exchange_rates" ("book_id", "effective_on" DESC);

CREATE FUNCTION "protect_finance_exchange_rate_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Finance exchange rate revisions are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."revision" > 1 AND NOT EXISTS (
    SELECT 1 FROM "finance_exchange_rates"
    WHERE "id" = NEW."supersedes_id" AND "revision" = NEW."revision" - 1
  ) THEN
    RAISE EXCEPTION 'Finance exchange rate revisions must follow their predecessor' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "finance_exchange_rates_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "finance_exchange_rates"
FOR EACH ROW EXECUTE FUNCTION "protect_finance_exchange_rate_history"();
