import { financeSourceImage } from './finance-source-assets'
import type { MockNode, MockScreen } from './mock-types'

// Exact authored template copy, adapted at presentation time. The source inventory
// stays intact for coverage checks; implementation notes do not belong in the UI.
const copy: Record<string, string> = {
  'Retail is the only currently available team in this recovery example.': 'Retail is the only currently available team.',
  'Finance availability · proposal': 'Finance availability',
  'ready-receipts-november.xlsx · prototype preview': 'ready-receipts-november.xlsx',
  'Download sample file': 'Download file',
  'Sample file': 'File',
  'The production attachment viewer will download the agent-generated file here. This wireframe contains fictional sample rows only.':
    'ready-receipts-november.xlsx',
  'Main balance £12,245.67 · Company card balance −£585.20. This illustrates the payment outcome; the account overview remains the baseline sample.':
    'Main balance £12,245.67 · Company card balance −£585.20.',
  'Enter the information you can read on the paper original. This sample shows a manual correction after extraction failed.':
    'Enter the information you can read on the paper original.',
  'Sample date': 'Date',
  'Sample amount': 'Amount',
  'Sample date: 02/11/2026': 'Date: 02/11/2026',
  'Sample amount: -120.00': 'Amount: -120.00',
  'Sample address for this prototype. The real address belongs only to the selected team.':
    'This address belongs only to the selected team.',
  'The sample address is selected for copying. This prototype does not send email.': 'The address is selected for copying.',
  'Northstar Studio Ltd · 10 Example Street, London · Tax registration: GB SAMPLE 001':
    'Northstar Studio Ltd · 10 Example Street, London · Tax registration: GB 123 4567 89',
  'Pay to Northstar Studio · SAMPLE ACCOUNT — not payable · reference INV-015':
    'Pay to Northstar Studio · Main account · reference INV-015',
  'GB SAMPLE 001': 'GB 123 4567 89',
  'SAMPLE ACCOUNT — not payable': 'Main account',
  'This sample also includes Printed handbook · net £60.00 · zero rated. Edit both lines before issuing.':
    'Printed handbook · net £60.00 · zero rated. Edit both lines before issuing.',
  'The retained original is still encrypted. No unlocked replacement has been uploaded. Enter details from the paper invoice; this sample has manually entered values.':
    'The retained original is still encrypted. No unlocked replacement has been uploaded. Enter details from the paper invoice.',
  'Attach reviewed sample': 'Attach reviewed receipt',
  'No new transactions in this sample.': 'No new transactions.',
  'No unpaid supplier invoices in this sample. SP-224 is paid in full.': 'No unpaid supplier invoices. SP-224 is paid in full.',
  'Selected team: Retail. Sample file: Retail-parking.jpg. This upload belongs only to Retail.':
    'Selected team: Retail. File: Retail-parking.jpg. This upload belongs only to Retail.',
  'Upload Retail sample': 'Upload receipt',
  'Sample files used by this mock': 'Selected files',
  'Existing Clients section. Finance uses these customer records.': 'Customer records for this team.',
  'This entry was reconciled after the illustrated import. Undo retains it and its original evidence.':
    'This entry was reconciled after import. Undo retains it and its original evidence.',
  'CN-1082.pdf · original retained. The production shared attachment viewer downloads these original bytes.':
    'CN-1082 · original retained.',
  'OfficeLab.pdf · original retained. The production shared attachment viewer downloads these original bytes.':
    'OfficeLab · original retained.',
  'Original OfficeLab.pdf · retained source, downloaded through the shared attachment viewer in production.':
    'OfficeLab · retained original.',
}

export const financePresentationText = (value: string): string => copy[value] ?? value

/** Props include nested table columns and rows, not just top-level text. */
export const financePresentationValue = (value: unknown): unknown => {
  if (typeof value === 'string') return financeSourceImage(financePresentationText(value))
  if (Array.isArray(value)) return value.map(financePresentationValue)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [key, financePresentationValue(item)]))
  return value
}

/** Adapt only immutable authored inputs. Customer edits and projected record values never pass through this map. */
export const financeAuthoredScreen = (screen: MockScreen): MockScreen => {
  const nodes = (items: MockNode[]): MockNode[] => items.filter(node => node.id !== 'paragraph_1562').map(node => ({ ...node,
    props: financePresentationValue(node.props) as MockNode['props'],
    ...(node.children ? { children: nodes(node.children) } : {}),
  }))
  return { ...screen, content: nodes(screen.content), context: nodes(screen.context),
    overlays: screen.overlays.map(overlay => ({ ...overlay, content: nodes(overlay.content) })) }
}
