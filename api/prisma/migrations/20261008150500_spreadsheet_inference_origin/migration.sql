-- Capture the admitted saving origin with the exact workbook head.
-- Existing rows remain NULL: no session or author authority is backfilled.
ALTER TABLE spreadsheet_heads ADD COLUMN inference_origin JSONB;
