import assert from 'node:assert/strict'
import test from 'node:test'
import type { MeResponse } from '@nessie/schemas'
import { BoardTaskRecordSchema, ChannelRecordSchema, SavedBoardCardsSchema } from '@nessie/schemas'
import { agentKeys } from '../src/facades/agents/keys'
import { channelKeys } from '../src/facades/channels/keys'
import { organizationKeys } from '../src/facades/organization/keys'
import { personalAssistantKeys } from '../src/facades/personal-assistant/keys'
import { projectKeys } from '../src/facades/projects/keys'
import { taskKeys } from '../src/facades/tasks/keys'
import { teamKeys } from '../src/facades/team/keys'
import { userKeys } from '../src/facades/users/keys'
import { paginationKeys } from '../src/lib/query-keys'
import { projectCachedRead, readCacheScope, readCacheScopeForSession } from '../src/providers/read-cache-policy'

const id = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`
const at = '2026-10-16T12:00:00.000Z'
const forbidden = 'FORBIDDEN_UOA_SNAPSHOT_SENTINEL'
const profile = { email: `${forbidden}@example.test`, displayName: forbidden, avatarUrl: `https://example.test/${forbidden}` }
const product = { id: id(1), organizationId: id(2), name: 'Delivery', description: 'Product work',
  avatarEmoji: null, avatarAttachmentId: null, visibility: 'public', memberCount: 1, createdAt: at }
const entry = { ...product, access: 'full', project: product, viewerIsMember: true,
  members: [{ userId: id(3), ...profile, avatarAttachmentId: null }] }

test('the actual paged directory factory and envelope restore the exact cursor, direction and size', () => {
  const page = { data: [entry], meta: { hasMore: true, nextCursor: 'next-row', prevCursor: 'previous-row', total: 76 } }
  for (const cursor of [undefined, 'opaque-page-two']) for (const direction of ['forward', 'backward']) {
    for (const size of [10, 25, 50, 100]) {
      const key = paginationKeys.page(projectKeys.directory, JSON.stringify({}), cursor, direction, size)
      const projected = projectCachedRead(key, page)
      assert.deepEqual(projected, { data: [{ id: product.id, name: product.name,
        description: product.description, visibility: product.visibility }], meta: page.meta })
      assert(!JSON.stringify(projected).includes(forbidden))
    }
  }
  assert.equal(projectCachedRead(projectKeys.directory, [entry]), undefined, 'old array/base key is no longer admitted')
  assert.equal(projectCachedRead(paginationKeys.page(projectKeys.directory, '{"q":"private"}', undefined, 'forward', 25), page), undefined)
  assert.equal(projectCachedRead([...projectKeys.directory, '{}', null, 'sideways', 25], page), undefined)
  assert.equal(projectCachedRead([...projectKeys.directory, '{}', null, 'forward', 0], page), undefined)
  assert.equal(projectCachedRead([...projectKeys.directory, '{}', null, 'forward', 25, 'extra'], page), undefined)
})

test('menu projections recursively exclude profiles, hierarchy, membership, permissions and arbitrary fields', () => {
  const agent = { id: id(4), name: 'CTO', role: 'Assistant', channelIds: [id(5)],
    owner: { userId: id(3), ...profile }, ownerUserId: id(3), toolPolicy: { [forbidden]: true },
    dmAddressable: true, systemPrompt: forbidden, organization: { name: forbidden }, permissions: [forbidden] }
  const navigation = { id: id(5), type: 'dm', lastMessageAt: at,
    label: forbidden, teamName: forbidden, team: { name: forbidden }, members: [profile],
    viewerCanManage: true, viewerIsMember: true, personalAssistantPresences: [profile] }
  const summary = { id: id(6), agentId: id(4), title: 'Plan release', titleIsDefault: false, isGeneral: false,
    channel: { id: id(5), label: 'CTO', type: 'dm', systemChannelType: null, projectName: null, owner: profile },
    lastActivityAt: at, unreadCount: 2, createdAt: at,
    ticket: { taskId: id(7), owner: profile }, document: { pageId: id(8), author: profile },
    lastMessagePreview: forbidden, activeRun: { progressLine: forbidden }, permissions: [forbidden] }
  const candidates = [
    projectCachedRead(agentKeys.menu('visible'), [agent]),
    projectCachedRead(agentKeys.menu('all'), [agent]),
    projectCachedRead(channelKeys.agentNavigation, [navigation]),
    projectCachedRead(agentKeys.sidebarConversations(id(4), id(5), 15), {
      pages: [{ data: [summary], meta: { hasMore: false, nextCursor: null, prevCursor: null } }],
      pageParams: [undefined],
    }),
    projectCachedRead(projectKeys.all, [{ ...product, owner: profile,
      memberships: [profile], permissions: [forbidden] }]),
  ]
  for (const candidate of candidates) {
    assert.notEqual(candidate, undefined)
    const raw = JSON.stringify(candidate)
    assert(!raw.includes(forbidden), raw)
    for (const field of ['email', 'displayName', 'avatarUrl', 'owner', 'teamName', 'memberships', 'permissions',
      'viewerCanManage', 'viewerIsMember', 'dmAddressable', 'toolPolicy']) assert(!raw.includes(`"${field}"`), field)
  }
})

