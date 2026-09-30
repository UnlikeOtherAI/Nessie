import type { NativeCreationAction } from './native-shell-layout'

type RunScript = (script: string) => void

export const createNativeWebviewActions = (runScript: RunScript, contentGeneration: string | null = null) => ({
  toggleTabMenu: (): void => {
    runScript('window.__nessieToggleTabMenu && window.__nessieToggleTabMenu();')
  },
  closeTransientMenus: (): void => {
    runScript('window.__nessieCloseTransientMenus && window.__nessieCloseTransientMenus();')
  },
  closeSearchOverlay: (): void => {
    runScript("window.dispatchEvent(new Event('nessie:close-search-overlay'));")
  },
  createFromNativeMenu: (action: NativeCreationAction): void => {
    runScript(`window.__nessieCreateFromPhoneMenu && window.__nessieCreateFromPhoneMenu(${JSON.stringify(action)}, ${JSON.stringify(contentGeneration)});`)
  },
  openScreenBarMenu: (layerKey: string, menuId: string | null, itemIds: readonly string[] = []): void => {
    runScript(`window.__nessieScreenBarMenu && window.__nessieScreenBarMenu(${JSON.stringify(layerKey)}, ${
      JSON.stringify(menuId)}, ${JSON.stringify(itemIds)}, ${JSON.stringify(contentGeneration)});`)
  },
  openSearchOverlay: (): void => {
    runScript("window.dispatchEvent(new Event('nessie:open-search-overlay'));")
  },
  // The bar's Back is the screen header's own, not the route resolver's: a
  // Flow that owns its Back returns to an address the registry cannot name.
  runScreenBarBack: (layerKey: string): void => {
    runScript(`window.__nessieScreenBarBack && window.__nessieScreenBarBack(${JSON.stringify(layerKey)}, ${JSON.stringify(contentGeneration)});`)
  },
  // What an action does stays in the web: a submit action's work is in its
  // form, a toggle inverts itself, a link may leave through the shell. The bar
  // sends the id back rather than re-implementing any of that.
  runScreenBarAction: (layerKey: string, id: string, itemId?: string): void => {
    runScript(
      `window.__nessieScreenBarAction && window.__nessieScreenBarAction(${JSON.stringify(layerKey)}, ${JSON.stringify(id)}${
        `, ${itemId === undefined ? 'undefined' : JSON.stringify(itemId)}, ${JSON.stringify(contentGeneration)}`
      });`,
    )
  },
})
