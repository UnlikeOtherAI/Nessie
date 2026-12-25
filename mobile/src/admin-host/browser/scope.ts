/**
 * `@nessie/admin-browser`: the browser names admin source reads, by the names it reads them.
 * metro-admin-source.js adds the import. The standards the libraries need go first.
 */
import './standards'
import { chatApiOrigin } from '../api-origin'

export { HostCustomEvent as CustomEvent, HostEvent as Event, HostEventTarget as EventTarget } from './events'
export {
  hostDocument as document, HostElement as Element, HostHTMLElement as HTMLElement,
  HostHTMLInputElement as HTMLInputElement, HostHTMLScriptElement as HTMLScriptElement,
  HostHTMLTextAreaElement as HTMLTextAreaElement, HostImage as Image, HostNode as Node,
} from './document'
export {
  HostBlob as Blob, HostFile as File, HostFileReader as FileReader, HostFormData as FormData, HostURL as URL,
} from './files'
export { hostComputedStyle as getComputedStyle } from './media'
export { hostFetch as fetch, HostXMLHttpRequest as XMLHttpRequest } from './requests'
export { hostLocalStorage as localStorage, hostSessionStorage as sessionStorage } from './storage'
export { hostNavigator as navigator, hostWindow as globalThis, hostWindow as window } from './window'

/**
 * `import.meta.env`. `DEV` and `PROD` are both off on purpose: in admin they switch the dev server's
 * helpers and the service worker's cache, and the app has neither.
 */
export const adminBuildEnvironment = {
  DEV: false,
  PROD: false,
  MODE: __DEV__ ? 'development' : 'production',
  VITE_API_BASE_URL: chatApiOrigin,
  VITE_API_PUBLIC_URL: chatApiOrigin,
}
