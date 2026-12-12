import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { DevSessionLabel } from '../src/components/features/dev/DevSessionLabel'
import { toDevTask } from '../src/lib/dev-work'

const now = Date.now()
const row = {
  agent: 'codex', executorId: '11111111-0000-4000-8000-000000000001', executorLabel: 'Build Mac',
  root: 'apps/web', sessionId: 'session-a', shared: false, status: 'working', title: 'Check the signup form',
  updatedAt: new Date(now).toISOString(),
} as const

test('reported turn start and pull request take precedence over update age and branch', () => {
  const task = toDevTask({ ...row, workingSince: new Date(now - 185_000).toISOString(),
    branch: 'work/signup', pullRequest: 'https://github.com/example/site/pull/27' })
  const html = renderToStaticMarkup(<DevSessionLabel now={now} task={task} />)
  for (const fact of ['Check the signup form', 'Build Mac', 'apps/web', 'Codex', 'Running for 3 min', 'Pull request #27']) {
    assert.ok(html.includes(fact), fact)
  }
  assert.doesNotMatch(html, /Updated|work\/signup/)
})

test('a legacy session shows update age, and a branch only when one was reported', () => {
  const legacy = renderToStaticMarkup(<DevSessionLabel now={now} task={toDevTask(row)} />)
  assert.match(legacy, /Updated/)
  assert.doesNotMatch(legacy, /Running for|Pull request|work\/signup/)
  const branch = renderToStaticMarkup(<DevSessionLabel now={now} task={toDevTask({ ...row, status: 'closed',
    branch: 'work/signup', workingSince: row.updatedAt })} />)
  assert.match(branch, /work\/signup/)
  assert.doesNotMatch(branch, /Running for/)
})
