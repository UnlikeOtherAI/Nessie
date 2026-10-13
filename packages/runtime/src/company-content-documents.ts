import type { CompanyContentTable } from './company-content-inventory.js'

export const DOCUMENTS_CONTENT_TABLES: readonly CompanyContentTable[] = [
  {
    model: 'TaskFieldDefinition', table: 'task_field_definitions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Board', table: 'boards',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'BoardColumn', table: 'board_columns',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'BoardSource', table: 'board_sources',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskComment', table: 'task_comments',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskLabel', table: 'task_labels',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskType', table: 'task_types',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskExternalLink', table: 'task_external_links',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskExternalAsset', table: 'task_external_assets',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Iteration', table: 'iterations',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Task', table: 'tasks',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskChecklist', table: 'task_checklists',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskChecklistStep', table: 'task_checklist_steps',
    path: [
      { column: 'checklist_id', target: 'task_checklists' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskEvent', table: 'task_events',
    path: [
      { column: 'task_id', target: 'tasks' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Thought', table: 'thoughts',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'KnowledgeSpace', table: 'knowledge_spaces',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'KnowledgePage', table: 'knowledge_pages',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'SpreadsheetHead', table: 'spreadsheet_heads',
    path: [
      { column: 'organization_id' },
    ],
    binary: ['hot_snapshot'],
  },
  {
    model: 'SpreadsheetOpBatch', table: 'spreadsheet_op_batches',
    path: [
      { column: 'organization_id' },
    ],
    binary: ['diffs'],
  },
  {
    model: 'KnowledgePageVersion', table: 'knowledge_page_versions',
    path: [
      { column: 'page_id', target: 'knowledge_pages' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'KnowledgePageChunk', table: 'knowledge_page_chunks',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'KnowledgePageAnnotation', table: 'knowledge_page_annotations',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ThoughtReasoning', table: 'thought_reasonings',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ThoughtLink', table: 'thought_links',
    path: [
      { column: 'source_id', target: 'thoughts' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ThoughtAuditLog', table: 'thought_audit_logs',
    path: [
      { column: 'thought_id', target: 'thoughts' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Dashboard', table: 'dashboards',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardDataSource', table: 'dashboard_data_sources',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardDataset', table: 'dashboard_datasets',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardSourceMaterial', table: 'dashboard_source_materials',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardWidget', table: 'dashboard_widgets',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardWidgetSnapshot', table: 'dashboard_widget_snapshots',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardVersion', table: 'dashboard_versions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'DashboardDelta', table: 'dashboard_deltas',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskSet', table: 'task_sets',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskSetItem', table: 'task_set_items',
    path: [
      { column: 'task_set_id', target: 'task_sets' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskSetAttempt', table: 'task_set_attempts',
    path: [
      { column: 'item_id', target: 'task_set_items' },
      { column: 'task_set_id', target: 'task_sets' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskSetItemRevision', table: 'task_set_item_revisions',
    path: [
      { column: 'item_id', target: 'task_set_items' },
      { column: 'task_set_id', target: 'task_sets' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TaskSetStep', table: 'task_set_steps',
    path: [
      { column: 'attempt_id', target: 'task_set_attempts' },
      { column: 'item_id', target: 'task_set_items' },
      { column: 'task_set_id', target: 'task_sets' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'TicketCommentPublication', table: 'ticket_comment_publications',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
]

