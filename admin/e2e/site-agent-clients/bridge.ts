import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'

/** Test bridge over the real admin route. It exposes only the same bounded
 * page tools that the installed host offers; it never calls a facade or API. */
let epoch = 0
const roots = () => siteAgentHostRoots(document)
const tools = createPageTools({ document, epoch: () => String(epoch), roots,
  showHelp: () => false, back: () => window.history.back() })
const visible = (element: Element) => {
  if (element.getClientRects().length === 0 || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  for (let current: Element | null = element; current; current = current.parentElement) {
    const style = getComputedStyle(current)
    if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none'
      || style.opacity === '0') return false
  }
  return true
}
const visibleText = (element: Element) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest('script, style, template, input, textarea, select, option, [hidden], [aria-hidden="true"]')) continue
    if (visible(parent)) parts.push(node.textContent ?? '')
  }
  return parts.join(' ')
}
const coverageInventory = () => {
  const supported: { role: string; name: string; operations: string[] }[] = []
  const excluded = { covered: 0, disabled: 0, fileInputs: 0, hidden: 0, private: 0,
    unsupportedEditable: 0, unnamed: 0 }
  const observedRoles = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'checkbox', 'radio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'switch', 'treeitem'])
  const candidates = roots().flatMap((root) =>
    [...root.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, summary, [role], [tabindex], [contenteditable], [data-nessie-site-agent-gestures]')])
  const seen = new Set<Element>()
  for (const element of candidates) {
    if (seen.has(element)) continue
    seen.add(element)
    const inputRole: Record<string, string> = { checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton',
      button: 'button', submit: 'button', reset: 'button', image: 'button' }
    const role = element.getAttribute('role') ?? (element instanceof HTMLAnchorElement ? 'link'
      : element instanceof HTMLButtonElement || element.tagName === 'SUMMARY' ? 'button'
        : element instanceof HTMLSelectElement ? 'combobox' : element instanceof HTMLTextAreaElement ? 'textbox'
            : element instanceof HTMLInputElement ? (inputRole[element.type] ?? (element.type === 'search' ? 'searchbox' : 'textbox'))
            : element.hasAttribute('tabindex') && element.tabIndex >= 0 ? 'control' : '')
    if (!role || (element.hasAttribute('role') && !observedRoles.has(role))) continue
    if (element instanceof HTMLInputElement && element.type === 'file') { excluded.fileInputs += 1; continue }
    if (element instanceof HTMLInputElement && element.type === 'password') { excluded.private += 1; continue }
    if (element.hasAttribute('contenteditable')) { excluded.unsupportedEditable += 1; continue }
    if (element.closest('[data-nessie-private], [data-nessie-site-agent-ignore]')) { excluded.private += 1; continue }
    if (!visible(element)) { excluded.hidden += 1; continue }
    if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') { excluded.disabled += 1; continue }
    const labelledBy = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => { const label = document.getElementById(id); return label ? visibleText(label) : '' }).filter(Boolean).join(' ')
    const associatedLabel = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      || element instanceof HTMLSelectElement ? [...(element.labels ?? [])].map(visibleText).join(' ') : ''
    const name = (element.getAttribute('aria-label') ?? (labelledBy || associatedLabel || visibleText(element)))
      .trim().replace(/\s+/g, ' ').slice(0, 160)
    if (!name) { excluded.unnamed += 1; continue }
    const operations = element instanceof HTMLSelectElement ? ['click', 'select']
      : element instanceof HTMLInputElement ? (['file', 'hidden', 'password'].includes(element.type) ? []
        : ['checkbox', 'radio'].includes(element.type) ? ['click'] : element.readOnly ? ['click'] : ['click', 'fill'])
        : element instanceof HTMLTextAreaElement ? (element.readOnly ? ['click'] : ['click', 'fill']) : ['click']
    supported.push({ role, name, operations })
  }
  return { supported, excluded }
}
Object.assign(window, { __siteAgentClientsFixture: { tools, coverageInventory,
  getEpoch: () => epoch, advanceEpoch: () => { epoch += 1 } } })
