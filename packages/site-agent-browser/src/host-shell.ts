import { siteAgentPresentation } from './presentation.js'

/** Intrinsic widget geometry and a closed shadow root keep a drop-in host independent of host CSS. */
export const createSiteAgentShell = (document: Document, options: {
  mount?: HTMLElement; launcher?: boolean; assistantName?: string; onOpen: () => void; onClose: () => void
}) => {
  const presentation = siteAgentPresentation(options.assistantName,
    document.documentElement.lang || document.defaultView?.navigator.language || 'en')
  const owner = document.createElement('div')
  owner.setAttribute('data-nessie-site-agent-ignore', '')
  owner.setAttribute('data-nessie-embed-host', '')
  owner.tabIndex = 0
  owner.setAttribute('role', 'group')
  owner.setAttribute('aria-label', presentation.title)
  owner.style.cssText = 'container-type:normal;' + (options.mount ? 'display:block;width:100%;height:100%;min-height:0'
    : 'position:fixed;right:20px;bottom:20px;z-index:2147483000;font:14px/1.5 system-ui,sans-serif')
  const shadow = owner.attachShadow({ mode: 'closed', delegatesFocus: true })
  const style = document.createElement('style')
  style.textContent = `:host{color-scheme:light}*{box-sizing:border-box}button{font:inherit;cursor:pointer}
    .launcher{min-height:48px;padding:0 22px;border:0;border-radius:24px;background:#182d29;color:white;
      box-shadow:0 4px 20px #0003;font-weight:600}.launcher:focus-visible,.close:focus-visible{outline:3px solid #297862}
    .panel{position:absolute;right:0;bottom:62px;width:min(420px,calc(100vw - 40px));
      height:min(680px,calc(100dvh - 110px));border:1px solid #d5dedb;border-radius:16px;
      box-shadow:0 10px 40px #0003;background:#fff;overflow:hidden;display:flex;flex-direction:column}
    .mounted{position:relative;right:auto;bottom:auto;width:100%;height:100%;min-height:200px;border:0;
      border-radius:0;box-shadow:none}.bar{display:flex;align-items:center;justify-content:space-between;
      padding:4px 8px 4px 16px;min-height:48px;border-bottom:1px solid #d5dedb;color:#182d29}
    .close{background:transparent;border:0;width:44px;height:44px;border-radius:8px;font-size:24px;color:inherit}
    iframe{width:100%;min-height:0;flex:1;border:0;background:#fff}[hidden]{display:none!important}`
  shadow.append(style)
  const launcher = document.createElement('button')
  launcher.type = 'button'
  launcher.className = 'launcher'
  launcher.textContent = presentation.title
  launcher.setAttribute('aria-label', presentation.open)
  launcher.setAttribute('aria-expanded', 'false')
  launcher.addEventListener('click', options.onOpen)
  const panel = document.createElement('section')
  panel.className = options.mount ? 'panel mounted' : 'panel'
  panel.setAttribute('aria-label', presentation.title)
  panel.hidden = true
  if (!options.mount) {
    const bar = document.createElement('div')
    bar.className = 'bar'
    const title = document.createElement('strong')
    title.textContent = presentation.title
    const close = document.createElement('button')
    close.type = 'button'; close.className = 'close'; close.textContent = '×'
    close.setAttribute('aria-label', presentation.close)
    close.addEventListener('click', options.onClose)
    bar.append(title, close)
    panel.append(bar)
  }
  shadow.append(panel)
  if (options.launcher ?? !options.mount) shadow.append(launcher)
  ;(options.mount ?? document.body).append(owner)
  return {
    owner,
    mountFrame: (frame: HTMLIFrameElement) => { panel.append(frame) },
    open: () => { panel.hidden = false; launcher.setAttribute('aria-expanded', 'true') },
    close: () => {
      const restoreFocus = !options.mount && document.activeElement === owner && launcher.isConnected
      panel.hidden = true; launcher.setAttribute('aria-expanded', 'false')
      if (restoreFocus) launcher.focus()
    },
    unavailable: () => { launcher.disabled = true; launcher.title = presentation.unavailable },
    remove: () => { owner.remove() },
    uncover: async <T>(work: () => Promise<T>): Promise<T> => {
      const previous = owner.style.visibility
      const ownerHadFocus = document.activeElement === owner
      const shadowFocus = shadow.activeElement as HTMLElement | null
      owner.style.visibility = 'hidden'
      try { return await work() } finally {
        owner.style.visibility = previous
        if (owner.isConnected && document.activeElement === document.body) {
          if (shadowFocus?.isConnected && shadow.activeElement !== shadowFocus) {
            shadowFocus.focus({ preventScroll: true })
          }
          else if (ownerHadFocus && document.activeElement !== owner) owner.focus({ preventScroll: true })
        }
      }
    },
  }
}
