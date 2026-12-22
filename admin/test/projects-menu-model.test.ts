import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'
import { isValidElement, type ReactElement } from 'react'

import i18n from '../src/i18n/i18n.js'
import {
  isSidebarBranch,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import { BoardIcon } from '../src/components/shared/BoardIcon'
import type { BoardRecord } from '../src/facades/boards/hooks'
import {
  buildProjectsMenuModel,
  type ProjectsMenuInput,
} from '../src/layouts/admin-shell/projects-menu/buildProjectsMenuModel'
import {
  projectSectionItems,
  type ProjectSectionItemsInput,
} from '../src/layouts/admin-shell/projects-menu/project-section-items'
import { ProjectSectionsBranch } from '../src/layouts/admin-shell/projects-menu/ProjectSectionsBranch'
import type { ProjectRecord } from '../src/lib/api-client'
import { initializeTestLocalization } from './support/localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// What the Projects menu holds is a function of what the section knows
// (docs/plans/2026-09-28-sidebar-menu-component.md → "What each surface
// sees"), so it is asserted here as data, without drawing it.

before(async () => {
  await initializeTestLocalization()
})

const project = (id: string): ProjectRecord => ({ id, name: `Project ${id}` }) as unknown as ProjectRecord

const board = (id: string, extra: Partial<BoardRecord> = {}): BoardRecord =>
  ({ iconEmoji: null, id, isDefault: false, name: `Board ${id}`, ...extra }) as unknown as BoardRecord

type Calls = Array<[string, ...unknown[]]>

const build = (overrides: Partial<ProjectsMenuInput> = {}, calls: Calls = []): SidebarMenuModel => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildProjectsMenuModel({
    activeBoardParam: null,
    assignedWorkByProjectId: {},
    collapsedBoardProjectIds: new Set(),
    collapsedDashboardProjectIds: new Set(),
    collapsedDocsProjectIds: new Set(),
    currentProjectId: undefined,
    currentSectionId: 'overview',
    expandedProjectIds: new Set(),
    knowledgeByProjectId: {},
    onCreateBoard: record('createBoard'),
    onCreateProject: record('createProject'),
    onOpenProjectSettings: record('settings'),
    onToggleStar: record('star'),
    pathname: '/projects',
    picture: 20,
    projectPath: (projectId) => `/projects/${projectId}`,
    projects: [project('delivery'), project('website'), project('research')],
    projectsState: { status: 'ready' },
    showBoardSelection: false,
    starredProjectIds: new Set(),
    t: i18n.getFixedT('en-GB', 'shell'),
    token: null,
    ...overrides,
  })
}

const group = (model: SidebarMenuModel, id: string): SidebarMenuGroup => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `the menu has no ${id} group`)
  return found
}

test('unresolved projects use the shared loading state; only a successful empty read declares empty', () => {
  const pending = group(build({ projects: [], projectsState: { status: 'loading', label: 'Loading projects…' } }), 'projects')
  assert.equal(pending.items.status, 'loading')
  assert(!pending.items.items?.some((item) => item.id === 'empty'))
  assert(pending.items.items?.some((item) => item.id === 'directory'))
  const empty = group(build({ projects: [], projectsState: { status: 'ready' } }), 'projects')
  assert.equal(empty.items.status, 'ready')
  assert(empty.items.items?.some((item) => item.id === 'empty'))
  const retained = group(build({ projectsState: { status: 'loading', label: 'Loading projects…' } }), 'projects')
  assert(retained.items.items?.some((item) => item.id === 'projects:delivery'))
})

const itemsOf = (held: SidebarMenuGroup['items'] | SidebarMenuRow['children']): SidebarMenuItem[] => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready', 'the list is there to read')
  return held.items
}

const rows = (items: SidebarMenuItem[]): SidebarMenuRow[] =>
  items.filter((item): item is SidebarMenuRow => item.kind === 'row')

const row = (model: SidebarMenuModel, groupId: string, rowId: string): SidebarMenuRow => {
  const found = rows(itemsOf(group(model, groupId).items)).find((candidate) => candidate.id === rowId)
  assert.ok(found, `${groupId} has no row ${rowId}`)
  return found
}

