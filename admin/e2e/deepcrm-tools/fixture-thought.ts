import type { RunThinkingLog, ThinkingEntry } from '../../src/facades/threads/thinking'
import { AGENT } from './fixture-data'

/**
 * Case 47: a DeepCRM run's thought process as the worker writes it
 * (docs/standards/reply-threads.md → "Thinking surfaces show readable
 * progress"): the catalog step names DeepCRM, each call names DeepCRM and the
 * tool's own title, and no step carries its arguments. The lines are the
 * worker's own words (`worker/src/run/execute/tool-progress.ts`); the admin
 * draws them as they are.
 */

export const THOUGHT_THREAD = '70000000-0000-4000-8000-000000000071'
export const THOUGHT_RUN = '70000000-0000-4000-8000-000000000072'

export const THOUGHT_LINES: ThinkingEntry[] = [
  { content: 'Ondrej wants Ada Lovelace added to DeepCRM as a person.', id: '1', kind: 'reasoning' },
  { content: 'Loading DeepCRM tools.', id: '2', kind: 'tool' },
  { content: 'Using DeepCRM: Read workspace model.', id: '3', kind: 'tool' },
  { content: 'A person\'s name takes a full name, as the model\'s example shows.', id: '4', kind: 'reasoning' },
  { content: 'Using DeepCRM: Create record.', id: '5', kind: 'tool' },
  { content: 'Done. I will tell Ondrej where to find her.', id: '6', kind: 'reasoning' },
]

/** `GET /api/v1/messaging/threads/:threadId/runs/:runId/thinking` for the run above. */
export const thoughtLog = (): RunThinkingLog => ({
  entries: THOUGHT_LINES.map((entry, index) => ({
    content: entry.content,
    createdAt: new Date(Date.UTC(2026, 8, 29, 9, 0, index)).toISOString(),
    id: entry.id ?? String(index),
    kind: entry.kind,
  })),
  run: { agentId: AGENT, id: THOUGHT_RUN, rootMessageId: null, status: 'completed' },
  truncated: false,
})

export const THOUGHT_LOG_PATH = `/api/v1/messaging/threads/${THOUGHT_THREAD}/runs/${THOUGHT_RUN}/thinking`
