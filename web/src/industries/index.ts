import { breweries, escapeRooms, hotels, restaurants } from './hospitality'
import { accountants, charities, clinics, recruiters } from './services'
import { architects, builders, estateAgents, shops } from './trades'
import type { Industry, SuiteKey } from './types'

export { industryIcon, industryPath, type Industry, type SuiteKey } from './types'

/** Every industry page, in the order the homepage grid shows them. */
export const industries: Industry[] = [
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

export const findIndustry = (id: string) => industries.find((industry) => industry.id === id)

/** The homepage section that opens onto the industry pages. */
export const industriesHome = {
  kicker: 'Industries',
  title: 'What industry are you in?',
  text: 'Tap yours to see what a team of agents does there all day, what it does next without being asked, and where your people stay in charge.',
  other: 'Other industries',
}

/**
 * The parts of the business suite an industry page relies on, each a link
 * to the product page or section that explains it — so a reader who wants
 * to know what "phone numbers" means lands on the sentence that says.
 */
export const suite: Record<SuiteKey, { label: string; href: string }> = {
  sales: { label: 'Sales department', href: '/sales' },
  research: { label: 'Research and tender watching', href: '/sales#research' },
  crm: { label: 'CRM', href: '/crm' },
  phone: { label: 'Phone numbers, WhatsApp and text', href: '/crm#phone' },
  mailboxes: { label: 'Shared mailboxes', href: '/crm#mailboxes' },
  newsletter: { label: 'Newsletters and campaigns', href: '/crm#newsletter' },
  social: { label: 'Social media', href: '/crm#social' },
  support: { label: 'Customer support from your documents', href: '/crm#support' },
  translation: { label: 'Every language', href: '/crm#translation' },
  documents: { label: 'Your documents', href: '/crm#support' },
  employees: { label: 'Digital employees in your own software', href: '/employees' },
  browser: { label: 'Agents with browsers', href: '/browsers' },
}