const element = (node: unknown): ReactElement<Record<string, unknown>> => {
  assert.ok(isValidElement(node), 'a drawn thing was expected')
  return node as ReactElement<Record<string, unknown>>
}

test('Starred is listed above Projects, and only when a project is starred', () => {
  assert.deepEqual(build().groups.map((held) => held.id), ['projects', 'archived-projects'])

  const model = build({ starredProjectIds: new Set(['research']) })
  assert.deepEqual(model.groups.map((held) => held.id), ['starred', 'projects', 'archived-projects'])
  assert.deepEqual(model.groups.map((held) => held.domId), ['projects-nav-starred', 'projects-nav-projects', undefined])
  assert.deepEqual(group(model, 'starred').header, { icon: 'star', label: 'Starred' })
  // The menu already names Projects; the active list needs no second title.
  assert.equal(group(model, 'projects').header, undefined)
  assert.equal(group(model, 'projects').separated, undefined)
  assert.equal(model.id, 'projects')
  assert.equal(model.frame, 'aside')
})

test('starring promotes a project out of the list rather than copying it', () => {
  const model = build({ starredProjectIds: new Set(['research']) })

  assert.deepEqual(rows(itemsOf(group(model, 'starred').items)).map((held) => held.id), ['starred:research'])
  assert.deepEqual(
    rows(itemsOf(group(model, 'projects').items)).map((held) => held.id),
    ['projects:delivery', 'projects:website', 'directory', 'new-project'],
  )
})

test('the directory follows the projects, and New project closes the list', () => {
  const held = row(build(), 'projects', 'directory')

  assert.equal(held.label, 'Browse all projects')
  assert.equal(held.to, '/projects/directory')
  assert.equal(held.tone, 'quiet')
  assert.equal(held.selection, undefined)
  assert.equal(row(build({ pathname: '/projects/directory' }), 'projects', 'directory').selection, 'current')
  // With every project starred there is nothing left to list, and nothing to say.
  const allStarred = build({ starredProjectIds: new Set(['delivery', 'website', 'research']) })
  assert.deepEqual(itemsOf(group(allStarred, 'projects').items).map((item) => item.id), ['directory', 'new-project'])
})

test('a team with no projects says so, and still offers the directory and a new project', () => {
  const calls: Calls = []
  const model = build({ projects: [] }, calls)
  const items = itemsOf(group(model, 'projects').items)

  assert.deepEqual(items.map((item) => item.kind), ['note', 'row', 'row'])
  assert.equal(items[0]?.kind === 'note' && items[0].text, 'There are no projects in this team yet.')
  const add = row(model, 'projects', 'new-project')
  assert.deepEqual([add.leading, add.label, add.tone, add.to], [{ icon: 'plus' }, 'New project', 'quiet', undefined])
  add.onSelect?.({} as never)
  // Told it was pressed, not handed the press.
  assert.deepEqual(calls, [['createProject']])
})

test('a project is its picture, its name, a chevron, a star and a menu', () => {
  const calls: Calls = []
  const held = row(build({ picture: 22 }, calls), 'projects', 'projects:delivery')

  assert.equal(held.label, 'Project delivery')
  assert.equal(held.emphasis, 'strong')
  assert.equal(element(held.leading).props.size, 22)
  assert.equal(held.to, '/projects/delivery')
  assert.equal(held.prewarm, '/projects/delivery')
  // A link, as it has always been: a project's row is an address.
  assert.equal(held.onSelect, undefined)
  assert.deepEqual(held.expansion, {
    id: 'project:delivery',
    labels: { collapse: 'Collapse Project delivery sections', expand: 'Expand Project delivery sections' },
    mode: 'toggle',
    // Closed until asked for, or until the reader lands inside it.
    startsExpanded: false,
  })
  assert.equal(held.childrenDomId, 'projects-nav-projects-delivery-sections')
  assert.deepEqual([held.star?.starred, held.star?.label], [false, 'Add Project delivery to Starred'])
  held.star?.onToggle()
  assert.deepEqual(calls, [['star', 'project', 'delivery']])
})

