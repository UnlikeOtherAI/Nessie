import type { NativeCreationAction } from './native-shell-layout'

type RunScript = (script: string) => void

/** Call what the page installs with its shell, as soon as a page that has only just started has it. */
const onceInstalled = (name: string, argument: string): string =>
  `(()=>{let left=100;const call=()=>{const f=window.${name};if(f)f(${JSON.stringify(argument)});`
  + 'else if(left-->0)setTimeout(call,100)};call()})()'

export const createNativeWebviewActions = (runScript: RunScript) => ({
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
    runScript(`window.__nessieCreateFromPhoneMenu && window.__nessieCreateFromPhoneMenu(${JSON.stringify(action)});`)
  },
  /** The same for a page that was still loading when it was chosen; `channel:<project>` is a project's channel. */
  createInStartedPage: (value: string): void => {
    const project = value.startsWith('channel:') ? value.slice('channel:'.length) : ''
    runScript(project ? onceInstalled('__nessieCreateChannelForProject', project)
      : onceInstalled('__nessieCreateFromPhoneMenu', value))
  },
  openScreenBarMenu: (layerKey: string, menuId: string | null, itemIds: readonly string[] = []): void => {
    runScript(`window.__nessieScreenBarMenu && window.__nessieScreenBarMenu(${JSON.stringify(layerKey)}, ${
      JSON.stringify(menuId)}, ${JSON.stringify(itemIds)});`)
  },
  openSearchOverlay: (): void => {
    runScript("window.dispatchEvent(new Event('nessie:open-search-overlay'));")
  },
  // The bar's Back is the screen header's own, not the route resolver's: a
  // Flow that owns its Back returns to an address the registry cannot name.
  runScreenBarBack: (layerKey: string): void => {
    runScript(`window.__nessieScreenBarBack && window.__nessieScreenBarBack(${JSON.stringify(layerKey)});`)
  },
  // What an action does stays in the web: a submit action's work is in its
  // form, a toggle inverts itself, a link may leave through the shell. The bar
  // sends the id back rather than re-implementing any of that.
  runScreenBarAction: (layerKey: string, id: string, itemId?: string): void => {
    runScript(
      `window.__nessieScreenBarAction && window.__nessieScreenBarAction(${JSON.stringify(layerKey)}, ${JSON.stringify(id)}${
        itemId === undefined ? '' : `, ${JSON.stringify(itemId)}`
      });`,
    )
  },
})
