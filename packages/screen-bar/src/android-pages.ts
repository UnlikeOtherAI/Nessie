import { nativeAdminPage } from './admin'
import { nativeFinanceSection } from './finance'
import { nativeClientsSectionOf } from './clients'
import { devSectionForLayout } from './dev'
import { isNativeFamilyAddress } from './family'
import { projectsSectionForLayout } from './projects'
import {
  hasAllowedNativeQuery, isNativeInboxPath, NATIVE_BROWSER_TOOL_RE, NATIVE_CONVERSATIONS_TOOL_RE,
  NATIVE_INFO_RE, NATIVE_ROOM_RE, NATIVE_UUID_RE,
} from './chat-location'

/** The hosted page stays usable while the Expo renderer paints its first frame. */
export const ANDROID_PAGE_HANDOFF_MS = 12_000

/** Keep the original registry for installed version 1 clients. */
export function isAndroidPage(address: string): boolean {
  if (address.includes('#') || address.includes('\\') || /[\u0000-\u001f]/.test(address)) return false
  const [path, query] = address.split(/\?(.*)/s, 2)
  if (path === '/alerts') return !query || /^unread=(1|true|0|false)$/.test(query)
  if (path === '/threads' || path === '/unread-messages') return !query
  if (path === '/channels/inbox/unread') return !query || /^section=(all|projects|direct|shared)$/.test(query)
  if (/^\/channels\/inbox\/(threads|direct|shared|projects\/[a-zA-Z0-9_-]+)$/.test(path ?? '')) return !query
  return /^\/comms\/tasks(?:\/(?:new|[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12}))?\/?$/.test(path ?? '')
}

/** A sheet has its own owner while the screen behind it keeps its navigation key. */
export function isComposeSheet(address: string): boolean {
  const [path, query] = address.split(/\?(.*)/s, 2)
  if (!path || address.includes('#') || /[\\\u0000-\u001f]/.test(address)) return false
  if (path === '/compose/channel') return !query || /^projectId=[^&]+$/.test(query)
  return /^(?:\/account-menu|\/compose\/(project|ticket|website|clients-(?:list|contacts|channel|intro)))$/.test(path)
}

/** Version 2 shares the SwiftUI shell's route and query decisions. */
export function isComposePage(address: string, besideList = false): boolean {
  if (!address.startsWith('/') || /[#\\\u0000-\u001f]/.test(address)) return false
  const [path, query = ''] = address.split(/\?(.*)/s, 2)
  if (!path || path.includes('//')) return false
  try {
    if (path.split('/').some(part => {
      const decoded = decodeURIComponent(part)
      return decoded === '.' || decoded === '..' || /[\\\u0000-\u001f]/.test(decoded)
    })) return false
  } catch { return false }
  if (nativeFinanceSection(address, besideList)) return true
  if (nativeAdminPage(address) || isComposeSheet(address)) return true
  // A family address is its section's screen or the page's own; no other rule reads it.
  if (path === '/family' || path.startsWith('/family/')) return isNativeFamilyAddress(address) !== null
  if (path === '/comms/newsletter/forms' && query === 'new=1') return true
  // Only the Compose inbox reads a search term from its own route. Older
  // presenters keep their installed query contract.
  if (query && (path.startsWith('/mail/') || path.startsWith('/channels/inbox/mail/'))) {
    const proposal = new URLSearchParams(query)
    if (proposal.has('agentCard')) {
      // The server records one exact edit destination with an optional folder
      // and thread. The native form checks these against the resolved card.
      const target = /^\/(?:channels\/inbox\/)?mail\/(?:gmail|mailbox)\/([^/]+)\/compose$/.exec(path)
      if (!NATIVE_UUID_RE.test(target?.[1] ?? '') || !NATIVE_UUID_RE.test(proposal.get('agentCard') ?? '')) return false
      for (const [name, value] of proposal) {
        if (!['agentCard', 'folder', 'threadId'].includes(name) || !value || proposal.getAll(name).length !== 1) return false
      }
      return true
    }
  }
  if (path === '/mail/compose') return true
  const legacy = /^\/mail\/(gmail|microsoft|mailbox)\/([^/]+)\/[^/]+\/?$/.exec(path)
  if (legacy && NATIVE_UUID_RE.test(legacy[2] ?? '')) return true
  let remaining = query
  if (nativeClientsSectionOf(path) === 'connectedMail' && query) {
    const params = new URLSearchParams(query)
    params.delete('query')
    const mailbox = /^\/(?:channels\/inbox\/)?mail\/(?:gmail|microsoft|mailbox)\/([^/]+)\/?$/.exec(path)
    if (path === '/channels/inbox/all' || path === '/mail' || (mailbox && NATIVE_UUID_RE.test(mailbox[1] ?? ''))) {
      for (const field of ['from', 'to', 'subject', 'since']) params.delete(field)
    }
    remaining = params.toString()
  }
  if (!hasAllowedNativeQuery(path, remaining, besideList)) return false
  if (nativeClientsSectionOf(path) || devSectionForLayout(path, besideList)
    || projectsSectionForLayout(path, besideList)) return true
  if (['/channels', '/channels/new', '/threads', '/unread-messages', '/alerts'].includes(path)) return true
  if (isNativeInboxPath(path) || NATIVE_INFO_RE.test(path) || NATIVE_ROOM_RE.test(path)) return true
  if (NATIVE_BROWSER_TOOL_RE.test(path) || NATIVE_CONVERSATIONS_TOOL_RE.test(path)) return true
  const [, root, id] = path.split('/')
  return root === 'channels' && NATIVE_UUID_RE.test(id ?? '')
    && /^\/channels\/[^/]+\/(?:files|search)\/?$/.test(path)
}