test('a phone opens a project on its board', () => {
  const held = row(
    build({ projectPath: (projectId) => `/projects/${projectId}/board` }),
    'projects',
    'projects:delivery',
  )

  assert.equal(held.to, '/projects/delivery/board')
  assert.equal(held.prewarm, '/projects/delivery/board')
})

test('an active project offers Settings followed by Archive project', () => {
  const calls: Calls = []
  const model = build({ currentProjectId: 'delivery' }, calls)
  const inside = row(model, 'projects', 'projects:delivery').menu
  const outside = row(model, 'projects', 'projects:website').menu

  assert.equal(inside?.label, 'Project actions for Project delivery')
  // Editing a project and deleting it are Settings › General's: nothing
  // destructive sits beside opening a project.
  assert.deepEqual(inside?.items.map((item) => [item.id, item.icon, item.label]), [
    ['settings', 'settings', 'Project settings'],
    ['archive', 'archive', 'Archive project'],
  ])
  inside?.items[0]?.onPress()
  outside?.items[0]?.onPress()
  // From inside the project Settings is a tab of it; from outside, a push.
  assert.deepEqual(calls, [['settings', 'delivery', true], ['settings', 'website', false]])
})

test('a project is the row itself on its overview or closed, and the softer parent over a section', () => {
  const at = (overrides: Partial<ProjectsMenuInput>) =>
    row(build({ currentProjectId: 'delivery', ...overrides }), 'projects', 'projects:delivery').selection

  assert.equal(at({ currentSectionId: 'overview', expandedProjectIds: new Set(['delivery']) }), 'current')
  assert.equal(at({ currentSectionId: 'board', expandedProjectIds: new Set(['delivery']) }), 'ancestor')
  assert.equal(at({ currentSectionId: 'board' }), 'current')
  assert.equal(at({ currentProjectId: 'website', currentSectionId: 'board' }), undefined)
})

test('a project’s sections load when it is opened, with what the section knows of it', () => {
  const held = row(build({
    activeBoardParam: 'sprint',
    assignedWorkByProjectId: { delivery: 4 },
    collapsedBoardProjectIds: new Set(['delivery']),
    collapsedDocsProjectIds: new Set(['delivery']),
    currentProjectId: 'delivery',
    currentSectionId: 'board',
    knowledgeByProjectId: { delivery: 1 },
    showBoardSelection: true,
    starredProjectIds: new Set(['delivery']),
  }), 'starred', 'starred:delivery')

  assert.ok(held.children && isSidebarBranch(held.children))
  assert.equal(held.children.adapter, ProjectSectionsBranch)
  const { onCreateBoard, ...params } = held.children.params as Record<string, unknown>
  assert.equal(typeof onCreateBoard, 'function')
  assert.deepEqual(params, {
    activeBoardParam: 'sprint',
    activeDashboardId: undefined,
    dashboardsExpanded: true,
    assignedWorkCount: 4,
    boardsExpanded: false,
    currentProjectId: 'delivery',
    currentSectionId: 'board',
    documentsExpanded: false,
    knowledgeCount: 1,
    listId: 'starred',
    projectId: 'delivery',
    showBoardSelection: true,
  })
  assert.equal(held.childrenDomId, 'projects-nav-starred-delivery-sections')
})

// ─── A project's sections ───────────────────────────────────────────────────

const sections = (overrides: Partial<ProjectSectionItemsInput> = {}, calls: Calls = []): SidebarMenuRow[] =>
  rows(projectSectionItems({
    activeBoardParam: null,
    assignedWorkCount: 0,
    boards: [board('main', { isDefault: true }), board('sprint', { iconEmoji: '🏃' })],
    boardsExpanded: true,
    dashboardsExpanded: true,
    boardsState: 'ready',
    canModifyProject: true,
    currentProjectId: 'delivery',
    currentSectionId: 'overview',
    documentsExpanded: true,
    knowledgeCount: 0,
    listId: 'projects',
    onCreateBoard: (projectId) => { calls.push(['createBoard', projectId]) },
    onRetryBoards: () => { calls.push(['retry']) },
    projectId: 'delivery',
    showBoardSelection: false,
    t: { projects: i18n.getFixedT('en-GB', 'projects'), shell: i18n.getFixedT('en-GB', 'shell') },
    ...overrides,
  }))

