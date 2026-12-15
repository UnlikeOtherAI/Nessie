import { useEffect, useRef } from 'react'
import { holdNativeChromeSuspended } from '../../navigation/full-bleed-layers'
import { TabNavigationMenu } from './TabNavigationMenu'
import { useTransientMenu } from './TransientMenuContext'

/** The native fifth tab is a trigger for the web's existing section navigation. */
export const NativeTabMenu = () => {
  const anchorRef = useRef<HTMLButtonElement>(null)
  const { close, toggle, isOpen } = useTransientMenu()
  useEffect(() => {
    // The native creation button sits above the WebView in the same corner.
    if (isOpen) return holdNativeChromeSuspended()
    return undefined
  }, [isOpen])
  useEffect(() => {
    const target = window as Window & { __nessieToggleTabMenu?: () => void }
    target.__nessieToggleTabMenu = toggle
    return () => { delete target.__nessieToggleTabMenu }
  }, [toggle])
  return <>
    <button aria-hidden="true" className="pointer-events-none fixed right-3 h-px w-px opacity-0"
      style={{ bottom: 'var(--nessie-native-phone-tabbar-clearance, 88px)' }} ref={anchorRef} tabIndex={-1} type="button" />
    <TabNavigationMenu native anchorRef={anchorRef} open={isOpen} onClose={close} />
  </>
}
