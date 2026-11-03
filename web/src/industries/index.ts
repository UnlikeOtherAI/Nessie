import { breweries, escapeRooms, hotels, restaurants } from './hospitality'
import { accountants, charities, clinics, recruiters } from './services'
import { architects, builders, estateAgents, shops } from './trades'
import type { IndustryStructure, SuiteKey } from './types'

export {
  industryIcon, industryPath, type DemoStructure, type Industry, type IndustryKey, type IndustryStructure,
  type SuiteKey,
} from './types'

/** Every industry page, in the order the homepage grid shows them. */
export const industryStructures: IndustryStructure[] = [
  escapeRooms,
  restaurants,
  architects,
  builders,
  breweries,
  shops,
  hotels,
  estateAgents,
  clinics,
  accountants,
  recruiters,
  charities,
]

/**
 * Where each part of the business suite an industry page relies on is
 * explained — a product page or a section of one — so a reader who wants
 * to know what "phone numbers" means lands on the sentence that says. The
 * chip's label is in the `industryIndex` catalog.
 */
export const suiteHref: Record<SuiteKey, string> = {
  sales: '/sales',
  research: '/sales#research',
  crm: '/crm',
  phone: '/crm#phone',
  mailboxes: '/crm#mailboxes',
  newsletter: '/crm#newsletter',
  social: '/crm#social',
  support: '/crm#support',
  translation: '/crm#translation',
  documents: '/crm#support',
  employees: '/employees',
  browser: '/browsers',
}
