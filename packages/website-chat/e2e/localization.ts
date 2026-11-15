import { WebsiteChatLocalizationSchema, type WebsiteChatStartInput } from '@nessie/schemas'
import { createDemoTransport, mountWebsiteChat, type WebsiteChatHandle } from '../src/index.js'
import { DEMO_CONFIG } from '../src/transport/demo.js'

declare global {
  interface Window { localizationChat: WebsiteChatHandle; localizationStart?: WebsiteChatStartInput }
}
const localization = WebsiteChatLocalizationSchema.parse({
  mode: 'nessie', fallbackLanguage: 'en-GB',
  translations: {
    cs: { title: 'Zeptejte se nás', welcome: 'Ahoj, jak vám můžeme pomoci?', consentText: 'Souhlasím s podmínkami.' },
    de: { title: 'Fragen Sie uns', welcome: 'Hallo, wie können wir helfen?', consentText: 'Ich akzeptiere die Bedingungen.' },
  },
  keys: { title: 'help.title', name: 'form.name', consentText: 'form.terms', joined: 'chat.joined' },
})
if (new URLSearchParams(location.search).get('mode') === 'website') localization.mode = 'website'
const demo = createDemoTransport()
window.localizationChat = mountWebsiteChat({
  config: { ...DEMO_CONFIG, appearance: { ...DEMO_CONFIG.appearance, language: 'auto', theme: 'dark', localization,
    ...(new URLSearchParams(location.search).has('desktopOnly') ? { devices: ['desktop' as const] } : {}) },
    intake: { name: 'required', email: 'required',
      consent: { required: true, text: 'Original agreement', url: 'https://example.com/terms' } },
    responder: { displayName: 'Demo support', agent: null },
  },
  pageUrl: `${location.origin}${location.pathname}`,
  placement: 'viewport', storage: false,
  transport: { ...demo, start: async (input) => {
    if (new URLSearchParams(location.search).has('turnedOff')) throw new Error('WIDGET_TURNED_OFF')
    window.localizationStart = input
    return demo.start(input)
  } },
})
window.localizationChat.open()
