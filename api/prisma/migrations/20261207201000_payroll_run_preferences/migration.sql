ALTER TABLE payroll_periods ADD COLUMN settings_revision INTEGER CHECK (settings_revision >= 0);
