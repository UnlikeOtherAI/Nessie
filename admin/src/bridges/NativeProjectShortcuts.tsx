import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useProjectShortcuts } from '../facades/projects/shortcuts'
import { useAuthedObjectUrl } from '../hooks/useAuthedFile'
import type { ProjectRecord } from '../lib/api-client'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { renderProjectTabIcon } from '../lib/project-icon'
import { readNativeShellInfo } from '../lib/native-shell'
import { useTheme } from '../providers/ThemeProvider'
import { useFocusMode } from '../providers/FocusModeProvider'

const stamp = (project: ProjectRecord) => `${project.avatarAttachmentId}:${project.avatarEmoji}`
const Picture = ({ project, token, onPicture }: {
  project: ProjectRecord; token: string | null
  onPicture: (id: string, stamp: string, image: string | null) => void
}) => {
  const url = useAuthedObjectUrl(project.avatarAttachmentId ?? null, token)
  const { theme, organizationTheme, brand, signInTheme } = useTheme()
  const { focusModeEnabled } = useFocusMode()
  useEffect(() => {
    let cancelled = false
    const emoji = project.avatarEmoji ?? null
    void renderProjectTabIcon(url, emoji).catch(() => renderProjectTabIcon(null, emoji))
      .then(image => { if (!cancelled) onPicture(project.id, stamp(project), image) })
      .catch(() => { if (!cancelled) onPicture(project.id, stamp(project), null) })
    return () => { cancelled = true }
  }, [url, onPicture, project, theme, organizationTheme, brand, signInTheme, focusModeEnabled])
  return null
}

/** The native bar receives bytes, never authenticated or document-local blob URLs. */
export const NativeProjectShortcuts = () => {
  const { projects, token } = useProjectShortcuts()
  const { items } = useSectionFeatures()
  const count = readNativeShellInfo()?.platform === 'android' && items.length <= 6 ? 6 : 4
  const directIds = items.slice(0, count).map(item => item.id)
  const visibleProjects = projects.filter(project => directIds.includes(`project:${project.id}`))
  const { pathname } = useLocation()
  // Only directly visible tabs need native picture bytes. Overflow uses
  // the shared web avatar; it does not need a second native picture read.
  const pictureIds = visibleProjects.map(project => project.id).join('\0')
  const [pictures, setPictures] = useState<Record<string, { stamp: string; image: string | null }>>({})
  const onPicture = useCallback((id: string, stamp: string, image: string | null) => {
    setPictures(current => {
      const active = new Set(pictureIds.split('\0'))
      if (current[id]?.stamp === stamp && current[id]?.image === image
        && Object.keys(current).every(key => active.has(key))) return current
      const kept = Object.fromEntries(Object.entries(current).filter(([key]) => active.has(key)))
      return { ...kept, [id]: { stamp, image } }
    })
  }, [pictureIds])
  useEffect(() => {
    const target = window as Window & { ReactNativeWebView?: { postMessage: (message: string) => void } }
    const bridge = target.ReactNativeWebView
    bridge?.postMessage(JSON.stringify({ type: 'nessie:project-shortcuts', shortcuts: projects.map(project => {
      const path = `/projects/${project.id}`
      return { id: project.id, title: project.name, path,
        image: pictureIds.split('\0').includes(project.id) && pictures[project.id]?.stamp === stamp(project)
          ? pictures[project.id]?.image ?? null : null,
        selected: pathname === path || pathname.startsWith(`${path}/`) }
    }) }))
  }, [pathname, pictureIds, pictures, projects])
  useEffect(() => () => {
    const target = window as Window & { ReactNativeWebView?: { postMessage: (message: string) => void } }
    target.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:project-shortcuts', shortcuts: [] }))
  }, [])
  return <>{visibleProjects.map(project => (
    <Picture key={project.id} project={project} token={token} onPicture={onPicture} />
  ))}</>
}
