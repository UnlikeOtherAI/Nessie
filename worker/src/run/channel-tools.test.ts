import assert from 'node:assert/strict'
import test from 'node:test'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { runChannelFindTool } from './pa-tools/channels.js'
import { assertDirectoryScope, matchesScopeWhere } from './channel-scope.test-support.js'

const scope = { organizationId: 'org-1', teamId: 'team-1', userId: 'user-1' }
const channel = (id: string, projectName: string, teamName: string) => ({
  id, label: 'General', slug: 'general', type: 'standard', visibility: 'public',
  organizationId: scope.organizationId, teamId: scope.teamId, projectId: `project-${id}`,
  project: { id: `project-${id}`, name: projectName, channelRoot: false, teamId: scope.teamId,
    team: { guestSetups: [] }, teams: [], members: [] },
  team: { name: teamName, guestSetups: [], project: { name: 'Wrong legacy carrier' } },
  members: [] as { userId: string }[], systemChannelType: null, deletedAt: null, archivedAt: null as Date | null,
})

const makeContext = (channels: ReturnType<typeof channel>[]): BuiltinToolRuntimeContext =>
  ({
    actorContext: {
      actionContext: {},
      actor: { actorId: 'user-1', actorType: 'user' },
      tenant: {
        organizationId: 'org-1',
        projectId: 'project-1',
        teamId: 'team-1',
      },
    },
    agentId: 'agent-1',
    agentKind: 'personal_assistant',
    channel: { id: 'channel-current', organizationId: 'org-1' },
    prisma: {
      channel: {
        findMany: async (args: {
          where: { AND: unknown[] }; select: unknown; orderBy: unknown; take: number
        }) => {
          assertDirectoryScope(args.where.AND[0], scope)
          assert.deepEqual(args.select, {
            id: true, label: true, slug: true, type: true, visibility: true,
            project: { select: { id: true, name: true, channelRoot: true } },
            team: { select: { name: true } },
          })
          assert.deepEqual(args.orderBy, { label: 'asc' })
          return channels.filter(row => matchesScopeWhere(row, args.where))
            .sort((left, right) => left.label.localeCompare(right.label)).slice(0, args.take)
            .map(({ id, label, slug, type, visibility, project, team }) => ({
              id, label, slug, type, visibility,
              project: { id: project.id, name: project.name, channelRoot: project.channelRoot },
              team: { name: team.name },
            }))
        },
      },
    },
    realtimeTransport: {},
    run: {
      id: 'run-1',
      messageId: 'message-1',
      threadId: 'thread-1',
    },
  }) as unknown as BuiltinToolRuntimeContext

const duplicateGeneralChannels = [
  channel('channel-default', 'Default Project', 'Default Team'),
  channel('channel-qa', 'Mention QA Project', 'Mention QA Team'),
]

test('channel_find returns scoped slugs for duplicate channel names', async () => {
  const result = await runChannelFindTool(
    makeContext(duplicateGeneralChannels),
    { query: 'general' },
  )

  assert.match(result.outputPreview, /#Default Project\/General \(Default Project \/ Default Team\)/)
  assert.match(result.outputPreview, /slug=default-project\/general/)
  assert.match(result.outputPreview, /#Mention QA Project\/General \(Mention QA Project \/ Mention QA Team\)/)
  assert.match(result.outputPreview, /slug=mention-qa-project\/general/)
  assert.doesNotMatch(result.outputPreview, /Wrong legacy carrier/)
})

test('channel_find filters scoped channel slug queries to the requested project', async () => {
  const result = await runChannelFindTool(
    makeContext(duplicateGeneralChannels),
    { query: 'mention-qa-project/general' },
  )

  assert.doesNotMatch(result.outputPreview, /channel-default/)
  assert.match(result.outputPreview, /channel-qa/)
  assert.match(result.outputPreview, /slug=mention-qa-project\/general/)
})

test('channel_find keeps synthetic standalone roots out of real project-scoped lookup', async () => {
  const standalone = channel('standalone', 'Mention QA Project', 'Selected team')
  standalone.project.channelRoot = true
  const context = makeContext([...duplicateGeneralChannels, standalone])
  const bare = await runChannelFindTool(context, { query: 'general' })
  assert.match(bare.outputPreview, /#General \(Standalone channels \/ Selected team\)/)
  assert.match(bare.outputPreview, /channelId=standalone \| slug=general \| projectId=none/)
  const scoped = await runChannelFindTool(context, { query: 'mention-qa-project/general' })
  assert.match(scoped.outputPreview, /channel-qa/)
  assert.doesNotMatch(scoped.outputPreview, /standalone/)
})

test('channel_find fake applies canonical team, visibility, archive and search predicates', async () => {
  const foreign = channel('foreign', 'Foreign project', 'Selected team')
  foreign.project.teamId = 'foreign-team'
  const privateRoom = channel('private', 'Private project', 'Selected team')
  privateRoom.visibility = 'private'
  privateRoom.members = [{ userId: 'another-person' }]
  const archived = channel('archived', 'Archived project', 'Selected team')
  archived.archivedAt = new Date()
  const unrelated = { ...channel('unrelated', 'Other project', 'Selected team'), label: 'Other', slug: 'other' }
  const result = await runChannelFindTool(
    makeContext([...duplicateGeneralChannels, foreign, privateRoom, archived, unrelated]), { query: 'GENERAL' },
  )
  assert.match(result.outputPreview, /channel-default/)
  assert.match(result.outputPreview, /channel-qa/)
  assert.doesNotMatch(result.outputPreview, /channelId=(foreign|private|archived|unrelated)/)
})
