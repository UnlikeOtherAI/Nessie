import { useEffect, useMemo, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { SvgXml } from 'react-native-svg'

import type { ChatRecord } from './conversation-model'
import { string } from './conversation-model'
import type { ChatSession } from './session'
import { chatText } from './strings'
import {
  AGENT_PALETTE,
  contrastingInk,
  decodeSvgDataUri,
  fallbackAgentBackgroundColor,
  getAgentGlyph,
  hidesAgentPortrait,
  initialsForLabel,
  personLabel,
  resolveAgentAvatarPaths,
  resolvePersonAvatarPaths,
  resolveProjectAvatarPaths,
  safeRasterDataUri,
  safeRemoteAvatarUrl,
} from './chat-avatar-model'

export {
  AGENT_PALETTE,
  contrastingInk,
  decodeSvgDataUri,
  fallbackAgentBackgroundColor,
  getAgentGlyph,
  hidesAgentPortrait,
  initialsForLabel,
  personLabel,
  resolveAgentAvatarPaths,
  resolvePersonAvatarPaths,
  resolveProjectAvatarPaths,
  safeRasterDataUri,
  safeRemoteAvatarUrl,
}

type TileSource =
  | { kind: 'raster'; uri: string }
  | { kind: 'svg'; xml: string }

function parseDirectSource(raw?: string): TileSource | undefined {
  if (!raw) return undefined
  const xml = decodeSvgDataUri(raw)
  if (xml) return { kind: 'svg', xml }
  const raster = safeRasterDataUri(raw)
  if (raster) return { kind: 'raster', uri: raster }
  const remote = safeRemoteAvatarUrl(raw)
  return remote ? { kind: 'raster', uri: remote } : undefined
}

export function ChatIdentityTile({
  api,
  palette,
  kind,
  person,
  agent,
  project,
  idOverride,
  directUri,
  viewerId,
  withoutPortrait = false,
  label: fallbackLabel = '',
  size = 34,
  shape = 'tile',
}: {
  api?: Pick<ChatSession, 'avatar' | 'generation' | 'userId'>
  palette: Readonly<Record<string, string>>
  kind: 'person' | 'agent' | 'project'
  person?: ChatRecord
  agent?: ChatRecord
  project?: ChatRecord
  idOverride?: string
  directUri?: string
  viewerId?: string
  withoutPortrait?: boolean
  label?: string
  size?: number
  shape?: 'tile' | 'circle'
}) {
  const effectiveViewer = viewerId ?? api?.userId
  const resolved = useMemo(() => {
    if (kind === 'agent') return resolveAgentAvatarPaths(agent, effectiveViewer, withoutPortrait)
    if (kind === 'project') return resolveProjectAvatarPaths(project)
    return resolvePersonAvatarPaths(person, idOverride)
  }, [agent, effectiveViewer, idOverride, kind, person, project, withoutPortrait])

  const pathKey = resolved.paths.join('|')
  const remoteUrl = resolved.remote ?? ''
  const [loaded, setLoaded] = useState<{ key: string; source: TileSource } | undefined>()
  const [failedUri, setFailedUri] = useState('')
  const loadKey = `${api?.generation ?? ''}|${directUri ?? ''}|${pathKey}|${remoteUrl}`

  useEffect(() => {
    const direct = parseDirectSource(directUri)
    if (direct) {
      setLoaded({ key: loadKey, source: direct })
      return
    }
    let cancelled = false
    const run = async () => {
      if (api) {
        for (const path of resolved.paths) {
          const dataUri = await api.avatar(path)
          if (cancelled) return
          const parsed = parseDirectSource(dataUri)
          if (parsed) {
            setLoaded({ key: loadKey, source: parsed })
            return
          }
        }
      }
      if (remoteUrl && !cancelled) {
        setLoaded({ key: loadKey, source: { kind: 'raster', uri: remoteUrl } })
      } else if (!cancelled) {
        setLoaded(undefined)
      }
    }
    void run()
    return () => { cancelled = true }
  }, [api, directUri, loadKey, remoteUrl, resolved.paths])

  const activeSource = loaded?.key === loadKey ? loaded.source : parseDirectSource(directUri)
  const fallbackBg = resolved.background ?? palette.controlSurface ?? '#E5E7EB'
  const baseInk = palette.text ?? palette.ink ?? '#18181B'
  const ink = contrastingInk(resolved.background, baseInk)
  const radius = shape === 'circle' ? size / 2 : Math.max(6, Math.round(size * 0.24))
  const textLabel = fallbackLabel || (kind === 'person' ? personLabel(person) : '')
  const initials = initialsForLabel(textLabel, kind === 'person' ? 'U' : '')
  const showRaster = activeSource?.kind === 'raster' && activeSource.uri !== failedUri

  return (
    <View
      accessible={false}
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: fallbackBg,
        },
      ]}
    >
      {activeSource?.kind === 'svg' ? (
        <SvgXml width={size} height={size} xml={activeSource.xml} />
      ) : showRaster ? (
        <Image
          accessible={false}
          resizeMode="cover"
          source={{ uri: activeSource.uri }}
          onError={() => setFailedUri(activeSource.uri)}
          style={StyleSheet.absoluteFillObject}
        />
      ) : kind === 'agent' ? (
        <Text style={{ color: ink, fontSize: Math.max(11, Math.round(size * 0.52)) }}>
          {resolved.glyph || '⚡'}
        </Text>
      ) : kind === 'project' ? (
        resolved.glyph ? (
          <Text style={{ color: ink, fontSize: Math.max(11, Math.round(size * 0.56)) }}>
            {resolved.glyph}
          </Text>
        ) : (
          <MaterialIcons name="folder" size={Math.round(size * 0.58)} color={ink} />
        )
      ) : (
        <Text style={[styles.initials, { color: ink, fontSize: Math.max(10, Math.round(size * 0.4)) }]}>
          {initials}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initials: {
    fontWeight: '700',
  },
  badge: {
    borderRadius: 4, borderWidth: StyleSheet.hairlineWidth, fontSize: 11, fontWeight: '600',
    paddingHorizontal: 6, paddingVertical: 1,
  },
})

/** Beside the name of a guest from outside the team, so people know who reads what they write. */
export const GuestBadge = ({ palette }: { palette: Readonly<Record<string, string>> }) => (
  <Text style={[styles.badge, { color: palette.textMuted, borderColor: palette.divider }]}>
    {chatText(palette, 'guest')}
  </Text>
)

export function ChannelRowAvatar({
  api,
  palette,
  channel,
  agent,
  person,
  size = 32,
}: {
  api: Pick<ChatSession, 'avatar' | 'generation' | 'userId'>
  palette: Readonly<Record<string, string>>
  channel?: ChatRecord
  agent?: ChatRecord
  person?: ChatRecord
  size?: number
}) {
  if (agent) {
    return (
      <ChatIdentityTile
        api={api}
        palette={palette}
        kind="agent"
        agent={agent}
        viewerId={api.userId}
        size={size}
      />
    )
  }
  if (person) {
    return (
      <ChatIdentityTile
        api={api}
        palette={palette}
        kind="person"
        person={person}
        size={size}
        shape="circle"
      />
    )
  }
  if (channel && (string(channel.avatarAttachmentId) || string(channel.avatarEmoji))) {
    return (
      <ChatIdentityTile
        api={api}
        palette={palette}
        kind="project"
        project={channel}
        size={Math.min(size, 28)}
      />
    )
  }
  return null
}
