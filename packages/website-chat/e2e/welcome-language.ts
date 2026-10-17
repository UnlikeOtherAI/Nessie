import { createApiTransport, mountWebsiteChat } from '../src/index.js'

const transport = createApiTransport({ apiOrigin: location.origin, key: 'wc_welcome_language' })

void transport.config().then((config) => {
  const widget = mountWebsiteChat({
    placement: 'viewport',
    config,
    transport,
    pageUrl: location.href,
    storage: false,
  })
  widget.show('form')
  document.documentElement.dataset.widgetReady = 'true'
}).catch((error: unknown) => {
  document.documentElement.dataset.widgetError = error instanceof Error ? error.message : String(error)
})
