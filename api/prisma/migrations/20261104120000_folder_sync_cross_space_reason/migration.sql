-- Keep the database's report vocabulary aligned with the wire contract.
-- A refused cross-space move is an informational row, not a failed report.
BEGIN;
ALTER TABLE "executor_folder_sync_conflicts"
  DROP CONSTRAINT "executor_folder_sync_conflicts_reason_check",
  ADD CONSTRAINT "executor_folder_sync_conflicts_reason_check" CHECK ("reason" IN (
    'edited_on_both_sides', 'created_on_both_sides', 'deleted_in_nessie_edit_kept',
    'deleted_here_restored', 'folder_deleted_here_child_restored',
    'folder_deleted_in_nessie_child_recreated', 'renamed_in_nessie', 'moved_to_other_space',
    'type_changed', 'read_only_document_formatting', 'read_only_spreadsheet',
    'read_only_published', 'read_only_no_write_access', 'access_removed',
    'access_removed_edit_kept', 'too_large', 'storage_full', 'link_not_synced',
    'file_in_use', 'name_not_supported'
  )) NOT VALID;
COMMIT;
ALTER TABLE "executor_folder_sync_conflicts"
  VALIDATE CONSTRAINT "executor_folder_sync_conflicts_reason_check";
