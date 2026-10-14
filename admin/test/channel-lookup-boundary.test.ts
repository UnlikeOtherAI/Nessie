import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelRecordSchema } from '@nessie/schemas'
import { ChannelLookupBoundary } from '../src/components/features/channels/workspace/ChannelLookupBoundary'

test('channel lookup loading, refusal and unavailable reads never render an empty conversation or roster', () => {
  const query = { isPending: true, isError: false, refetch: async () => undefined }
  const render = (changes = {}) => renderToStaticMarkup(h(ChannelLookupBoundary,
    { channel: null, requested: true, query, ...changes }, h('p', null, 'Actual empty conversation')))
  const loading = render()
  assert.ok(loading.includes('channel-lookup-boundary'))
  assert.ok(!loading.includes('Actual empty conversation'))
  assert.ok(!loading.includes('Members'))
  for (const isError of [false, true]) {
    const refused = render({ query: { ...query, isPending: false, isError } })
    assert.ok(refused.includes('Retry'))
    assert.ok(!refused.includes('Actual empty conversation'))
  }
  const id = '11111111-1111-4111-8111-111111111111'
  const channel = ChannelRecordSchema.parse({ id, organizationId: id, projectId: id, projectName: 'Project',
    teamId: id, teamName: 'Team', defaultThreadId: id, label: 'General', type: 'standard', visibility: 'public',
    viewerCanManage: false, viewerCanManageAgents: false, viewerIsMember: true,
    createdAt: '2026-10-14T00:00:00Z', updatedAt: '2026-10-14T00:00:00Z' })
  assert.ok(render({ channel }).includes('Actual empty conversation'), 'a proven channel may genuinely have no messages')
})
