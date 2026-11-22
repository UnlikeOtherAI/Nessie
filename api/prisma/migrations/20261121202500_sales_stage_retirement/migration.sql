-- Stable IDs remain reserved after retirement. A null destination denotes an empty historical view.
ALTER TABLE teams ADD COLUMN sales_retired_stages JSONB NOT NULL DEFAULT '{}';