test('full DTO and authority families cannot be revived as product metadata', () => {
  for (const key of [agentKeys.all, agentKeys.allScopes, channelKeys.all, userKeys.all, teamKeys.all,
    organizationKeys.current, personalAssistantKeys.all, projectKeys.members(id(1)), taskKeys.forBoard(id(1), id(9)),
    agentKeys.roomConversations(id(4), id(5), 30)]) {
    assert.equal(projectCachedRead(key, { ...profile, permissions: [forbidden] }), undefined, JSON.stringify(key))
  }
})

test('saved channel reads keep agent rooms but never copy a human DM profile label', () => {
  const channel = (n: number, label: string, dmUserId: string | null) => ChannelRecordSchema.parse({
    id: id(n), label, type: 'dm', dmUserId, visibility: 'private', organizationId: id(2),
    projectId: id(1), projectName: 'Delivery', teamId: id(10), teamName: 'Team',
    defaultThreadId: id(n + 100), viewerCanManage: false, viewerCanManageAgents: false,
    viewerIsMember: true, createdAt: at, updatedAt: at,
  })
  const human = channel(20, forbidden, id(3))
  const agent = channel(21, 'CTO', null)
  const projected = projectCachedRead(channelKeys.all, [human, agent])
  assert.deepEqual(projected, [agent])
  assert(!JSON.stringify(projected).includes(forbidden))
})

test('read scope contains stable identities, while local persistence scope includes entitlements', () => {
  const me = { user: { id: id(3), roleIds: ['member'], superAdmin: false, ...profile },
    context: { organizationId: id(2), projectId: id(1), teamId: id(10) },
    memberships: [{ organizationId: id(2), organizationName: forbidden, role: 'member', projects: [
      { projectId: id(1), projectName: forbidden, teams: [{ teamId: id(10), teamName: forbidden }] },
    ] }],
  } as unknown as MeResponse
  const scope = readCacheScope('https://api.example.test', me)
  assert.match(scope, /^[a-f0-9]{64}$/u)
  assert(!scope.includes(forbidden))
  assert.equal(readCacheScope('https://api.example.test/', { ...me,
    user: { ...me.user, displayName: 'Changed', email: 'changed@example.test' } }), scope)
  assert.equal(readCacheScope('https://api.example.test', { ...me,
    memberships: [{ ...me.memberships![0]!, role: 'admin' }] }), scope)
  assert.notEqual(readCacheScope('https://api.example.test', { ...me,
    context: { ...me.context, teamId: id(99) as never } }), scope)
  const local = { ...me, auth: { providerId: 'local', providerType: 'local-bootstrap' } }
  assert.notEqual(readCacheScopeForSession('https://api.example.test', local),
    readCacheScopeForSession('https://api.example.test', {
      ...local, memberships: [{ ...me.memberships![0]!, role: 'admin' }],
    }))
})

test('board card metadata cannot hydrate a full task or copy body/profile/permission fields', () => {
  const full = { id: id(11), organizationId: id(2), projectId: id(1), boardId: id(9),
    iterationId: null, storyPoints: null, fieldValues: { [id(12)]: { profile } }, externalLink: null,
    agentId: null, parentTaskId: null, type: null, runId: null, status: 'inbox', priority: 'medium',
    dueDate: null, archivedAt: null, title: 'Delivery ticket', purpose: forbidden, detail: forbidden,
    assigneeUserId: id(3), assigneeAgentId: null, assigneeName: forbidden, ownerUserId: id(3),
    ownerName: forbidden, createdByUserId: id(3), labels: [], commentCount: 0, attachmentCount: 0,
    viewerCanEdit: true, createdAt: at, updatedAt: at, columnId: id(13), position: 0 }
  assert(BoardTaskRecordSchema.safeParse(full).success)
  const projected = projectCachedRead(taskKeys.boardCards(id(1), id(9)), {
    tasks: [full], truncated: false, epics: [],
  })
  assert(projected && typeof projected === 'object' && 'tasks' in projected)
  assert(!JSON.stringify(projected).includes(forbidden))
  assert(!JSON.stringify(projected).includes('viewerCanEdit'))
  const [card] = (projected as { tasks: unknown[] }).tasks
  assert.equal(BoardTaskRecordSchema.safeParse(card).success, false, 'full DTO contract remains strict')
  assert.equal(projectCachedRead(taskKeys.forBoard(id(1), id(9)), {
    tasks: [full], truncated: false, epics: [],
  }), undefined, 'the canonical full board response never enters disk persistence')
  const epic = { id: id(14), title: forbidden,
    type: { id: id(15), name: 'Epic', systemNameKey: 'epic', role: 'epic', color: '#8b5cf6', icon: 'epic' },
    status: 'in_progress', archivedAt: null, columnId: id(13), progress: { total: 3, done: 1 } }
  const withEpics = SavedBoardCardsSchema.parse({ tasks: [full], truncated: false,
    epics: [epic, { ...epic, id: full.id }] })
  assert.equal(withEpics.epics[0]!.title, undefined, 'an API display title may contain a purpose excerpt')
  assert.equal(withEpics.epics[1]!.title, full.title, 'only actual card titles can supply saved epic titles')
  assert.deepEqual(withEpics.epics[0]!.progress, epic.progress, 'hierarchy/progress survives without a title')
  assert(!JSON.stringify(withEpics).includes(forbidden))
  assert.deepEqual(SavedBoardCardsSchema.parse(JSON.parse(JSON.stringify(withEpics))), withEpics,
    'a real disk round trip cannot revive the API display title')
})
