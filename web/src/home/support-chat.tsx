import { useEffect } from 'react'
import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import {
  createApiTransport,
  createDemoTransport,
  mountWebsiteChat,
  type WebsiteChatHandle,
  type WebsiteChatPreviewState,
} from '@nessie/website-chat'

/*
 * The speech bubble in the landing page's bottom-right corner: Nessie's own
 * website chat, mounted from the same package every customer's site loads
 * through the snippet (docs/plans/2026-10-16-website-chat/widget.md). Live
 * once the deployment sets VITE_NESSIE_CHAT_KEY; `?chat=demo` mounts it
 * over a scripted conversation for the pictures, and `&chatState=<state>`
 * opens it on one state.
 */

const PREVIEW_STATES: readonly WebsiteChatPreviewState[] = ['closed', 'form', 'chat', 'handover', 'resolved', 'offline']

/** The browser's storage, or nothing where it is blocked; the bubble appears either way. */
const storageOrNone = (): Storage | false => {
  try {
    window.localStorage.getItem('nessie-chat')
    return window.localStorage
  } catch {
    return false
  }
}

/** How Nessie's own bubble looks, as the admin's "live" fixture designs it: the site's navy, a pill, our words. */
const DEMO_CONFIG: WebsiteChatPublicConfig = {
  key: 'demo',
  appearance: {
    devices: ['mobile', 'tablet', 'desktop'],
    position: 'bottom-right',
    offset: 24,
    shape: 'pill',
    size: 'medium',
    icon: { kind: 'mark', name: 'chat' },
    accent: '#0b172a',
    theme: 'light',
    label: 'Ask us anything',
    title: 'Nessie support',
    welcome: 'Hi! Ask about plans, enterprise hosting or anything in the docs. Our assistant answers right away and a person steps in when needed.',
    poweredBy: true,
    language: 'auto',
  },
  intake: {
    name: 'optional',
    email: 'required',
    consent: { required: true, text: 'I agree to the terms and the privacy policy.', url: 'https://nessie.works/terms' },
  },
  responder: { displayName: 'Nessie', agent: { name: 'Support', avatarUrl: null } },
  availability: 'live',
}

export function SupportChat({ apiOrigin }: { apiOrigin: string }) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const demo = params.get('chat') === 'demo'
    const key = import.meta.env.VITE_NESSIE_CHAT_KEY
    if (!demo && !key) return undefined
    let handle: WebsiteChatHandle | null = null
    let cancelled = false
    const mount = async () => {
      const transport = demo ? createDemoTransport() : createApiTransport({ apiOrigin, key: key ?? '' })
      const config = demo ? DEMO_CONFIG : await transport.config()
      if (cancelled) return
      handle = mountWebsiteChat({
        config,
        pageUrl: `${window.location.origin}${window.location.pathname}`,
        placement: 'viewport',
        storage: demo ? false : storageOrNone(),
        transport,
      })
      const state = params.get('chatState')
      const preview = PREVIEW_STATES.find((value) => value === state)
      if (demo && preview) handle.show(preview)
    }
    // A key the API refuses, or no network, mounts nothing: the page is whole without the bubble.
    void mount().catch(() => undefined)
    return () => {
      cancelled = true
      handle?.destroy()
    }
  }, [apiOrigin])
  return null
}