const section = (held: SidebarMenuRow[], name: string): SidebarMenuRow => {
  const found = held.find((candidate) => candidate.id === `projects:delivery:${name}`)
  assert.ok(found, `the project has no ${name} row`)
  return found
}

test('every section is a row with a mark, and Backlog and Insights belong to every project', () => {
  assert.deepEqual(
    sections().map((held) => [held.label, held.leading, held.to]),
    [
      ['Overview', { icon: 'gauge' }, '/projects/delivery'],
      ['Boards', { icon: 'columns' }, '/projects/delivery/board'],
      ['Docs', { icon: 'book' }, '/projects/delivery/docs'],
      ['Dashboards', { icon: 'pieChart' }, '/projects/delivery/dashboards'],
      ['Settings', { icon: 'settings' }, '/projects/delivery/settings'],
    ],
  )
  assert.deepEqual(
    sections({ boards: [board('main', { isDefault: true })] })
      .map((held) => held.label),
    ['Overview', 'Boards', 'Docs', 'Dashboards', 'Settings'],
  )
})

test('what is waiting on the reader is said against Boards and Docs', () => {
  const held = sections({ assignedWorkCount: 4, knowledgeCount: 1 })

  assert.equal(section(held, 'board').label, 'Boards (4)')
  assert.equal(section(held, 'docs').label, 'Docs (1)')
  assert.equal(section(held, 'overview').label, 'Overview')
})

test('a section switch inside the project on screen replaces; arriving from outside pushes', () => {
  for (const held of sections()) assert.equal(held.replace, true, held.label)
  for (const held of sections({ currentProjectId: 'website' })) assert.equal(held.replace, false, held.label)
  for (const held of sections()) assert.equal(held.prewarm, held.to, held.label)
})

test('the section on screen is the current row, in the project on screen only', () => {
  assert.equal(section(sections({ currentSectionId: 'docs' }), 'docs').selection, 'current')
  assert.equal(section(sections({ currentSectionId: 'docs' }), 'overview').selection, undefined)
  assert.equal(
    section(sections({ currentProjectId: 'website', currentSectionId: 'docs' }), 'docs').selection,
    undefined,
  )
})

test('the boards are rows under Boards, open until the reader closes them', () => {
  const boards = section(sections(), 'board')

  assert.deepEqual(boards.expansion, {
    id: 'boards:delivery',
    labels: { collapse: 'Collapse boards', expand: 'Expand boards' },
    mode: 'toggle',
    startsExpanded: true,
  })
  assert.equal(boards.childrenDomId, 'projects-nav-projects-delivery-boards')
  const listed = rows(itemsOf(boards.children))
  assert.deepEqual(listed.map((held) => [held.label, held.to]), [
    // The default drops `?board=`, as `useTabParam` does.
    ['Board main', '/projects/delivery/board'],
    ['Board sprint', '/projects/delivery/board?board=sprint'],
  ])
  // A board wears its own icon everywhere it is listed.
  for (const [index, emoji] of [[0, null], [1, '🏃']] as const) {
    const drawn = element(listed[index]?.leading)
    assert.equal(drawn.type, BoardIcon)
    assert.equal(drawn.props.iconEmoji, emoji)
  }
})

