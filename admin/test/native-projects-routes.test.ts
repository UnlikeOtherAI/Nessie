import { describe, expect, it } from 'vitest'

import { NATIVE_PROJECTS_SECTIONS } from '@nessie/screen-bar'
import { buildProjectsMenuModel } from '../src/layouts/admin-shell/projects-menu/buildProjectsMenuModel'
import {
  isNativeProjectsRoute,
  nativeProjectsSectionOf,
  replacesNativeProjectsLocation,
} from '../src/navigation/native-projects-routes'

describe('native-projects-routes', () => {
  const allSections = new Set<string>(NATIVE_PROJECTS_SECTIONS)

  it('resolves Projects, Knowledge, Search, News, and Feedback routes', () => {
    expect(nativeProjectsSectionOf('/projects', false)).toBe('menu')
    expect(nativeProjectsSectionOf('/projects', true)).toBe('directory')
    expect(nativeProjectsSectionOf('/projects/directory', false)).toBe('directory')
    expect(nativeProjectsSectionOf('/projects/proj-1/board?board=b1', false)).toBe('board')
    expect(nativeProjectsSectionOf('/projects/proj-1/backlog', false)).toBe('backlog')
    expect(nativeProjectsSectionOf('/projects/proj-1/insights', false)).toBe('insights')
    expect(nativeProjectsSectionOf('/projects/proj-1/docs', false)).toBe('docs')
    expect(nativeProjectsSectionOf('/projects/proj-1/docs/tables', false)).toBe('tables')
    expect(nativeProjectsSectionOf('/projects/proj-1/dashboards/d1', false)).toBe('dashboard')
    expect(nativeProjectsSectionOf('/projects/proj-1/settings?section=people', false)).toBe('settings')
    expect(nativeProjectsSectionOf('/projects/proj-1/boards/b1/settings?tab=columns', false)).toBe('boardSettings')
    expect(nativeProjectsSectionOf('/knowledge-base/latest', false)).toBe('knowledge')
    expect(nativeProjectsSectionOf('/search?query=test&mode=semantic', false)).toBe('search')
    expect(nativeProjectsSectionOf('/news?tab=news', false)).toBe('news')
    expect(nativeProjectsSectionOf('/feedback', false)).toBe('feedback')
  })

  it('rejects routes not advertised by the shell or carrying unsupported queries', () => {
    expect(isNativeProjectsRoute('/projects/directory', new Set())).toBe(false)
    expect(isNativeProjectsRoute('/projects/directory', new Set(['menu']))).toBe(false)
    expect(isNativeProjectsRoute('/projects/directory', allSections)).toBe(true)
    expect(isNativeProjectsRoute('/projects/proj-1/board?view=invalid', allSections)).toBe(false)
    expect(isNativeProjectsRoute('/projects/proj-1/dashboards/d1/designer', allSections)).toBe(false)
  })

  it('replaces in-place when switching query parameters or tabs within one project', () => {
    expect(replacesNativeProjectsLocation('/projects/p1/board?board=a', '/projects/p1/board?board=b')).toBe(true)
    expect(replacesNativeProjectsLocation('/projects/p1/board', '/projects/p1/backlog')).toBe(true)
    expect(replacesNativeProjectsLocation('/projects/p1/board', '/projects/p2/board')).toBe(false)
  })
})

describe('buildProjectsMenuModel alignment', () => {
  it('assigns a folder leading icon to Browse all projects so menu rows align', () => {
    const model = buildProjectsMenuModel({
      activeBoardParam: null,
      assignedWorkByProjectId: {},
      collapsedBoardProjectIds: new Set(),
      collapsedDashboardProjectIds: new Set(),
      collapsedDocsProjectIds: new Set(),
      currentProjectId: undefined,
      currentSectionId: 'projects',
      expandedProjectIds: new Set(),
      knowledgeByProjectId: {},
      onCreateBoard: () => {},
      onCreateProject: () => {},
      onOpenProjectSettings: () => {},
      onToggleStar: () => {},
      pathname: '/projects',
      picture: 20,
      projectPath: (id) => `/projects/${id}`,
      projects: [],
      projectsState: { status: 'ready' },
      showBoardSelection: false,
      starredProjectIds: new Set(),
      t: ((key: string) => key) as never,
      token: null,
    })
    const projectsGroup = model.groups.find((group) => group.id === 'projects')
    const dirRow = projectsGroup?.items.items.find((item) => item.id === 'directory')
    expect(dirRow && dirRow.kind === 'row' ? dirRow.leading : undefined).toEqual({ icon: 'folder' })
  })
})
