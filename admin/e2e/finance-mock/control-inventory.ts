import { siteAgentHostRoots } from '@nessie/site-agent-browser'
import { isSiteAgentVisible, siteAgentControlName } from '../../../packages/site-agent-browser/src/observer'
import { siteAgentInputOperations } from '../../../packages/site-agent-browser/src/control-support'

/** Independent DOM census for the SDK's rendered-product coverage assertion. */
export const financeControlInventory = () => {
  const root = siteAgentHostRoots(document)[0] ?? document.body
  const supported: { name: string; role: string; operations: string[] }[] = []
  const excluded = { unnamed: 0, fileInputs: 0 }
  const candidates = root.querySelectorAll('button,a[href],input,select,textarea,[role="button"],'
    + '[role="tab"],[role="radio"],[role="checkbox"],[role="option"],[role="menuitem"]')
  for (const element of candidates) {
    if (element.closest('[data-nessie-assistant-panel],[data-nessie-site-agent-ignore],[hidden],[inert]')
      || !isSiteAgentVisible(element) || element.matches(':disabled,[aria-disabled="true"]')) continue
    if (element instanceof HTMLInputElement && element.type === 'file') { excluded.fileInputs++; continue }
    const input = element instanceof HTMLInputElement ? element : null
    const role = element.getAttribute('role') ?? (element.tagName === 'A' ? 'link'
      : element.tagName === 'BUTTON' ? 'button' : element.tagName === 'SELECT' ? 'combobox'
        : input?.type === 'checkbox' ? 'checkbox' : input?.type === 'radio' ? 'radio'
          : input?.type === 'number' ? 'spinbutton' : 'textbox')
    const operations = input ? siteAgentInputOperations(input.type)
      : element instanceof HTMLSelectElement ? ['click', 'select']
        : element instanceof HTMLTextAreaElement ? ['click', 'fill'] : ['click']
    if (!operations.length) continue
    const name = siteAgentControlName(element).replace(/\s+/g, ' ').trim().slice(0, 160)
    if (!name) { excluded.unnamed++; continue }
    supported.push({ name, role, operations })
  }
  return { supported, excluded }
}
