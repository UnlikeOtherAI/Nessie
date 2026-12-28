import { nativeProjectsSections, nativeStackForm } from '../lib/native-shell'
import {
  nativeProjectsQueryAllowed,
  projectsSectionForLayout,
  type NativeProjectsSection,
} from '@nessie/screen-bar'
export {
  NATIVE_PROJECTS_ROUTES,
  NATIVE_PROJECTS_SECTIONS,
  nativeProjectsQueryAllowed,
  type NativeProjectsSection,
} from '@nessie/screen-bar'

export function nativeProjectsSectionOf(
  path: string,
  besideList = nativeStackForm(undefined, 'projects') === 'pad',
): NativeProjectsSection | null {
  return projectsSectionForLayout(path, besideList)
}

/** Whether the installed build draws this address as a native Projects screen. */
export function isNativeProjectsRoute(
  path: string,
  sections: ReadonlySet<string> = nativeProjectsSections(),
): boolean {
  if (sections.size === 0) return false
  const section = nativeProjectsSectionOf(path)
  if (!section || !sections.has(section) || path.includes('#')) return false
  return nativeProjectsQueryAllowed(section, path.split('?')[1] ?? '')
}

/** A native Projects screen switching its own query/tab replaces the current history entry. */
export function replacesNativeProjectsLocation(current: string, target: string): boolean {
  const pathname = current.split(/[?#]/, 1)[0] ?? ''
  const targetPath = target.split(/[?#]/, 1)[0] ?? ''
  const section = nativeProjectsSectionOf(pathname)
  if (!section || target.includes('#')) return false
  if (targetPath === pathname) return nativeProjectsQueryAllowed(section, target.split('?')[1] ?? '')
  // Switching tabs inside one project (overview/board/backlog/insights/docs/dashboards/architecture/settings) replaces.
  const reserved = 'directory(?:/|$)|security(?:/|$)|shared-boards(?:/|$)'
  const tabs = 'board|backlog|insights|docs|dashboards|architecture|settings'
  const projectTab = new RegExp(`^/projects/(?!${reserved})([^/]+)(?:/(${tabs}))?/?$`)
  const fromMatch = projectTab.exec(pathname)
  const toMatch = projectTab.exec(targetPath)
  if (!fromMatch || !toMatch || fromMatch[1] !== toMatch[1]) return false
  const nextSection = nativeProjectsSectionOf(targetPath)
  return Boolean(nextSection && nativeProjectsQueryAllowed(nextSection, target.split('?')[1] ?? ''))
}
