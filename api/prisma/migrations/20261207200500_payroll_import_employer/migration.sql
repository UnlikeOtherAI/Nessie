BEGIN;
DROP INDEX payroll_import_file;
CREATE UNIQUE INDEX payroll_import_file ON payroll_mutations (
  book_id, (command->>'target'), (COALESCE(command->'choices'->>'employerId', '')), (command->>'hash')
) WHERE action IN ('import','importPeople');
COMMIT;
