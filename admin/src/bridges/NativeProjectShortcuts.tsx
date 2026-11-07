import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useProjectShortcuts } from '../facades/projects/shortcuts'
import { useAuthedObjectUrl } from '../hooks/useAuthedFile'
import { useDataUrl } from '../hooks/useDataUrl'
import type { ProjectRecord } from '../lib/api-client'

const stamp = (project: ProjectRecord) => `${project.avatarAttachmentId}:${project.avatarEmoji}`
const emojiImage = (emoji: string | null | undefined): string | null => {
  if (!emoji) return null
  const canvas = document.createElement('canvas')
  canvas.width = 72; canvas.height = 72
  const context = canvas.getContext('2d')
  if (!context) return null
  context.font = '56px system-ui'
  context.textAlign = 'center'; context.textBaseline = 'middle'
  context.fillText(emoji, 36, 38)
  return canvas.toDataURL('image/png')
}

const Picture = ({ project, token, onPicture }: {
  project: ProjectRecord; token: string | null
  onPicture: (id: string, stamp: string, image: string | null) => void
}) => {
  const url = useAuthedObjectUrl(project.avatarAttachmentId ?? null, token)
  const image = useDataUrl(url)
  useEffect(() => {
    const fallback = emojiImage(project.avatarEmoji)
    onPicture(project.id, stamp(project), fallback)
    if (!image) return
    let cancelled = false
    const bitmap = new Image()
    bitmap.onload = () => {
      if (cancelled) return
      const canvas = document.createElement('canvas')
      canvas.width = 72; canvas.height = 72
      const context = canvas.getContext('2d')
      if (!context) return
      const scale = Math.max(72 / bitmap.naturalWidth, 72 / bitmap.naturalHeight)
      const width = bitmap.naturalWidth * scale; const height = bitmap.naturalHeight * scale
      context.drawImage(bitmap, (72 - width) / 2, (72 - height) / 2, width, height)
      onPicture(project.id, stamp(project), canvas.toDataURL('image/png'))
    }
    bitmap.src = image
    return () => { cancelled = true }
  }, [image, onPicture, project])
  return null
}

/** The native bar receives bytes, never authenticated or document-local blob URLs. */
export const NativeProjectShortcuts = () => {
  const { projects, token } = useProjectShortcuts()
  const { pathname } = useLocation()
  // Both native phone bars have two project slots before More. Overflow uses
  // the shared web avatar; it does not need a second native picture read.
  const pictureIds = projects.slice(0, 2).map(project => project.id).join('\0')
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
    bridge?.postMessage(JSON.stringify({ type: 'nessie:project-shortcuts', shortcuts: projects.map((project, index) => {
      const path = `/projects/${project.id}`
      return { id: project.id, title: project.name, path,
        image: index < 2 && pictures[project.id]?.stamp === stamp(project) ? pictures[project.id]?.image ?? null : null,
        selected: pathname === path || pathname.startsWith(`${path}/`) }
    }) }))
  }, [pathname, pictures, projects])
  useEffect(() => () => {
    const target = window as Window & { ReactNativeWebView?: { postMessage: (message: string) => void } }
    target.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:project-shortcuts', shortcuts: [] }))
  }, [])
  return <>{projects.slice(0, 2).map(project => (
    <Picture key={project.id} project={project} token={token} onPicture={onPicture} />
  ))}</>
}
