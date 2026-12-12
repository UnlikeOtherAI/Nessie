import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

const databaseUrl = process.env.DATABASE_URL
const psql = process.env.PROJECT_ARCHIVE_PSQL

// An isolated schema exercises the actual PostgreSQL migration and trigger
// locking without touching a shared install's product rows.
test('archive freezes nested writes and cross-project moves; restore permits edits',
  { skip: !databaseUrl || !psql }, () => {
    const schema = 'archive_' + randomUUID().replaceAll('-', '')
    const run = (sql: string) => execFileSync(psql!, ['-X', '-v', 'ON_ERROR_STOP=1', '-q', '-c',
      'SET search_path TO ' + schema + '; ' + sql, databaseUrl!], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    const migration = ['20261106180000_project_archive', '20261106190000_project_archive_nested_content',
      '20261106200000_project_archive_task_lock_order']
      .map((name) => readFileSync(new URL(`../../../api/prisma/historical-test-fixtures/${name}/migration.sql`, import.meta.url),
        'utf8')).join('\n')
    const tables = [...migration.matchAll(/(?:BEFORE INSERT OR UPDATE OR DELETE ON|BEFORE UPDATE OR DELETE ON) (\w+)/g)]
      .map((match) => match[1])
    const columns = ['project_id', 'board_id', 'task_id', 'checklist_id', 'channel_id', 'thread_id',
      'message_id', 'space_id', 'page_id', 'dashboard_id', 'knowledge_page_id', 'source_page_id',
      'target_page_id', 'annotation_id', 'attachment_id']
    run('CREATE SCHEMA ' + schema)
    try {
      for (const table of new Set(['projects', 'dashboard_datasets', ...tables])) {
        run('CREATE TABLE ' + table + ' (id uuid PRIMARY KEY, label text, updated_at timestamp, '
          + columns.map((name) => name + ' uuid').join(', ') + ')')
      }
      run(migration)
      const active = randomUUID(), archived = randomUUID(), task = randomUUID()
      const page = randomUUID(), thread = randomUUID()
      const channel = randomUUID(), widget = randomUUID(), dashboard = randomUUID(), dataset = randomUUID()
      const board = randomUUID(), activeTask = randomUUID(), annotation = randomUUID(), attachment = randomUUID()
      run(`INSERT INTO projects(id,label) VALUES ('${active}','active'), ('${archived}','archive');
        INSERT INTO tasks(id,project_id,label) VALUES ('${task}','${archived}','ticket');
        INSERT INTO tasks(id,project_id) VALUES ('${activeTask}','${active}');
        INSERT INTO boards(id,project_id) VALUES ('${board}','${archived}');
        INSERT INTO knowledge_pages(id,project_id,label) VALUES ('${page}','${archived}','document');
        INSERT INTO knowledge_page_annotations(id,page_id) VALUES ('${annotation}','${page}');
        INSERT INTO channels(id,project_id) VALUES ('${channel}','${archived}');
        INSERT INTO threads(id,channel_id) VALUES ('${thread}','${channel}');
        INSERT INTO dashboards(id,project_id) VALUES ('${dashboard}','${archived}');
        INSERT INTO attachments(id) VALUES ('${attachment}');
        INSERT INTO dashboard_datasets(id,attachment_id) VALUES ('${dataset}','${attachment}');
        INSERT INTO dashboard_widgets(id,dashboard_id,archived_project_dataset_id)
          VALUES ('${widget}','${dashboard}','${dataset}');
        UPDATE projects SET archived_at=now() WHERE id='${archived}'`)
      const refused = (sql: string) => assert.throws(() => run(sql), /PROJECT_ARCHIVED/)
      refused(`UPDATE tasks SET label='changed' WHERE id='${task}'`)
      refused(`UPDATE knowledge_pages SET label='changed' WHERE id='${page}'`)
      refused(`INSERT INTO knowledge_pages(id,project_id) VALUES ('${randomUUID()}','${archived}')`)
      refused(`INSERT INTO messages(id,thread_id) VALUES ('${randomUUID()}','${thread}')`)
      refused(`INSERT INTO task_comments(id,task_id) VALUES ('${randomUUID()}','${task}')`)
      refused(`UPDATE tasks SET project_id='${active}' WHERE id='${task}'`)
      refused(`INSERT INTO tasks(id,project_id) VALUES ('${randomUUID()}','${archived}')`)
      refused(`INSERT INTO attachments(id,task_id) VALUES ('${randomUUID()}','${task}')`)
      refused(`INSERT INTO task_label_links(id,task_id) VALUES ('${randomUUID()}','${task}')`)
      refused(`INSERT INTO task_board_placements(id,task_id,board_id)
        VALUES ('${randomUUID()}','${activeTask}','${board}')`)
      refused(`INSERT INTO knowledge_page_annotations(id,page_id) VALUES ('${randomUUID()}','${page}')`)
      refused(`INSERT INTO knowledge_page_annotation_reactions(id,annotation_id)
        VALUES ('${randomUUID()}','${annotation}')`)
      refused(`INSERT INTO knowledge_page_links(id,source_page_id) VALUES ('${randomUUID()}','${page}')`)
      refused(`DELETE FROM dashboard_widgets WHERE id='${widget}'`)
      refused(`DELETE FROM attachments WHERE id='${attachment}'`)
      refused(`UPDATE projects SET label='rename' WHERE id='${archived}'`)
      assert.throws(() => run(`DELETE FROM dashboard_datasets WHERE id='${dataset}'`), /foreign key/)
      assert.match(run(`SELECT label FROM knowledge_pages WHERE id='${page}'`), /document/)
      run(`UPDATE projects SET archived_at=NULL WHERE id='${archived}';
        UPDATE tasks SET label='restored' WHERE id='${task}';
        INSERT INTO messages(id,thread_id) VALUES ('${randomUUID()}','${thread}')`)
      assert.match(run(`SELECT label FROM tasks WHERE id='${task}'`), /restored/)
    } finally {
      run('DROP SCHEMA ' + schema + ' CASCADE')
    }
  })
