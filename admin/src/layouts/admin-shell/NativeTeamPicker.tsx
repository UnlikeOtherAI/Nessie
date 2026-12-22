import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTeamAvatarUrl } from '../../hooks/useTeamAvatarUrl'
import { useDataUrl } from '../../hooks/useDataUrl'
import type { TeamAvatarSource } from '../../lib/team-avatar'
import type { TeamPicker } from '../../lib/interface/catalogue.generated'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { holdNativeInterfaceForeground } from '../../navigation/native-interface-foreground'

type PickerWindow = Window & {
  __nessieTeamPickerEpoch?: number
  ReactNativeWebView?: { postMessage(message: string): void }
}

type Avatar = { id: string; source: TeamAvatarSource }
type ReceiveImage = (id: string, image: string | null) => void

function ResolvedTeamImage({ avatar, receive }: { avatar: Avatar; receive: ReceiveImage }) {
  const [failed, setFailed] = useState<string>()
  const source = avatar.source
  const url = useTeamAvatarUrl(failed && failed === source.imageUrl
    ? { ...source, imageUrl: undefined, directoryImageFirst: false } : source)
  useEffect(() => {
    if (!url?.startsWith('https://') || !source.imageUrl) return
    const probe = new Image()
    probe.onerror = () => setFailed(source.imageUrl)
    probe.src = url
    return () => { probe.onerror = null }
  }, [source.imageUrl, url])
  const data = useDataUrl(url?.startsWith('blob:') ? url : null)
  const image = url?.startsWith('blob:')
    ? (data && data.length <= 1_500_000 && /^data:image\/[\w.+-]+;base64,.+/.test(data) ? data : null)
    : url
  useEffect(() => { receive(avatar.id, image) }, [avatar.id, image, receive])
  return null
}

/** One open picker belongs to the mounted team directory. Commands resolve against its latest rows. */
export function NativeTeamPicker({ model, avatars, act, close }: {
  model: TeamPicker; avatars: Avatar[]; act: (id: string) => void; close: () => void
}) {
  const [owner] = useState(() => crypto.randomUUID())
  const [scope] = useState(readTeamContentContext)
  const revision = useRef(0)
  const callbacks = useRef({ act, close })
  useLayoutEffect(() => { callbacks.current = { act, close } })
  const [images, setImages] = useState<Record<string, string | null>>({})
  const receiveImage = useCallback<ReceiveImage>((id, image) => {
    setImages(previous => previous[id] === image ? previous : { ...previous, [id]: image })
  }, [])
  const json = JSON.stringify({ ...model, teams: model.teams.map(row => ({
    ...row, image: images[row.id] ?? row.image,
  })) })
  useLayoutEffect(() => {
    const target = window as PickerWindow
    const send = (picker: TeamPicker) => {
      if (target.__nessieTeamPickerEpoch) target.ReactNativeWebView?.postMessage(JSON.stringify({
        type: 'nessie:team-picker', epoch: target.__nessieTeamPickerEpoch, owner,
        revision: ++revision.current, picker,
      }))
    }
    const publish = () => { if (scope.key && isCurrentTeamContent(scope)) send(JSON.parse(json) as TeamPicker) }
    const command = (event: Event) => {
      const detail = (event as CustomEvent).detail
      // Pictures arrive one by one after the rows and each raises the revision. A press on any
      // revision this picker published still names its row, and `act` looks that row up now.
      if (!isCurrentTeamContent(scope) || detail?.owner !== owner || detail.epoch !== target.__nessieTeamPickerEpoch
        || (detail.id !== 'close' && !(detail.revision >= 1 && detail.revision <= revision.current))) return
      if (detail.id === 'close') callbacks.current.close()
      else callbacks.current.act(detail.id)
    }
    publish()
    window.addEventListener('nessie:team-picker-command', command)
    window.addEventListener('nessie:team-picker-ready', publish)
    return () => {
      window.removeEventListener('nessie:team-picker-command', command)
      window.removeEventListener('nessie:team-picker-ready', publish)
    }
  }, [json, owner, scope])
  useLayoutEffect(() => {
    const target = window as PickerWindow
    const release = holdNativeInterfaceForeground()
    const retire = () => {
      target.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:team-picker',
        epoch: target.__nessieTeamPickerEpoch, owner, revision: ++revision.current, picker: null }))
      release()
    }
    const abort = () => { retire(); callbacks.current.close() }
    scope.signal.addEventListener('abort', abort, { once: true })
    return () => { scope.signal.removeEventListener('abort', abort); retire() }
  }, [owner, scope])
  return avatars.map(avatar => <ResolvedTeamImage key={avatar.id} avatar={avatar} receive={receiveImage} />)
}
