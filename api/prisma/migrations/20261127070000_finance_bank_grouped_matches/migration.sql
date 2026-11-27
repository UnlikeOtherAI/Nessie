-- A bank line may be settled by several recorded movements, such as a transfer debit and its fee. The link
-- moves from the line to the movement, so a movement still settles at most one line.
BEGIN;

ALTER TABLE "finance_cash_entries" ADD COLUMN "matched_line_id" UUID;

CREATE UNIQUE INDEX "finance_cash_statement_lines_account_id_id_key"
  ON "finance_cash_statement_lines"("account_id", "id");

UPDATE "finance_cash_entries" AS entry SET "matched_line_id" = line."id"
  FROM "finance_cash_statement_lines" AS line
  WHERE line."account_id" = entry."account_id" AND line."entry_id" = entry."id";

CREATE INDEX "finance_cash_entries_account_id_matched_line_id_idx"
  ON "finance_cash_entries"("account_id", "matched_line_id");

ALTER TABLE "finance_cash_entries" ADD CONSTRAINT "finance_cash_entries_matched_line_fkey"
  FOREIGN KEY ("account_id", "matched_line_id")
  REFERENCES "finance_cash_statement_lines"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "finance_cash_statement_lines" DROP COLUMN "entry_id";

COMMIT;
