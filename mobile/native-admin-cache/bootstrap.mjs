import { openAcceptedAdmin } from './document-cache.mjs'

export const start = () => {
  const post = phase => globalThis.ReactNativeWebView?.postMessage(JSON.stringify({
    type:'nessie:admin-cache', protocol:1, phase,
  }))
  post('preparing')
  openAcceptedAdmin().then(() => post('ready'), () => post('failed'))
}
