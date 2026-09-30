import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from '../../components/shared/PageHeaderActionMenu'
import { currentScreenLayerKey, performScreenBarAction, useCurrentScreenBar } from '../../navigation/screen-bar'
import {
  nativeScreenBarMenuItems, nativeScreenBarMenuRequest, type NativeScreenBarMenuRequest,
} from '../../navigation/native-screen-bar-menu'
import { useTransientMenu } from './TransientMenuContext'

type NativeMenuWindow = Window & {
  __nessieScreenBarMenu?: (
    layerKey: string, menuId: string | null, itemIds?: readonly string[], contentGeneration?: string,
  ) => void
  __nessieCloseScreenBarMenu?: () => boolean
}

/** The native button owns no menu UI; its live web publisher owns this popover. */
type MenuState = NativeScreenBarMenuRequest & { locationKey: string; currentLayer: string | null }

export const NativeScreenBarMenu = () => {
  const { t } = useTranslation('common')
  const location = useLocation()
  const current = useCurrentScreenBar()
  const { close, open, isOpen } = useTransientMenu()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [request, setRequest] = useState<MenuState | null>(null)
  const items = request && request.locationKey === location.key && request.currentLayer === current.layerKey
    ? nativeScreenBarMenuItems(request) : null
  const dismiss = useCallback(() => { close(); setRequest(null) }, [close])

  useLayoutEffect(() => {
    const context = readTeamContentContext()
    const target = window as NativeMenuWindow
    target.__nessieCloseScreenBarMenu = () => { dismiss(); return isOpen }
    target.__nessieScreenBarMenu = (layerKey, menuId, itemIds, generation) => {
      if (generation !== context.generation || !isCurrentTeamContent(context)) return
      const next = nativeScreenBarMenuRequest(layerKey, menuId, itemIds)
      if (!next) return
      if (isOpen && request?.layerKey === layerKey && request.menuId === menuId
        && request.itemIds.length === next.itemIds.length
        && request.itemIds.every((id, index) => id === next.itemIds[index])) { dismiss(); return }
      setRequest({ ...next, locationKey: location.key, currentLayer: currentScreenLayerKey() })
      open()
    }
    return () => { delete target.__nessieScreenBarMenu; delete target.__nessieCloseScreenBarMenu }
  }, [current.layerKey, dismiss, isOpen, location.key, open, request])

  useEffect(() => {
    if (isOpen && !items) close()
  }, [close, isOpen, items])
  useEffect(() => {
    window.addEventListener('resize', dismiss)
    window.addEventListener('orientationchange', dismiss)
    return () => { window.removeEventListener('resize', dismiss); window.removeEventListener('orientationchange', dismiss) }
  }, [dismiss])

  const select = (id: string, itemId?: string) => {
    // Revalidate ownership as well as entries: a retained menu must never call its replacement.
    if (!request || !nativeScreenBarMenuItems(request)) return
    dismiss()
    performScreenBarAction(request.layerKey, id, itemId)
  }
  return <>
    <button aria-hidden="true" className="pointer-events-none fixed right-3 top-0 h-px w-px opacity-0"
      ref={anchorRef} tabIndex={-1} type="button" />
    <PageHeaderActionMenu actions={items ?? []} anchorRef={anchorRef}
      label={request?.menuId !== null && items?.[0] ? items[0].label : t('header.moreActions')}
      onClose={dismiss} onSelect={select} open={isOpen && items !== null} placement="bottom-end" />
  </>
}
