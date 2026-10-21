import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { isSiteAgentVisible, siteAgentControlName } from '../../../packages/site-agent-browser/src/observer.js'
import { siteAgentEditableControl } from '../../../packages/site-agent-browser/src/editable-control.js'
import { siteAgentInputOperations } from '../../../packages/site-agent-browser/src/control-support.js'

/** Test bridge over the real admin route. It exposes only the same bounded
 * page tools that the installed host offers; it never calls a facade or API. */
let epoch = 0
const roots = () => siteAgentHostRoots(document)
const tools = createPageTools({ document, epoch: () => String(epoch), roots,
  showHelp: () => false, back: () => window.history.back() })
const coverageInventory = () => {
  const supported: { role: string; name: string; operations: string[] }[] = []
  const excluded = { covered: 0, disabled: 0, fileInputs: 0, hidden: 0, private: 0,
    unsupportedEditable: 0, unnamed: 0 }
  const candidates = roots().flatMap((root) =>
    [...root.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, summary, [role], [tabindex], [contenteditable], [data-nessie-site-agent-gestures]')])
  const seen = new Set<Element>()
  for (const element of candidates) {
    if (seen.has(element)) continue
    seen.add(element)
    const inputRole: Record<string, string> = { checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton',
      button: 'button', submit: 'button', reset: 'button', image: 'button' }
    const explicitRole = element.getAttribute('role') ?? ''
    const nativeCandidate = ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY'].includes(element.tagName)
    const supportedRole = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox',
      'radio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'switch', 'treeitem'].includes(explicitRole)
    const editable = siteAgentEditableControl(element)
    if (!nativeCandidate && !supportedRole && !element.hasAttribute('data-nessie-site-agent-gestures')
      && !(element instanceof HTMLElement && element.tabIndex >= 0) && !editable) continue
    const role = explicitRole || (element instanceof HTMLAnchorElement ? 'link'
      : element instanceof HTMLButtonElement || element.tagName === 'SUMMARY' ? 'button'
        : element instanceof HTMLSelectElement ? 'combobox' : element instanceof HTMLTextAreaElement ? 'textbox'
            // The SDK assigns ordinary <input type="search"> the implicit
            // textbox role; searchbox is reserved for an explicit ARIA role.
            : element instanceof HTMLInputElement ? (inputRole[element.type] ?? 'textbox')
            : element.hasAttribute('tabindex') && element.tabIndex >= 0 ? 'control' : '')
    if (!role) continue
    if (element instanceof HTMLInputElement && element.type === 'file') { excluded.fileInputs += 1; continue }
    if (element instanceof HTMLInputElement && element.type === 'password') { excluded.private += 1; continue }
    if (element.hasAttribute('contenteditable') && !editable) { excluded.unsupportedEditable += 1; continue }
    if (element.closest('[data-nessie-private], [data-nessie-site-agent-ignore]')) { excluded.private += 1; continue }
    if (!isSiteAgentVisible(element)) { excluded.hidden += 1; continue }
    if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') { excluded.disabled += 1; continue }
    const name = siteAgentControlName(element).replace(/\s+/g, ' ').trim().slice(0, 160)
    if (!name) { excluded.unnamed += 1; continue }
    const operations = editable ? ['click', 'fill']
      : element instanceof HTMLSelectElement ? ['click', 'select']
      : element instanceof HTMLInputElement ? (['file', 'hidden', 'password'].includes(element.type) ? []
        : siteAgentInputOperations(element.type).filter((operation) => operation !== 'fill' || !element.readOnly))
        : element instanceof HTMLTextAreaElement ? (element.readOnly ? ['click'] : ['click', 'fill']) : ['click']
    supported.push({ role, name, operations })
  }
  return { supported, excluded }
}
const inspectWithInventory = async () => {
  const snapshot = await tools.inspect()
  return { snapshot, inventory: coverageInventory() }
}
Object.assign(window, { __siteAgentClientsFixture: { tools, coverageInventory, inspectWithInventory,
  getEpoch: () => epoch, advanceEpoch: () => { epoch += 1 } } })
