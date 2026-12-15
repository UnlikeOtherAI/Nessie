-- The preceding release could not render a selected question into a working
-- view or tool archive. Attest only the rows that exist before that capability.
-- A database already running the feature has no such proof.
DO $$
BEGIN
  IF to_regclass('message_reference_lists') IS NULL THEN
    UPDATE runs SET context_view = context_view || jsonb_build_object('investigations',
      jsonb_build_object('revision', context_view #> '{manifest,revision}', 'blocks', '{}'::jsonb,
        'receipts', '[]'::jsonb, 'inherited', '[]'::jsonb))
    WHERE jsonb_typeof(context_view #> '{manifest,revision}') = 'number' AND NOT (context_view ? 'investigations');

    UPDATE run_worker_contexts SET view = view || jsonb_build_object('investigations',
      jsonb_build_object('revision', view #> '{manifest,revision}', 'blocks', '{}'::jsonb,
        'receipts', '[]'::jsonb, 'inherited', '[]'::jsonb)),
      view_bytes = view_bytes + length(',"investigations":{"revision":,"blocks":{},"receipts":[],"inherited":[]}') +
        length(view #>> '{manifest,revision}')
    WHERE jsonb_typeof(view #> '{manifest,revision}') = 'number' AND NOT (view ? 'investigations');

    -- A sealed inline transcript stays byte-for-byte intact. Its next writer
    -- clears the companion JSON column when it replaces the archive.
    UPDATE run_worker_contexts SET crash_state = jsonb_build_object(
      'preselectionArchiveSha256', encode(sha256(crash_archive), 'hex'))
    WHERE crash_archive IS NOT NULL AND crash_state IS NULL;

    UPDATE run_worker_contexts SET crash_state = crash_state || '{"investigationReceipts":[]}'::jsonb,
      crash_bytes = crash_bytes + length(',"investigationReceipts":[]')
    WHERE crash_archive IS NULL AND jsonb_typeof(crash_state -> 'messages') = 'array'
      AND NOT (crash_state ? 'investigationReceipts');

    UPDATE run_context_evidence SET sources = jsonb_build_object('version', 1,
      'receipts', sources, 'investigations', '[]'::jsonb),
      metadata_bytes = metadata_bytes + length('{"version":1,"receipts":,"investigations":[]}')
    WHERE jsonb_typeof(sources) = 'array';
  END IF;
END;
$$;
