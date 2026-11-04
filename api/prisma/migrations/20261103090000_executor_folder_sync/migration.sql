-- Folder sync (docs/standards/folder-sync.md): the Documents change journal,
-- the archive-operation marker on pages, and the executor sync tables.
-- Additive only; nothing is backfilled — the journal starts empty and a
-- client's first snapshot is its baseline.

-- Which archive took a page: one archivePage call stamps one operation id on
-- every page of its subtree, so a restore brings back exactly those. Both
-- columns are nullable with no default: catalog-only, no rewrite. Their index
-- is built CONCURRENTLY in `20261104090000_knowledge_pages_archive_operation_index`.
ALTER TABLE "knowledge_pages" ADD COLUMN "archive_operation_id" UUID,
ADD COLUMN "archived_at" TIMESTAMP(3);

-- The change journal. One row per canonical Documents write, inserted in the
-- writer's own transaction under the space's journal advisory lock, so within
-- a space `seq` order is commit order. No foreign keys: an FK check would
-- take a key-share lock after the journal lock, which must be the last one.
CREATE TABLE "knowledge_change_journal" (
    "seq" BIGSERIAL NOT NULL,
    "organization_id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "page_id" UUID,
    "kind" TEXT NOT NULL,
    "version_id" UUID,
    "revision" INTEGER,
    "parent_page_id" UUID,
    "title" TEXT,
    "actor_type" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "actor_executor_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_change_journal_pkey" PRIMARY KEY ("seq"),
    CONSTRAINT "knowledge_change_journal_kind_check" CHECK ("kind" IN (
      'page_created', 'version_created', 'page_renamed', 'page_moved', 'page_archived',
      'page_restored', 'page_published', 'space_updated', 'space_archived', 'access_changed'
    )),
    -- Space-wide kinds name no page; every other kind names one.
    CONSTRAINT "knowledge_change_journal_page_check" CHECK (
      ("kind" IN ('space_updated', 'space_archived', 'access_changed')) = ("page_id" IS NULL)
    ),
    -- A version row names the version and the revision it made.
    CONSTRAINT "knowledge_change_journal_version_check" CHECK (
      "kind" <> 'version_created' OR ("version_id" IS NOT NULL AND "revision" IS NOT NULL)
    ),
    CONSTRAINT "knowledge_change_journal_actor_type_check" CHECK ("actor_type" IN ('user', 'agent', 'system'))
);

CREATE INDEX "knowledge_change_journal_space_id_seq_idx" ON "knowledge_change_journal"("space_id", "seq");
CREATE INDEX "knowledge_change_journal_organization_id_created_at_idx" ON "knowledge_change_journal"("organization_id", "created_at");
CREATE INDEX "knowledge_change_journal_created_at_idx" ON "knowledge_change_journal"("created_at");

-- The highest journal seq ever pruned; one row at most.
CREATE TABLE "knowledge_change_journal_floor" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "floor_seq" BIGINT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_change_journal_floor_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "knowledge_change_journal_floor_single_row_check" CHECK ("id" = 1),
    CONSTRAINT "knowledge_change_journal_floor_seq_check" CHECK ("floor_seq" >= 0)
);

-- One sync per private computer, for its pairing owner.
CREATE TABLE "executor_folder_syncs" (
    "executor_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "human_authority" JSONB,
    "root_label" TEXT,
    "include_sensitive" BOOLEAN NOT NULL DEFAULT true,
    "last_report" JSONB,
    "last_report_at" TIMESTAMP(3),
    "heartbeat_summary" JSONB,
    "heartbeat_summary_at" TIMESTAMP(3),
    "health_reason" TEXT,
    "health_detail" TEXT,
    "health_revision" INTEGER NOT NULL DEFAULT 0,
    "held_deletes_batch_id" UUID,
    "held_deletes_decision" TEXT,
    "held_deletes_decided_at" TIMESTAMP(3),
    "held_deletes_decided_by_user_id" UUID,
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "executor_folder_syncs_pkey" PRIMARY KEY ("executor_id"),
    CONSTRAINT "executor_folder_syncs_status_check" CHECK ("status" IN (
      'requested', 'live', 'paused', 'disabled', 'needs_reauthorization', 'error'
    )),
    CONSTRAINT "executor_folder_syncs_health_reason_check" CHECK ("health_reason" IS NULL OR "health_reason" IN (
      'needs_reauthorization', 'root_missing', 'disk_full', 'held_deletes', 'engine_error'
    )),
    CONSTRAINT "executor_folder_syncs_health_revision_check" CHECK ("health_revision" >= 0),
    CONSTRAINT "executor_folder_syncs_root_label_check" CHECK (
      "root_label" IS NULL OR (length("root_label") BETWEEN 1 AND 255 AND "root_label" !~ '[\\/]')
    ),
    -- A held-deletes decision is the batch, the choice, when and who, or nothing.
    CONSTRAINT "executor_folder_syncs_held_deletes_decision_check" CHECK (
      ("held_deletes_batch_id" IS NULL AND "held_deletes_decision" IS NULL
        AND "held_deletes_decided_at" IS NULL AND "held_deletes_decided_by_user_id" IS NULL)
      OR ("held_deletes_batch_id" IS NOT NULL AND "held_deletes_decision" IN ('confirm', 'restore')
        AND "held_deletes_decided_at" IS NOT NULL AND "held_deletes_decided_by_user_id" IS NOT NULL)
    ),
    -- `live` and `paused` act for the owner, so they hold the captured authority.
    CONSTRAINT "executor_folder_syncs_authority_check" CHECK (
      "status" NOT IN ('live', 'paused') OR ("human_authority" IS NOT NULL AND "confirmed_at" IS NOT NULL)
    )
);