test('the board on screen is current and Boards its softer parent', () => {
  const on = (overrides: Partial<ProjectSectionItemsInput>) =>
    section(sections({ currentSectionId: 'board', showBoardSelection: true, ...overrides }), 'board')
  const selected = (held: SidebarMenuRow) =>
    rows(itemsOf(held.children)).map((listed) => listed.selection)

  assert.equal(on({}).selection, 'ancestor')
  // An absent or unknown `?board=` is the project's default board.
  assert.deepEqual(selected(on({})), ['current', undefined])
  assert.deepEqual(selected(on({ activeBoardParam: 'gone' })), ['current', undefined])
  assert.deepEqual(selected(on({ activeBoardParam: 'sprint' })), [undefined, 'current'])
  // Closed, or with nothing under it, Boards is the row itself.
  assert.equal(on({ boardsExpanded: false }).selection, 'current')
  assert.equal(on({ boards: [] }).selection, 'current')
  // A settings path highlights no working board.
  assert.deepEqual(selected(on({ currentSectionId: 'settings', showBoardSelection: false })), [undefined, undefined])
})

test('New board is offered only to somebody whose press the server would not refuse', () => {
  const calls: Calls = []
  const offered = section(sections({}, calls), 'board').actions

  assert.deepEqual(offered?.map((action) => [action.icon, action.label]), [['plus', 'New board']])
  offered?.[0]?.onPress()
  assert.deepEqual(calls, [['createBoard', 'delivery']])
  assert.equal(section(sections({ canModifyProject: false }), 'board').actions, undefined)
})

test('the boards say when they are loading, when they failed and when there are none', () => {
  const calls: Calls = []
  const held = (overrides: Partial<ProjectSectionItemsInput>) =>
    section(sections({ boards: [], ...overrides }, calls), 'board').children

  assert.deepEqual(held({ boardsState: 'loading' }), { label: 'Loading boards…', status: 'loading' })
  const failed = held({ boardsState: 'failed' })
  assert.ok(failed && !isSidebarBranch(failed) && failed.status === 'error')
  assert.deepEqual([failed.message, failed.retryLabel], ['Could not load boards.', 'Retry'])
  failed.onRetry()
  assert.deepEqual(calls, [['retry']])
  const empty = itemsOf(held({ boardsState: 'ready' }))
  assert.deepEqual(empty.map((item) => item.kind === 'note' && [item.text, item.tone]), [
    ['There are no boards yet.', 'quiet'],
  ])
  // A failed refresh keeps the boards it already has.
  const stale = section(sections({ boardsState: 'failed' }), 'board').children
  assert.deepEqual(rows(itemsOf(stale)).map((listed) => listed.label), ['Board main', 'Board sprint'])
})

// ─── A project's documents, under Docs ─────────────────────────────────────

const DOCUMENTS = {
  children: {
    items: [{ id: 'page:contracts', kind: 'row' as const, label: 'Contracts', onSelect: () => {} }],
    status: 'ready' as const,
  },
  holdsSelection: false,
}

test('Docs is a plain row until its tab publishes the project’s documents in Tree view', () => {
  const plain = section(sections({ currentSectionId: 'docs' }), 'docs')
  assert.equal(plain.children, undefined)
  assert.equal(plain.expansion, undefined)
  assert.equal(plain.to, '/projects/delivery/docs')

  const held = section(sections({ currentSectionId: 'docs', documents: DOCUMENTS }), 'docs')
  assert.equal(held.children, DOCUMENTS.children)
  assert.equal(held.childrenDomId, 'projects-nav-projects-delivery-docs')
  assert.deepEqual(held.expansion, {
    id: 'docs:delivery',
    labels: { collapse: 'Collapse documents', expand: 'Expand documents' },
    mode: 'toggle',
    startsExpanded: true,
  })
  // Still the tab's own link, with its count.
  assert.equal(held.to, '/projects/delivery/docs')
  assert.equal(section(sections({ documents: DOCUMENTS, knowledgeCount: 2 }), 'docs').label, 'Docs (2)')
})

test('Docs is the softer parent while one of its documents is on screen, and only while open', () => {
  const at = (overrides: Partial<ProjectSectionItemsInput>) =>
    section(sections({ currentSectionId: 'docs', ...overrides }), 'docs').selection
  const holding = { ...DOCUMENTS, holdsSelection: true }

  assert.equal(at({ documents: DOCUMENTS }), 'current')
  assert.equal(at({ documents: holding }), 'ancestor')
  assert.equal(at({ documents: holding, documentsExpanded: false }), 'current')
  assert.equal(at({ currentSectionId: 'board', documents: holding }), undefined)
})


