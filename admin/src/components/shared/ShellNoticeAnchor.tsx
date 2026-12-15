import { useLayoutEffect, useRef } from 'react'
import { screenBarOwnerFor, useCurrentScreenBar } from '../../navigation/screen-bar'
import { useScreenBarLayerKey } from '../../navigation/ScreenBarLayer'
import { useShellState } from '../../providers/ShellStateContext'

/** Only the visible screen-bar publisher receives the shell's single notice. */
export const ShellNoticeAnchor = ({ owner }: { owner: string }) => {
  const target = useRef<HTMLDivElement>(null)
  const setTarget = useShellState()?.setNoticeTarget
  const layerKey = useScreenBarLayerKey()
  const current = useCurrentScreenBar()
  const selected = layerKey !== null && current.layerKey === layerKey && screenBarOwnerFor(layerKey) === owner
  useLayoutEffect(() => {
    const element = target.current
    if (!selected || !setTarget || !element) return undefined
    setTarget(element)
    return () => setTarget((previous) => previous === element ? null : previous)
  }, [selected, setTarget])
  return setTarget && selected ? <div ref={target} data-shell-notice-anchor /> : null
}
