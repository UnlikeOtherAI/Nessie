import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import Svg, { ClipPath, Defs, G, Image, Path, Rect, Text } from 'react-native-svg'
import {
  PROJECT_FOLDER_PATH, PROJECT_SHORTCUT_ARROW_PATH, PROJECT_SHORTCUT_ARROW_SIZE,
} from '../../../../admin/src/lib/project-icon-geometry'
import type { AppCore } from './app-core'
import type { ShortcutProject } from './sections'

/**
 * The pictures of the project tabs, drawn here as `renderProjectTabIcon` draws
 * them on the web: the project's picture, its emoji or a folder, with the
 * shortcut arrow. The bar takes bytes only, so each is drawn off screen and
 * handed on as a small PNG.
 */
export type PictureColors = { ink: string; muted: string; surface: string }

type Props = {
  core: AppCore
  projects: readonly ShortcutProject[]
  selected: string
  /** The team in force: its chrome forgets the pictures of the last one. */
  team: string | null
  colors: PictureColors
}

const SIZE = 24
/** iOS counts these in points and draws at the screen's scale; Android counts pixels. Both stay within 96. */
const OUTPUT = Platform.OS === 'ios' ? { width: SIZE, height: SIZE } : { width: SIZE * 3, height: SIZE * 3 }

const dataUrlOf = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('The picture could not be read.'))
  reader.onload = () => resolve(String(reader.result))
  reader.readAsDataURL(blob)
})

type PictureProps = {
  core: AppCore
  project: ShortcutProject
  colors: PictureColors
  onPicture(id: string, image: string): void
}

function Picture({ core, project, colors, onPicture }: PictureProps) {
  const attachment = project.avatarAttachmentId ?? null
  const emoji = project.avatarEmoji ?? null
  const renderKey = `${attachment ?? ''}|${emoji ?? ''}|${colors.ink}|${colors.muted}|${colors.surface}`
  // undefined while the bytes are on their way; null when the project has none or they cannot be read.
  const [bytes, setBytes] = useState<string | null | undefined>(attachment ? undefined : null)
  const [painted, setPainted] = useState(false)
  const [completedKey, setCompletedKey] = useState<string | null>(null)
  const svg = useRef<Svg>(null)

  useEffect(() => {
    if (completedKey === renderKey) return undefined
    let cancelled = false
    setPainted(false)
    setBytes(attachment ? undefined : null)
    if (!attachment) return undefined
    const { request } = core.context()
    request(`/api/attachments/${encodeURIComponent(attachment)}`)
      .then(async response => {
        if (!response.ok) throw new Error(`The project picture answered ${response.status}.`)
        return dataUrlOf(await response.blob())
      })
      .then(read => { if (!cancelled) setBytes(read) })
      .catch((error: unknown) => {
        if (__DEV__) console.warn('[core]', error)
        // Without its picture the project keeps its emoji or the folder, as on the web.
        if (!cancelled) setBytes(null)
      })
    return () => { cancelled = true }
  }, [core, attachment, completedKey, renderKey])

  useEffect(() => {
    if (completedKey === renderKey || bytes === undefined) return undefined
    // Android decodes a picture only once something draws it, so the first drawing asks for it and is
    // thrown away; `onLoad` then draws again.
    const complete = bytes === null || painted
    const frame = requestAnimationFrame(() => svg.current?.toDataURL(base64 => {
      if (!complete) return
      onPicture(project.id, `data:image/png;base64,${base64.replace(/\s/g, '')}`)
      // Drop the full-resolution data URL and unmount the offscreen SVG once the 24x24 PNG is emitted.
      setBytes(null)
      setCompletedKey(renderKey)
    }, OUTPUT))
    return () => cancelAnimationFrame(frame)
  }, [bytes, painted, completedKey, renderKey, project.id, onPicture])

  if (completedKey === renderKey || bytes === undefined) return null
  return (
    <Svg ref={svg} width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <Defs><ClipPath id="tile"><Rect width={SIZE} height={SIZE} rx={7} /></ClipPath></Defs>
      {bytes ? (
        <Image href={bytes} width={SIZE} height={SIZE} preserveAspectRatio="xMidYMid slice" clipPath="url(#tile)"
          onLoad={() => setPainted(true)} />
      ) : emoji ? (
        <Text x={SIZE / 2} y={SIZE / 2 + 7} fontSize={19} textAnchor="middle">{emoji}</Text>
      ) : (
        <Path d={PROJECT_FOLDER_PATH} fill="none" stroke={colors.muted} strokeWidth={1.8} strokeLinecap="round"
          strokeLinejoin="round" />
      )}
      <Rect x={16} y={16} width={8} height={8} rx={2} fill={colors.surface} stroke={colors.muted}
        strokeOpacity={0.4} strokeWidth={0.5} />
      <G transform={`translate(17 17) scale(${PROJECT_SHORTCUT_ARROW_SIZE / 24})`}>
        <Path d={PROJECT_SHORTCUT_ARROW_PATH} fill="none" stroke={colors.ink} strokeWidth={3.5}
          strokeLinecap="round" strokeLinejoin="round" />
      </G>
    </Svg>
  )
}

export function ProjectTabPictures({ core, projects, selected, team, colors }: Props) {
  const [pictures, setPictures] = useState<Readonly<Record<string, string>>>({})
  const onPicture = useCallback((id: string, image: string) => {
    setPictures(current => current[id] === image ? current : { ...current, [id]: image })
  }, [])

  useEffect(() => {
    core.chrome.dispatch({ type: 'nessie:project-shortcuts', shortcuts: projects.map(({ id, name }) => ({
      id, title: name, path: `/projects/${id}`, image: pictures[id] ?? null, selected: selected === `project:${id}`,
    })) })
  }, [core, projects, pictures, selected, team])

  if (projects.length === 0) return null
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={styles.offscreen}>
      {projects.map(project => (
        <Picture key={`${project.id}:${project.avatarAttachmentId ?? ''}:${project.avatarEmoji ?? ''}`} core={core}
          project={project} colors={colors} onPicture={onPicture} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({ offscreen: { position: 'absolute', left: -1000, top: 0, width: SIZE } })
