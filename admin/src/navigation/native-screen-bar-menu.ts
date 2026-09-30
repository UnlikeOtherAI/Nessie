import { SHELL_LAYER_KEY, type ScreenBarItem } from '@nessie/screen-bar'
import { currentScreenLayerKey, screenBarFor, screenBarOwnerFor } from './screen-bar'

export type NativeScreenBarMenuRequest = {
  layerKey: string
  owner: string
  menuId: string | null
  itemIds: string[]
}

/** Transport carries ids only; data and handlers always come from the live publisher. */
export const nativeScreenBarMenuRequest = (
  layerKey: string, menuId: string | null, itemIds: readonly string[] = [],
): NativeScreenBarMenuRequest | null => {
  if (typeof layerKey !== 'string' || (menuId !== null && typeof menuId !== 'string')
    || !Array.isArray(itemIds) || !itemIds.every((id) => typeof id === 'string')
    || new Set(itemIds).size !== itemIds.length) return null
  const owner = screenBarOwnerFor(layerKey)
  if (owner === null) return null
  const request = { layerKey, owner, menuId, itemIds: [...itemIds] }
  return nativeScreenBarMenuItems(request) ? request : null
}

export const nativeScreenBarMenuItems = (request: NativeScreenBarMenuRequest): ScreenBarItem[] | null => {
  if ((request.layerKey !== SHELL_LAYER_KEY && request.layerKey !== currentScreenLayerKey())
    || screenBarOwnerFor(request.layerKey) !== request.owner) return null
  const bar = screenBarFor(request.layerKey)?.bar
  if (!bar) return null
  if (request.menuId !== null) {
    const item = bar.items.find((candidate) => candidate.id === request.menuId)
    return item?.kind === 'menu' && !item.disabled ? [item] : null
  }
  const items = request.itemIds.map((id) => bar.items.find((item) => item.id === id))
  if (!items.length || items.some((item) => !item || item.kind === 'account' || item.kind === 'focus')) return null
  return items as ScreenBarItem[]
}
