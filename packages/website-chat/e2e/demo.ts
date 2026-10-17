import type { WebsiteChatIcon, WebsiteChatIntake, WebsiteChatPublicConfig } from '@nessie/schemas'
import { createDemoTransport, mountWebsiteChat, type WebsiteChatHandle, type WebsiteChatPreviewState } from '../src/index.js'
import { DEMO_CONFIG } from '../src/transport/demo.js'

/*
 * The demo page's script: mounts the widget with the demo transport in
 * viewport placement and jumps to the state the query names. Switches:
 *   state=closed|form|chat|handover|resolved|offline   theme=auto|light|dark
 *   shape=circle|rounded|pill   size=small|medium|large   corner=bottom-right|bottom-left
 *   mark=chat|help|message|sparkle|headset|wave   emoji=👋   accent=ffd400
 *   lang=auto|en-GB|en-US|cs|de|fr|it|es   intake=off
 */

declare global {
  interface Window {
    nessieDemo?: WebsiteChatHandle
  }
}

const params = new URLSearchParams(location.search)

const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  const value = params.get(name)
  return allowed.find((item) => item === value) ?? fallback
}

const STATES: readonly WebsiteChatPreviewState[] = ['closed', 'form', 'chat', 'handover', 'resolved', 'offline']
const state = pick('state', STATES, 'closed')
const theme = pick('theme', ['auto', 'light', 'dark'] as const, 'light')
const emoji = params.get('emoji')
const icon: WebsiteChatIcon = emoji
  ? { kind: 'emoji', emoji }
  : { kind: 'mark', name: pick('mark', ['chat', 'help', 'message', 'sparkle', 'headset', 'wave'] as const, 'chat') }
const accentParam = params.get('accent') ?? ''
const accent = /^[0-9a-f]{6}$/.test(accentParam) ? `#${accentParam}` : DEMO_CONFIG.appearance.accent

const intake: WebsiteChatIntake = params.get('intake') === 'off'
  ? { name: 'off', email: 'off', consent: { required: false, text: '', url: null } }
  : {
    name: 'optional',
    email: 'optional',
    consent: { required: true, text: 'I agree to the terms and the privacy policy.', url: 'https://nessie.works/terms' },
  }

const config: WebsiteChatPublicConfig = {
  ...DEMO_CONFIG,
  appearance: {
    ...DEMO_CONFIG.appearance,
    theme,
    shape: pick('shape', ['circle', 'rounded', 'pill'] as const, 'circle'),
    size: pick('size', ['small', 'medium', 'large'] as const, 'medium'),
    position: pick('corner', ['bottom-right', 'bottom-left'] as const, 'bottom-right'),
    icon,
    accent,
    language: pick('lang', ['auto', 'en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'] as const, 'auto'),
    title: 'Chat with Acme',
    welcome: 'Hi! Ask us anything about bikes, repairs or your order. A person or our assistant answers right here.',
  },
  intake,
  responder: params.get('labels') === 'unavailable' ? { teamName: null, agent: null }
    : { teamName: 'Acme Bikes', agent: { name: 'Support', avatarUrl: null } },
}

document.documentElement.dataset.theme = theme

const handle = mountWebsiteChat({
  placement: 'viewport',
  config,
  transport: createDemoTransport(params.get('labels') === 'unavailable' ? {
    script: [{ author: 'visitor', text: 'A question for the team' },
      { author: 'person', text: 'Your reply remains available.' }],
  } : {}),
  pageUrl: location.href,
  storage: false,
  onEvent: (event) => console.log('[nessie-chat]', event),
})
if (state !== 'closed') handle.show(state)
window.nessieDemo = handle
