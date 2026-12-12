import { Image, StyleSheet, Text, View, type TextStyle } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { SvgXml } from 'react-native-svg'
import { useEffect, useState, useSyncExternalStore } from 'react'

import { identityInitials, identityTileRadius } from '../lib/identity-shape'
import {
  type AvatarImageSource,
  lastLoadedNativeAvatar,
  loadNativeAvatar,
  nativeAvatarRefreshGeneration,
  subscribeNativeAvatarRefresh,
} from '../lib/native-avatar-source'

type NativeIdentityAvatarProps = {
  backgroundColor: string
  imageUrl: string | null
  label: string
  size: number
  textColor: string
  /** Initials shown before any picture resolves, and when none exists. */
  initialsFallback?: string
  /**
   * 'tile' (the default) draws the shared rounded square used for a team
   * mark; 'circle' draws a person as a full circle. A team is a rounded
   * square and a person is a circle, matching the circular account button the
   * person's picture sits inside — a tile there left square corners inside the
   * ring.
   */
  shape?: 'tile' | 'circle'
  purpose?: 'person' | 'team' | 'mark'
}

const FALLBACK: AvatarImageSource = { kind: 'fallback' }

/**
 * Revalidates whenever the URL changes or a refresh is requested (an upload in
 * the WebView, or the app returning to the foreground). A refresh of the same
 * URL keeps the current picture on screen until the new one arrives, so it
 * never flashes back to initials — and a failed refresh keeps it too.
 */
const useAvatarImageSource = (imageUrl: string | null, purpose: 'person' | 'team' | 'mark'): AvatarImageSource => {
  const generation = useSyncExternalStore(
    subscribeNativeAvatarRefresh,
    nativeAvatarRefreshGeneration,
  )
  const [loadedSource, setLoadedSource] = useState<{ source: AvatarImageSource; url: string } | null>(null)

  useEffect(() => {
    if (!imageUrl) return undefined
    const controller = new AbortController()
    let active = true
    void loadNativeAvatar(imageUrl, { signal: controller.signal, purpose })
      .then((source) => {
        if (active) setLoadedSource({ source, url: imageUrl })
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return
        setLoadedSource({ source: lastLoadedNativeAvatar(imageUrl) ?? FALLBACK, url: imageUrl })
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [generation, imageUrl, purpose])

  if (!imageUrl) return FALLBACK
  if (loadedSource?.url === imageUrl) return loadedSource.source
  return lastLoadedNativeAvatar(imageUrl) ?? FALLBACK
}

/**
 * The one identity picture in the native chrome — the team mark and the
 * signed-in person alike.
 *
 * The person used to be drawn as a full circle here while the team beside
 * it was a rounded square, and the WebView an inch below drew both as rounded
 * squares. The radius now comes from the shared contract, so the native header
 * and the web app agree.
 */
export const NativeIdentityAvatar = ({
  backgroundColor,
  imageUrl,
  initialsFallback = 'W',
  label,
  size,
  textColor,
  shape = 'tile',
  purpose = 'mark',
}: NativeIdentityAvatarProps): React.JSX.Element => {
  const [failedRasterUrl, setFailedRasterUrl] = useState<string | null>(null)
  const source = useAvatarImageSource(imageUrl, purpose)
  const showRaster = source.kind === 'raster' && source.uri !== failedRasterUrl

  return (
    <View
      style={[
        styles.avatar,
        {
          backgroundColor,
          borderRadius: shape === 'circle' ? size / 2 : identityTileRadius(size),
          height: size,
          width: size,
        },
      ]}
    >
      {source.kind === 'svg' ? (
        <SvgXml height={size} width={size} xml={source.xml} />
      ) : showRaster ? (
        <Image
          accessible={false}
          onError={() => setFailedRasterUrl(source.uri)}
          resizeMode={source.fit}
          source={{ uri: source.uri }}
          style={StyleSheet.absoluteFillObject}
        />
      ) : purpose !== 'person' ? (
        <MaterialIcons accessible={false} color={textColor} name="groups" size={Math.round(size * 0.62)} />
      ) : (
        <Text style={[styles.initial, { color: textColor }]}>
          {identityInitials(label, initialsFallback)}
        </Text>
      )}
    </View>
  )
}

/** Measure the real prefix in the current font, including the user's text scale. */
export function NativeTeamName({ name, width, style }: { name: string; width: number; style: TextStyle }) {
  const letters = Array.from(name)
  const prefix = letters.slice(0, 5).join('') + (letters.length > 5 ? '…' : '')
  const [measured, setMeasured] = useState<{ prefix: string; width: number }>()
  return <>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={styles.measure}>
      <Text style={style} numberOfLines={1} onLayout={event => {
        const measuredWidth = event.nativeEvent.layout.width
        setMeasured(old => old?.prefix === prefix && old.width === measuredWidth
          ? old : { prefix, width: measuredWidth })
      }}>{prefix}</Text>
    </View>
    {measured?.prefix === prefix && measured.width <= width
      ? <Text numberOfLines={1} style={[style, { maxWidth: width }]}>{name}</Text> : null}
  </>
}

const styles = StyleSheet.create({
  measure: { position: 'absolute', opacity: 0, width: 1000, alignItems: 'flex-start' },
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initial: {
    fontSize: 14,
    fontWeight: '700',
  },
})

/**
 * Retained name for the team call sites. The team and the person are
 * the same tile; only the initials fallback differs.
 */
export const NativeTeamAvatar = NativeIdentityAvatar
