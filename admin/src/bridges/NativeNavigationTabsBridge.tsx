import { useCallback, useEffect, useState } from 'react'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useNavLabel } from '../navigation/useNavLabel'
import type { NavigationItem } from '../navigation/nav-items'
import { isReactNativeWebView, NATIVE_SHELL_INFO_EVENT } from '../lib/native-shell'
import { useAuthedObjectUrl } from '../hooks/useAuthedFile'
import { renderProjectTabIcon } from '../lib/project-icon'

const pictureKey = (project: NavigationItem['project']): string =>
  JSON.stringify([project?.avatarAttachmentId ?? null, project?.avatarEmoji ?? null])

type IconResult = { picture: string; uri: string }
type ResolveIcon = (id: string, result: IconResult) => void

const ProjectTabIcon = ({ item, onReady }: { item: NavigationItem; onReady: ResolveIcon }) => {
  const { token } = useAuthSession()
  const imageUrl = useAuthedObjectUrl(item.project?.avatarAttachmentId ?? null, token)
  const emoji = item.project?.avatarEmoji ?? null
  const picture = pictureKey(item.project)
  useEffect(() => {
    let cancelled = false
    void renderProjectTabIcon(imageUrl, emoji)
      .catch(() => renderProjectTabIcon(null, emoji))
      .then(uri => { if (!cancelled) onReady(item.id, { picture, uri }) })
      .catch(() => undefined) // A failed icon allocation must not disable navigation.
    return () => { cancelled = true }
  }, [emoji, imageUrl, item.id, onReady, picture])
  return null
}

/** One ordered list and the web-resolved project pictures drive both native tab renderers. */
export const NativeNavigationTabsBridge = () => {
  const { items } = useSectionFeatures()
  const label = useNavLabel()
  const [icons, setIcons] = useState<Record<string, IconResult>>({})
  const onReady = useCallback<ResolveIcon>((id, result) => {
    const allowed = new Set(items.filter(item => item.project).map(item => String(item.id)))
    if (!allowed.has(id)) return
    setIcons(current => {
      const retained = Object.entries(current).filter(([key]) => allowed.has(key))
      if (current[id]?.picture === result.picture && current[id]?.uri === result.uri
        && retained.length === Object.keys(current).length) return current
      return { ...Object.fromEntries(retained), [id]: result }
    })
  }, [items])
  const tabs = items.map(item => {
    const icon = icons[item.id]
    return { id: item.id, path: item.to, title: label(item.id, item.label),
      ...(item.project && icon?.picture === pictureKey(item.project) ? { iconDataUri: icon.uri } : {}) }
  })
  const payload = JSON.stringify({ type: 'nessie:navigation-tabs', tabs })
  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    const publish = () => (window as Window & {
      ReactNativeWebView?: { postMessage: (value: string) => void }
    }).ReactNativeWebView?.postMessage(payload)
    publish()
    window.addEventListener(NATIVE_SHELL_INFO_EVENT, publish)
    return () => window.removeEventListener(NATIVE_SHELL_INFO_EVENT, publish)
  }, [payload])
  return isReactNativeWebView() ? <>{items.filter(item => item.project).map(item =>
    <ProjectTabIcon item={item} key={item.id} onReady={onReady} />)}</> : null
}
