import { describe, expect, it } from 'vitest'

import {
  isNativeProjectsRoute,
  nativeProjectsSectionOf,
  replacesNativeProjectsLocation,
} from '../src/navigation/native-projects-routes'
import { NATIVE_PROJECTS_SECTIONS } from '@nessie/screen-bar'
import { buildProjectsMenuModel } from '../src/layouts/admin-shell/projects-menu/buildProjectsMenuModel'

describe('native-projects-routes', () => {
  const allSections = [...NATIVE_PROJECTS_SECTIONS]

  it('resolves Projects, Knowledge, Search, News, and Feedback routes', () => {
    expect(nativeProjectsSectionOf('/projects', allSections)).toBe('menu')
    expect(nativeProjectsSectionOf('/projects', allSections, true)).toBe('directory')
    expect(nativeProjectsSectionOf('/projects/directory', allSections)).toBe('directory')
    expect(nativeProjectsSectionOf('/projects/proj-1/board?board=b1', allSections)).toBe('board')
    expect(nativeProjectsSectionOf('/projects/proj-1/backlog', allSections)).toBe('backlog')
    expect(nativeProjectsSectionOf('/projects/proj-1/insights', allSections)).toBe('insights')
    expect(nativeProjectsSectionOf('/projects/proj-1/docs', allSections)).toBe('docs')
    expect(nativeProjectsSectionOf('/projects/proj-1/docs/tables', allSections)).toBe('tables')
    expect(nativeProjectsSectionOf('/projects/proj-1/dashboards/d1', allSections)).toBe('dashboard')
    expect(nativeProjectsSectionOf('/projects/proj-1/settings?section=people', allSections)).toBe('settings')
    expect(nativeProjectsSectionOf('/projects/proj-1/boards/b1/settings?tab=columns', allSections)).toBe('boardSettings')
    expect(nativeProjectsSectionOf('/knowledge-base/latest', allSections)).toBe('knowledge')
    expect(nativeProjectsSectionOf('/search?query=test&mode=semantic', allSections)).toBe('search')
    expect(nativeProjectsSectionOf('/news?tab=news', allSections)).toBe('news')
    expect(nativeProjectsSectionOf('/feedback', allSections)).toBe('feedback')
  })

  it('rejects routes not advertised by the shell or carrying unsupported queries', () => {
    expect(isNativeProjectsRoute('/projects/directory', [])).toBe(false)
    expect(isNativeProjectsRoute('/projects/directory', ['menu'])).toBe(false)
    expect(isNativeProjectsRoute('/projects/directory', allSections)).toBe(true)
    expect(isNativeProjectsRoute('/projects/proj-1/board?view=invalid', allSections)).toBe(false)
    expect(isNativeProjectsRoute('/projects/proj-1/dashboards/d1/designer', allSections)).toBe(false)
  })

  it('replaces in-place when switching query parameters on the same native route', () => {
    expect(replacesNativeProjectsLocation('/projects/p1/board?board=a', '/projects/p1/board?board=b', allSections)).toBe(true)
    expect(replacesNativeProjectsLocation('/projects/p1/board', '/projects/p1/backlog', allSections)).toBe(false)
  })
})

describe('buildProjectsMenuModel alignment', () => {
  it('assigns a folder leading icon to Browse all projects so menu rows align', () => {
    const model = buildProjectsMenuModel({
      activeId: null,
      archivedOpen: false,
      archivedProjects: [],
      boardsByProject: {},
      canCreateProject: true,
      dashboardsByProject: {},
      expandedBoards: {},
      expandedChannels: {},
      expandedDashboards: {},
      expandedDocs: {},
      expandedProjects: {},
      loading: false,
      loadingError: false,
      onCreateProject: () => {},
      onOpenRoute: () => {},
      onRetry: () => {},
      onToggleArchived: () => {},
      onToggleBoards: () => {},
      onToggleChannels: () => {},
      onToggleDashboards: () => {},
      onToggleDocs: () => {},
      onToggleProject: () => {},
      projects: [],
      t: (key: string) => key,
    } as never)
    const dirRow = model.sections.flatMap((s) => s.rows).find((r) => r.id === 'directory')
    expect(dirRow?.leading).toEqual({ icon: 'folder' })
  })
})
