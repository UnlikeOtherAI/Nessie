-- Multi-entity business accounts per team (new requirement):
-- Allows a single team to hold multiple distinct business/personal finance entities
-- (each with its own country, currency, legal form, tax/VAT registration, cash book,
-- general ledger book, native invoice ledger, and payroll book) while keeping 100%
-- backward compatibility for existing default-entity books via entity_key = 'default'.

CREATE TABLE "finance_entities" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "book_key" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "legal_name" VARCHAR(240) NOT NULL,
    "entity_kind" VARCHAR(24) NOT NULL DEFAULT 'company',
    "country_code" VARCHAR(2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "legal_form" VARCHAR(80),
    "company_registration_number" VARCHAR(80),
    "tax_id" VARCHAR(80),
    "vat_number" VARCHAR(80),
    "vat_registered" BOOLEAN NOT NULL DEFAULT false,
    "fiscal_year_start_month" INTEGER NOT NULL DEFAULT 1,
    "fiscal_year_start_day" INTEGER NOT NULL DEFAULT 1,
    "reporting_timezone" VARCHAR(30) NOT NULL DEFAULT 'UTC',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_entities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "finance_entities_organization_id_team_id_slug_key"
    ON "finance_entities"("organization_id", "team_id", "slug");
CREATE UNIQUE INDEX "finance_entities_organization_id_team_id_book_key_key"
    ON "finance_entities"("organization_id", "team_id", "book_key");
CREATE INDEX "finance_entities_organization_id_team_id_idx"
    ON "finance_entities"("organization_id", "team_id");

ALTER TABLE "finance_entities"
    ADD CONSTRAINT "finance_entities_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "finance_entities"
    ADD CONSTRAINT "finance_entities_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Extend the four finance/payroll root books so a team can own one book per entity_key
-- ('default' preserves all existing single-entity rows seamlessly).

ALTER TABLE "finance_cash_books"
    ADD COLUMN "entity_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    ADD COLUMN "entity_id" UUID;
DROP INDEX "finance_cash_books_organization_id_team_id_key";
CREATE UNIQUE INDEX "finance_cash_books_organization_id_team_id_entity_key_key"
    ON "finance_cash_books"("organization_id", "team_id", "entity_key");
ALTER TABLE "finance_cash_books"
    ADD CONSTRAINT "finance_cash_books_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "finance_gl_books"
    ADD COLUMN "entity_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    ADD COLUMN "entity_id" UUID;
DROP INDEX "finance_gl_books_organization_id_team_id_key";
CREATE UNIQUE INDEX "finance_gl_books_organization_id_team_id_entity_key_key"
    ON "finance_gl_books"("organization_id", "team_id", "entity_key");
ALTER TABLE "finance_gl_books"
    ADD CONSTRAINT "finance_gl_books_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "finance_native_ledgers"
    ADD COLUMN "entity_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    ADD COLUMN "entity_id" UUID;
DROP INDEX "finance_native_ledgers_organization_id_team_id_key";
CREATE UNIQUE INDEX "finance_native_ledgers_organization_id_team_id_entity_key_key"
    ON "finance_native_ledgers"("organization_id", "team_id", "entity_key");
ALTER TABLE "finance_native_ledgers"
    ADD CONSTRAINT "finance_native_ledgers_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "payroll_books"
    ADD COLUMN "entity_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    ADD COLUMN "entity_id" UUID;
DROP INDEX "payroll_books_organization_id_team_id_key";
CREATE UNIQUE INDEX "payroll_books_organization_id_team_id_entity_key_key"
    ON "payroll_books"("organization_id", "team_id", "entity_key");
ALTER TABLE "payroll_books"
    ADD CONSTRAINT "payroll_books_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