CREATE INDEX "executor_folder_syncs_organization_id_team_id_status_idx" ON "executor_folder_syncs"("organization_id", "team_id", "status");
CREATE INDEX "executor_folder_syncs_owner_user_id_idx" ON "executor_folder_syncs"("owner_user_id");

ALTER TABLE "executor_folder_syncs" ADD CONSTRAINT "executor_folder_syncs_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Conflict, quarantine, info and error rows a daemon reported.
CREATE TABLE "executor_folder_sync_conflicts" (
    "id" UUID NOT NULL,
    "executor_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "client_conflict_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'open',
    "rel_path" TEXT NOT NULL,
    "page_id" UUID,
    "copy" JSONB,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "resolution" TEXT,
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "executor_folder_sync_conflicts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "executor_folder_sync_conflicts_kind_check" CHECK ("kind" IN (
      'conflicted_copy', 'quarantined', 'info', 'error'
    )),
    CONSTRAINT "executor_folder_sync_conflicts_reason_check" CHECK ("reason" IN (
      'edited_on_both_sides', 'created_on_both_sides', 'deleted_in_nessie_edit_kept',
      'deleted_here_restored', 'folder_deleted_here_child_restored',
      'folder_deleted_in_nessie_child_recreated', 'renamed_in_nessie', 'type_changed',
      'read_only_document_formatting', 'read_only_spreadsheet', 'read_only_published',
      'read_only_no_write_access', 'access_removed', 'access_removed_edit_kept', 'too_large',
      'storage_full', 'link_not_synced', 'file_in_use', 'name_not_supported'
    )),
    CONSTRAINT "executor_folder_sync_conflicts_rel_path_check" CHECK (length("rel_path") BETWEEN 1 AND 900),
    -- open: undecided; resolving: a Nessie keep_mine/keep_nessie waits for the
    -- daemon; resolved: closed, with the time it closed.
    CONSTRAINT "executor_folder_sync_conflicts_state_check" CHECK (
      ("state" = 'open' AND "resolution" IS NULL AND "resolved_at" IS NULL)
      OR ("state" = 'resolving' AND "resolution" IN ('keep_mine', 'keep_nessie') AND "resolved_at" IS NULL)
      OR ("state" = 'resolved' AND "resolved_at" IS NOT NULL
        AND ("resolution" IS NULL OR "resolution" IN ('keep_mine', 'keep_nessie', 'dismiss')))
    )
);

CREATE UNIQUE INDEX "executor_folder_sync_conflicts_executor_id_client_conflict__key" ON "executor_folder_sync_conflicts"("executor_id", "client_conflict_id");
CREATE INDEX "executor_folder_sync_conflicts_executor_id_state_created_at_idx" ON "executor_folder_sync_conflicts"("executor_id", "state", "created_at" DESC);

ALTER TABLE "executor_folder_sync_conflicts" ADD CONSTRAINT "executor_folder_sync_conflicts_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Resumable upload sessions.
CREATE TABLE "executor_folder_sync_uploads" (
    "id" UUID NOT NULL,
    "executor_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "session_key" UUID NOT NULL,
    "intent" JSONB NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "byte_length" BIGINT NOT NULL,
    "digest" TEXT NOT NULL,
    "part_size" INTEGER NOT NULL,
    "part_count" INTEGER NOT NULL,
    "parts_received" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "part_digests" JSONB NOT NULL DEFAULT '{}',
    "storage_upload_id" TEXT,
    "storage_key" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "executor_folder_sync_uploads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "executor_folder_sync_uploads_size_check" CHECK (
      "byte_length" >= 0 AND "part_size" > 0 AND "part_count" >= 1
    ),
    CONSTRAINT "executor_folder_sync_uploads_digest_check" CHECK ("digest" ~ '^sha256:[0-9a-f]{64}$'),
    CONSTRAINT "executor_folder_sync_uploads_result_check" CHECK (("completed_at" IS NULL) = ("result" IS NULL))
);

CREATE UNIQUE INDEX "executor_folder_sync_uploads_executor_id_session_key_key" ON "executor_folder_sync_uploads"("executor_id", "session_key");
CREATE INDEX "executor_folder_sync_uploads_executor_id_expires_at_idx" ON "executor_folder_sync_uploads"("executor_id", "expires_at");
CREATE INDEX "executor_folder_sync_uploads_expires_at_idx" ON "executor_folder_sync_uploads"("expires_at");

ALTER TABLE "executor_folder_sync_uploads" ADD CONSTRAINT "executor_folder_sync_uploads_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Receipts for sync writes, so a retried request after a lost response gets
-- the original answer instead of a conflict against its own write. 7 days.
CREATE TABLE "executor_folder_sync_operations" (
    "executor_id" UUID NOT NULL,
    "operation_key" UUID NOT NULL,
    "request_digest" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "executor_folder_sync_operations_pkey" PRIMARY KEY ("executor_id","operation_key"),
    CONSTRAINT "executor_folder_sync_operations_digest_check" CHECK ("request_digest" ~ '^sha256:[0-9a-f]{64}$')
);

CREATE INDEX "executor_folder_sync_operations_created_at_idx" ON "executor_folder_sync_operations"("created_at");

ALTER TABLE "executor_folder_sync_operations" ADD CONSTRAINT "executor_folder_sync_operations_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
