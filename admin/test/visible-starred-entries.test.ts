import assert from 'node:assert/strict'
import test from 'node:test'

import type { SidebarProject, StarredItem } from '../src/layouts/admin-shell/types'
import { resolveVisibleStarredEntries } from '../src/layouts/admin-shell/useVisibleStarredEntries'
import type { ChannelRecord } from '../src/lib/api-client'

const channel = (id: string, extra: Partial<ChannelRecord> = {}): ChannelRecord =>
  ({ id, label: id, projectId: 'team-project', scope: 'project', type: 'standard', ...extra }) as ChannelRecord

const resolve = (
  channels: ChannelRecord[],
  starred: StarredItem[],
  starredProjectIds = new Set<string>(),
) => {
  const teamProject = {
    channels: channels.filter((held) => held.type !== 'dm'),
    id: 'team-project',
    name: 'Team',
  } as unknown as SidebarProject
  return resolveVisibleStarredEntries({
    agentById: new Map(),
    channelById: new Map(channels.map((held) => [held.id, held])),
    projectById: new Map([[teamProject.id, teamProject]]),
    sidebarPeople: [],
    starred,
    starredProjectIds,
  })
}

test('a starred DM is its own entry, never a channel under the project that stores it', () => {
  // A private agent's home DM is stored in its team's project, so it carries
  // that project's scope and id.
  const home = channel('dm-cto', { label: 'CTO', type: 'dm' })
  const design = channel('design')

  const entries = resolve(
    [home, design],
    [{ id: 'dm-cto', type: 'channel' }, { id: 'design', type: 'channel' }],
  )

  assert.deepEqual(entries.map((entry) => entry.type), ['channel', 'project'])
  assert.equal(entries[0]?.type === 'channel' && entries[0].channel.id, 'dm-cto')
  assert.deepEqual(
    entries[1]?.type === 'project' && entries[1].channels.map((held) => held.id),
    ['design'],
  )
})

test('a starred DM is listed even when the project that stores it is starred too', () => {
  const home = channel('dm-cto', { label: 'CTO', type: 'dm' })
  const entries = resolve(
    [home],
    [{ id: 'team-project', type: 'project' }, { id: 'dm-cto', type: 'channel' }],
    new Set(['team-project']),
  )

  assert.deepEqual(entries.map((entry) => entry.type), ['project', 'channel'])
})
