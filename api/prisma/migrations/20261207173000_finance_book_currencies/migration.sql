BEGIN;

-- ISO 4217 accounting denominations include historical BGN for original evidence.
-- The native document and settlement ledgers retain their separate legal currency policy.
CREATE FUNCTION finance_book_currency_supported(code text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT code IN ('GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD', 'PLN', 'HUF', 'RON', 'DKK', 'SEK', 'BGN')
$$;

ALTER TABLE finance_cash_accounts
  DROP CONSTRAINT finance_cash_accounts_currency_check,
  ADD CONSTRAINT finance_cash_accounts_currency_check CHECK (finance_book_currency_supported(currency));
ALTER TABLE finance_cash_books
  DROP CONSTRAINT finance_cash_books_currency_check,
  ADD CONSTRAINT finance_cash_books_currency_check CHECK (currency IS NULL OR finance_book_currency_supported(currency));
ALTER TABLE finance_cash_receipts
  DROP CONSTRAINT finance_cash_receipts_check,
  ADD CONSTRAINT finance_cash_receipts_check CHECK (amount > 0 AND finance_book_currency_supported(currency));
ALTER TABLE finance_gl_books
  DROP CONSTRAINT finance_gl_books_currency_check,
  ADD CONSTRAINT finance_gl_books_currency_check CHECK (finance_book_currency_supported(currency));

ALTER TABLE finance_exchange_rates
  DROP CONSTRAINT finance_exchange_rates_value_valid,
  ADD CONSTRAINT finance_exchange_rates_value_valid CHECK (
    finance_book_currency_supported(from_currency) AND finance_book_currency_supported(to_currency)
    AND from_currency <> to_currency
    AND effective_on BETWEEN '0001-01-01' AND '9999-12-31'
    AND rate > 0 AND rate < 10000000000
    AND length(btrim(source)) > 0
    AND ((revision = 1 AND supersedes_id IS NULL) OR (revision > 1 AND supersedes_id IS NOT NULL))
  );

COMMIT;
