import type { CdpClient } from './cdp-client.js'

/**
 * The page side of secure entry: which element a node is, which document it
 * lives in, and typing a value into it.
 *
 * These run over the worker's own connection to the attached tab, outside the
 * model's page channel (`target-page.ts`) — the way `browser_download` reads a
 * link — and none of them returns page content to a model: a node's kind, a
 * document's address for an origin check, and nothing back from the entry.
 * What a node is comes from the DOM agent, never from its accessibility role
 * and never from page script, which a page controls.
 */

type PageCall = Pick<CdpClient, 'call'>

type DomNode = {
  attributes?: unknown
  backendNodeId?: unknown
  children?: unknown
  contentDocument?: unknown
  documentURL?: unknown
  localName?: unknown
  nodeName?: unknown
  nodeType?: unknown
  shadowRoots?: unknown
}

const DOCUMENT_NODE = 9

/** `<input type="password">`, from a described node: element name and the type attribute, matched as HTML does. */
export const isPasswordInputNode = (node: DomNode): boolean => {
  const name = typeof node.localName === 'string' && node.localName.length > 0
    ? node.localName
    : typeof node.nodeName === 'string' ? node.nodeName.toLowerCase() : ''
  if (name !== 'input') return false
  const attributes = Array.isArray(node.attributes) ? node.attributes : []
  for (let index = 0; index + 1 < attributes.length; index += 2) {
    const key = attributes[index]
    if (typeof key === 'string' && key.toLowerCase() === 'type') {
      const value = attributes[index + 1]
      return typeof value === 'string' && value.toLowerCase() === 'password'
    }
  }
  return false
}

const nodesOf = (value: unknown): DomNode[] =>
  Array.isArray(value) ? value.filter((entry): entry is DomNode => Boolean(entry) && typeof entry === 'object') : []

/**
 * Find a node in the pierced document tree and the address of the document it
 * lives in. Same-process frames and shadow roots are in the tree; a frame from
 * another site is another process, so a node there is not found at all.
 */
const locate = (root: DomNode, backendNodeId: number): { documentUrl: string; node: DomNode } | null => {
  const stack: Array<{ documentUrl: string; node: DomNode }> = [{ documentUrl: '', node: root }]
  while (stack.length > 0) {
    const { node, documentUrl: parentUrl } = stack.pop()!
    const documentUrl = node.nodeType === DOCUMENT_NODE && typeof node.documentURL === 'string'
      ? node.documentURL
      : parentUrl
    if (node.backendNodeId === backendNodeId) return { documentUrl, node }
    for (const child of [...nodesOf(node.children), ...nodesOf(node.shadowRoots)]) {
      stack.push({ documentUrl, node: child })
    }
    if (node.contentDocument && typeof node.contentDocument === 'object') {
      stack.push({ documentUrl, node: node.contentDocument as DomNode })
    }
  }
  return null
}

export type SecureFieldInspection =
  /** A password input, and the address of the document it is in. */
  | { kind: 'password'; documentUrl: string }
  | { kind: 'not_password' }
  /** Not in this page's own documents: gone, or in a frame from another site. */
  | { kind: 'missing' }

export const inspectSecureField = async (
  cdp: PageCall,
  backendNodeId: number,
): Promise<SecureFieldInspection> => {
  const document = await cdp.call('DOM.getDocument', { depth: -1, pierce: true })
  const root = document.root
  if (!root || typeof root !== 'object') return { kind: 'missing' }
  const found = locate(root as DomNode, backendNodeId)
  if (!found) return { kind: 'missing' }
  return isPasswordInputNode(found.node)
    ? { kind: 'password', documentUrl: found.documentUrl }
    : { kind: 'not_password' }
}

/**
 * The tab's top-level document: its address, and the loader id that changes
 * whenever the tab navigates to another document.
 */
export const topLevelDocument = async (cdp: PageCall): Promise<{ loaderId: string; url: string } | null> => {
  const tree = await cdp.call('Page.getFrameTree', {})
  const frame = (tree.frameTree as { frame?: { loaderId?: unknown; url?: unknown } } | undefined)?.frame
  if (typeof frame?.url !== 'string' || typeof frame.loaderId !== 'string') return null
  return { loaderId: frame.loaderId, url: frame.url }
}

/** The origin of an address, or null for one that has none (`about:`, `data:`, junk). */
export const originOf = (url: string): string | null => {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/**
 * Type a value into a field: focus it, select whatever it already holds — an
 * autofill, an earlier try — so the value replaces it, and insert the value in
 * one `Input.insertText`, the same single insertion `browser_act` types with.
 * The editing command selects without a modifier key, so no platform shortcut
 * can move the caret instead.
 */
export const enterSecureValue = async (cdp: PageCall, backendNodeId: number, value: string): Promise<void> => {
  await cdp.call('DOM.focus', { backendNodeId })
  const selectAll = { code: 'KeyA', commands: ['selectAll'], key: 'a', windowsVirtualKeyCode: 65 }
  await cdp.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...selectAll })
  await cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', ...selectAll })
  await cdp.call('Input.insertText', { text: value })
}