test('archived projects leave the active and starred lists, remain browseable, and offer Restore', () => {
  const calls: Calls = []
  const model = build({ projects: [project('active'), { ...project('archive'), archivedAt: '2026-11-06T10:00:00Z' }],
    starredProjectIds: new Set(['archive']), onRestoreProject: (id) => { calls.push(['restore', id]) } }, calls)
  assert.equal(model.groups.some((held) => held.id === 'starred'), false)
  assert.equal(group(model, 'archived-projects').header?.startsCollapsed, true)
  assert.deepEqual(rows(itemsOf(group(model, 'projects').items)).map((held) => held.id),
    ['projects:active', 'directory', 'new-project'])
  const archived = row(model, 'archived-projects', 'projects:archive')
  assert.equal(archived.to, '/projects/archive')
  assert.equal(archived.tone, 'quiet')
  assert.equal(archived.star, undefined)
  assert.ok(archived.menu && 'items' in archived.menu)
  assert.deepEqual(archived.menu.items.map((item) => item.id), ['restore'])
  archived.menu.items[0].onPress()
  assert.deepEqual(calls, [['restore', 'archive']])
})


test('Dashboards expands into the selected project and marks its detail as a child', () => {
  const dashboardRow = (expanded: boolean, activeDashboardId?: string) =>
    sections({ currentSectionId: 'dashboards', dashboardsExpanded: expanded, activeDashboardId })
      .find(item => item.id === 'projects:delivery:dashboards')!
  const list = dashboardRow(true)
  assert.equal(list.selection, 'current')
  assert.equal(list.expansion?.id, 'dashboards:delivery')
  assert.ok(list.children && isSidebarBranch(list.children))
  assert.deepEqual(list.children.params, { projectId: 'delivery' })
  assert.equal(dashboardRow(true, 'weekly').selection, 'ancestor')
  assert.equal(dashboardRow(false, 'weekly').selection, 'current')
})

test('a security project is listed with the others, under the warning triangle', () => {
  const securityProjects = { locked: false, projects: [{ id: 'payments', name: 'Payments service' }] }
  const model = build({ pathname: '/projects/security/payments/findings/order-lookup', securityProjects })
  assert.deepEqual(rows(itemsOf(group(model, 'projects').items)).map((held) => held.id),
    ['projects:delivery', 'projects:website', 'projects:research', 'security:payments', 'directory', 'new-project'])
  const open = row(model, 'projects', 'security:payments')
  assert.equal(open.to, '/projects/security/payments')
  assert.equal(open.selection, 'current')
  assert.equal(element(open.leading).props.security, true)
  // Open to the reader: nothing marks it closed.
  assert.equal(open.trailing, undefined)
  // Somebody whose identity is not verified sees that it exists, and that it is closed to them.
  const closed = row(build({ securityProjects: { ...securityProjects, locked: true } }), 'projects', 'security:payments')
  assert.equal(element(closed.trailing).props.name, 'lock')
  assert.equal(closed.selection, undefined)
  // With a security project in the list, the list is not empty.
  const only = group(build({ projects: [], securityProjects }), 'projects')
  assert(!itemsOf(only.items).some((item) => item.id === 'empty'))
})

test('a project shared with other teams wears their pictures after its name; one nobody shares has neither', () => {
  const sharedTeams = [{ externalTeamId: 'erp-team', avatarImageUrl: null }]
  const model = build({
    projects: [{ ...project('shared'), sharedTeams } as unknown as ProjectRecord, project('alone')],
    projectsState: { status: 'ready' },
  })
  const shared = row(model, 'projects', 'projects:shared')
  assert.deepEqual(element(shared.labelSuffix).props.teams, sharedTeams)
  // A phone's native list has no pictures to draw, so the row says it in words too.
  assert.equal(shared.accessories?.[0]?.icon, 'team')
  assert.ok(shared.accessories?.[0]?.label)
  const alone = row(model, 'projects', 'projects:alone')
  assert.equal(alone.labelSuffix, undefined)
  assert.equal(alone.accessories, undefined)
})
