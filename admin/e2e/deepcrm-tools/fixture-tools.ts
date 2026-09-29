/**
 * DeepCRM's tool list as its `tools/list` carries it on 2026-09-29 (DeepCRM
 * `main`, docs/mcp-surface.md §10): 75 tools in eight groups, 28 explicit.
 * Name, group and access class are DeepCRM's own; each description is
 * DeepCRM's, cut at a sentence to the 240 characters the agent-tools read
 * sends. The fixture draws the picker from this, so the section reads as the
 * real one does — "N/75 enabled", eight groups in DeepCRM's order.
 */

export type FixtureTool = readonly [name: string, access: 'standard' | 'explicit', description: string]

export const DEEP_CRM_GROUPS: ReadonlyArray<{ id: string; label: string; tools: readonly FixtureTool[] }> = [
  { id: 'schema', label: 'Schema', tools: [
    ['crm_schema_get', 'standard', "Get the workspace data model and visible saved views. Call this first in a session; cache by schema_version. Pass object_type for full field detail."],
    ['crm_object_type_define', 'explicit', "Create a custom object type (a new kind of record, e.g. \"subscription\"). Attributes can be added now or later with crm_attribute_define."],
    ['crm_object_type_update', 'explicit', "Rename or re-describe an object type, or change its primary attribute."],
    ['crm_object_type_archive', 'explicit', "Archive a custom object type. Records are kept but hidden; MRTR confirmation states the record count."],
    ['crm_attribute_define', 'explicit', "Add an attribute (field) to an object type. Use record_reference to relate to other object types. Unique attributes enable crm_record_assert."],
    ['crm_attribute_update', 'explicit', "Change an attribute name, description, options, required/indexed/sensitivity flags. Type, slug and is_multi are immutable."],
    ['crm_derived_attribute_define', 'explicit', "Define a read-only derived attribute using a bounded formula, rollup, relation sync, or score definition. Values are materialized; direct record writes fail."],
    ['crm_derived_attribute_update', 'explicit', "Update a derived attribute definition or metadata. Definition changes mark refresh pending and may change materialized values after worker refresh."],
    ['crm_derived_refresh_status', 'standard', "Read compact refresh state for derived attributes. Use after writes or definition changes to see pending, refreshing, ready, or failed materialization."],
    ['crm_attribute_archive', 'explicit', "Archive an attribute; values are retained in history. MRTR confirmation states how many records carry a value."],
    ['crm_attribute_group_define', 'explicit', "Create ordered display metadata for attributes on an object type. Optionally assigns existing fields to the group; record values and visibility rules are unchanged."],
    ['crm_attribute_group_reorder', 'explicit', "Replace the display order for all active attribute groups on an object type. Does not change field values, sensitivity, or visibility behavior."],
    ['crm_attribute_group_archive', 'explicit', "Archive an attribute display group and leave its fields active as ungrouped fields. Does not alter any stored record values."],
    ['crm_relation_type_define', 'explicit', "Define a named, typed relationship between object types (e.g. person —works_at→ company) with cardinality and optional attributes on the link itself."],
    ['crm_relation_type_update', 'explicit', "Update relation metadata, edge attributes, delete behavior or active-edge limits. Limit reductions that conflict with live data fail with relation/label/bound evidence only."],
    ['crm_relation_type_archive', 'explicit', "Archive a relation type; links are kept but inactive."],
    ['crm_matching_rule_set', 'explicit', "Replace duplicate rules for an object type. Existing live data may require an internal backfill; until collision-free activation, the old generation remains effective."],
    ['crm_template_apply', 'explicit', "Apply a schema template by slug (see crm://templates), e.g. standard_crm, standard_sales, standard_service, or standard_commerce. Idempotent: existing slugs untouched. Unknown slug ⇒ UNKNOWN_TEMPLATE {available}."],
  ] },
  { id: 'records', label: 'Records', tools: [
    ['crm_record_create', 'standard', "Create one record. Use crm_record_assert for sync-safe upserts. Inline links are atomic. Unique or block collisions return DUPLICATE_FOUND; warn matches return duplicates."],
    ['crm_record_update', 'standard', "Patch attributes; null clears an attribute. Supply expected_version for concurrency protection. Metadata changes are policy enforced."],
    ['crm_record_assert', 'standard', "Create or patch by a unique attribute for sync/import writes. Multiple multi-value matches return DUPLICATE_FOUND. Inline links are atomic."],
    ['crm_record_get', 'standard', "Fetch one visible record by id or a unique attribute. include_links groups active related records; include_timeline returns recent activity."],
    ['crm_records_query', 'standard', "List visible records with exact structured filters, sort and opaque cursor. Use crm_record_get for a known record and crm_search for fuzzy text."],
    ['crm_records_count', 'standard', "Count visible records matching an exact structured filter. This shares crm_records_query policy and visibility rules and avoids pagination."],
    ['crm_records_get_many', 'standard', "Fetch up to 100 visible records by id in input order. Hidden, unavailable, and foreign-tenant ids are reported only as missing."],
    ['crm_records_bulk_assert', 'standard', "Queue 1–10,000 sync-safe record upserts by one unique attribute. Returns a Task immediately; poll tasks/get, then read tasks/result. Each row is independently reported."],
    ['crm_record_delete', 'explicit', "Soft-delete a visible record and end links according to relation policy. Requires delete entitlement or approval."],
    ['crm_record_restore', 'standard', "Restore a soft-deleted record and recoverable links. Restore conflicts identify a current unique-key holder."],
    ['crm_record_at', 'standard', "Reconstruct visible record values and reference links at an ISO timestamp from change history."],
    ['crm_record_history', 'standard', "Read field-level history for one visible record. Cursor is bound to id, attributes and limit."],
  ] },
  { id: 'links', label: 'Links', tools: [
    ['crm_link', 'standard', "Relate two visible records with optional edge data. Cardinality replacements are returned in ended_links. Reusing an idempotency key with changed arguments fails."],
    ['crm_unlink', 'standard', "End an active link while retaining history. Identify it by link_id or a full relation triple; an ambiguous triple ends the newest active link."],
    ['crm_links_list', 'standard', "List visible links for one visible record with related record summaries. Filter by relation and direction; include_history adds ended links. Cursor binds all filters."],
  ] },
  { id: 'lists-views', label: 'Lists and views', tools: [
    ['crm_list_create', 'standard', "Create a curated single-object or mixed-record list with optional typed entry attributes. Entry metadata uses the same validation rules as record data. Errors: policy denial, unknown object type, or schema conflict."],
    ['crm_list_update', 'standard', "Update list metadata; for dynamic lists, replacing filter schedules a membership refresh and advances evaluation_version. Static lists reject filter changes."],
    ['crm_list_status', 'standard', "Read dynamic-list evaluation state, object scope, filter, version, error code and last completed evaluation time."],
    ['crm_list_add', 'standard', "Add visible live records to a curated list. Data is validated against list attributes; existing memberships are unchanged and excluded from added. Errors: policy denial, NOT_FOUND, or invalid object type/data."],
    ['crm_list_remove', 'standard', "Remove visible record memberships from a curated list. Missing memberships are ignored. Errors: policy denial or NOT_FOUND for the list or a hidden/foreign record."],
    ['crm_list_entries', 'standard', "Read a cursor page of list entries joined to visible, policy-permitted live records. Entry attributes and record data are redacted independently. Errors: policy denial, NOT_FOUND, or cursor mismatch."],
    ['crm_view_save', 'standard', "Create or replace a reusable structured record query. Filters, sort keys and projected attributes are validated against the active schema. Exact replays are no-ops. Errors: policy denial or invalid query metadata."],
    ['crm_view_run', 'standard', "Run a saved view with current row visibility, policy and attribute redaction. The opaque cursor is bound to the saved definition. Use crm_records_query for an ad hoc filter. Errors: policy denial, NOT_FOUND, or cursor mismatch."],
    ['crm_view_delete', 'standard', "Delete a saved view by slug and invalidate the schema resource version. This does not delete records. Errors: policy denial or NOT_FOUND."],
  ] },
  { id: 'activity', label: 'Activities, tasks and pipelines', tools: [
    ['crm_activity_log', 'standard', "Log a timestamped interaction about visible records; use crm_note_add for an untimed note. external_ref updates the existing activity and last_activity_at stays monotonic. Returns the activity record."],
    ['crm_note_add', 'standard', "Attach an untimed markdown note to visible records; use crm_activity_log for a timestamped interaction. The note, links, and monotonic last_activity_at update are atomic. Returns the note record."],
    ['crm_record_timeline', 'standard', "Read a visible record's activities, notes, tasks, and changes; hops 1 includes visible linked records. Use crm_record_history for change-only audit detail."],
    ['crm_task_create', 'standard', "Create a task, optionally assigned and atomically linked to visible records. Use crm_note_add for information with no action. Returns the task record with applied defaults."],
    ['crm_task_update', 'standard', "Patch a visible active task; null clears nullable fields. Use expected_version to prevent stale writes. Returns the updated task record."],
    ['crm_tasks_list', 'standard', "List visible tasks by exact status or assignee, inclusive due window, and optional visible about record. Use crm_records_query for custom task filters. Returns a redacted page and opaque cursor."],
    ['crm_pipeline_define', 'explicit', "Define a generic pipeline and ordered stages for one object type. Use before stage moves; errors on duplicate slugs or non-contiguous positions."],
    ['crm_pipeline_update', 'explicit', "Rename, describe, or make a generic object pipeline the default. Use crm_pipeline_define to create stages; errors when the pipeline is absent."],
    ['crm_pipeline_stage_set', 'standard', "Move one visible record to an active pipeline stage. Appends immutable stage history; same-stage calls are no-ops. Errors on hidden records or stages."],
    ['crm_pipeline_stages_list', 'standard', "List one pipeline and its active ordered stages. Use before crm_pipeline_stage_set or crm_pipeline_summary to inspect valid stage slugs."],
    ['crm_pipeline_summary', 'standard', "Summarize visible live records from pipeline stage history with optional fixed-currency sums and conversions. Use crm_records_query for rows."],
    ['crm_event_type_define', 'explicit', "Define an immutable behavioural event vocabulary and property schema. Use this before ingesting product or integration events."],
    ['crm_event_ingest', 'standard', "Append one immutable behavioural event. source plus external_id is idempotent; corrections are new events linked to the original, never updates."],
    ['crm_events_query', 'standard', "Query immutable behavioural events by type, source or visible subject record. Cross-tenant and hidden subjects return NOT_FOUND or are omitted."],
  ] },
  { id: 'search-quality', label: 'Search, quality and merge', tools: [
    ['crm_search', 'standard', "Rank visible records by keyword, semantic similarity, or hybrid RRF. Use similar_to for indexed neighbours and crm_records_query for exact lookup. Recently changed linked names can lag indexing briefly."],
    ['crm_find_duplicates', 'standard', "Scan visible records of one object type using active matching rules and optional semantic similarity. Returns a Task; poll it for evidence groups. Never merges records."],
    ['crm_data_quality', 'standard', "Find visible records with missing required values, stale activity, required-relation orphans, or duplicate values on unique attributes. Each bucket includes a reusable crm_records_query filter."],
    ['crm_merge_records', 'explicit', "Merge visible same-type duplicates into one survivor. Re-points links and lists, moves surviving unique keys, and leaves reversible redirects. Requires merge entitlement; use crm_find_duplicates first."],
    ['crm_unmerge', 'explicit', "Undo one crm_merge_records operation from its merge_change_id. Restores records, links, lists, and derived keys atomically; returns conflicts without partial restoration."],
  ] },
  { id: 'compliance', label: 'Compliance', tools: [
    ['crm_suppression_add', 'standard', "Add a hashed suppression entry. Use for objections, erasure, bounces, and manual channel holds. Values are normalized in memory and never stored raw."],
    ['crm_suppression_check', 'standard', "Call before outbound contact on the exact channel. all entries and unexpired channel entries suppress; expired entries return suppressed false."],
    ['crm_suppression_list', 'standard', "List suppression metadata and hashes only. Use filters to inspect compliance state; raw suppressed values are never returned."],
    ['crm_suppression_remove', 'explicit', "Remove one hashed suppression entry by value and channel. This is owner approval-gated because it may re-enable outbound contact."],
    ['crm_record_erase', 'explicit', "Right-to-erasure operation. Suppresses contact facts first, scrubs record, link data, list entry data, historical values, search, keys, and grants, emits record.erased, and leaves a permanent ERASED tombstone."],
    ['crm_write_guard_set', 'explicit', "Set rejected origins, require_origin, and app keys forced to team-visible writes. Owner-only; rejected writes return ORIGIN_REJECTED or VISIBILITY_REJECTED."],
  ] },
  { id: 'io', label: 'Files, exports, changes and webhooks', tools: [
    ['crm_export', 'explicit', "Export exactly one object type or saved view for offline analysis when paginated queries are unsuitable."],
    ['crm_changes_since', 'standard', "Read the visible, policy-redacted team change feed by commit-ordered decimal cursor. Omit cursor to start now; use from=beginning only for retained-history replay."],
    ['crm_file_register', 'standard', "Register external file metadata only. DeepCRM stores provider/key, size, MIME and checksum, never blobs, signed URLs or secrets. Conflicting provider keys fail."],
    ['crm_file_link', 'standard', "Attach a registered file to a visible record/activity or event with a typed purpose. Target visibility is checked before the attachment is stored."],
    ['crm_file_list', 'standard', "List authorized file links and signed short-lived DeepCRM file access URLs. Provider keys stay metadata and are never embedded in the URL."],
    ['crm_webhook_set', 'explicit', "Register or update an owner-approved HMAC webhook from now on. Creation or explicit rotation returns secret material once; integration code must keep it out of model context."],
    ['crm_webhook_list', 'standard', "List all webhooks in the entitled tenant, including inactive delivery errors. Secrets are never returned."],
    ['crm_webhook_delete', 'explicit', "Delete one owner-approved webhook by id inside the entitled tenant."],
  ] },
]
