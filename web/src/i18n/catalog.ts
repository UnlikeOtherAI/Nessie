// The site's words, one JSON catalog per namespace per language.
//
// `locales/en-gb/*.json` is the source every other language is translated
// from, and its shape is the type of every catalog: a component asks for a
// namespace and gets a typed object, so a missing key is a compile error, not
// a blank on the page. `pnpm lint:translations` holds the other languages to
// the same shape.
//
// Each catalog is its own chunk, fetched only for the language being read.
// The prerender loads every namespace before it renders; the browser loads
// the ones the first page needs before it hydrates, and any other the moment
// a component asks for it — `useCopy` suspends until it has arrived.

import { use } from 'react'

import type agentApprovalsTutorial from './locales/en-gb/agentApprovalsTutorial.json'
import type agentAutomations from './locales/en-gb/agentAutomations.json'
import type agentConversations from './locales/en-gb/agentConversations.json'
import type agents from './locales/en-gb/agents.json'
import type agentsGuide from './locales/en-gb/agentsGuide.json'
import type aiModelsGuide from './locales/en-gb/aiModelsGuide.json'
import type api from './locales/en-gb/api.json'
import type billingGuide from './locales/en-gb/billingGuide.json'
import type boardSourcesGuide from './locales/en-gb/boardSourcesGuide.json'
import type boardsGuide from './locales/en-gb/boardsGuide.json'
import type browsers from './locales/en-gb/browsers.json'
import type browsersGuide from './locales/en-gb/browsersGuide.json'
import type callsGuide from './locales/en-gb/callsGuide.json'
import type channelsGuide from './locales/en-gb/channelsGuide.json'
import type communication from './locales/en-gb/communication.json'
import type common from './locales/en-gb/common.json'
import type connect from './locales/en-gb/connect.json'
import type connectAiAppTutorial from './locales/en-gb/connectAiAppTutorial.json'
import type connectionsGuide from './locales/en-gb/connectionsGuide.json'
import type contact from './locales/en-gb/contact.json'
import type contactFormsGuide from './locales/en-gb/contactFormsGuide.json'
import type crm from './locales/en-gb/crm.json'
import type ctoEngineeringGuide from './locales/en-gb/ctoEngineeringGuide.json'
import type deepTestGuide from './locales/en-gb/deepTestGuide.json'
import type deepwaterGuide from './locales/en-gb/deepwaterGuide.json'
import type desktopAppGuide from './locales/en-gb/desktopAppGuide.json'
import type emailAddressesGuide from './locales/en-gb/emailAddressesGuide.json'
import type financeAgents from './locales/en-gb/financeAgents.json'
import type financeBank from './locales/en-gb/financeBank.json'
import type financeCash from './locales/en-gb/financeCash.json'
import type financeCompliance from './locales/en-gb/financeCompliance.json'
import type financeGuide from './locales/en-gb/financeGuide.json'
import type financeInvoicing from './locales/en-gb/financeInvoicing.json'
import type financeLedger from './locales/en-gb/financeLedger.json'
import type financePayroll from './locales/en-gb/financePayroll.json'
import type financeSuppliers from './locales/en-gb/financeSuppliers.json'
import type firstAgentTutorial from './locales/en-gb/firstAgentTutorial.json'
import type firstBooksTutorial from './locales/en-gb/firstBooksTutorial.json'
import type firstChannelTutorial from './locales/en-gb/firstChannelTutorial.json'
import type firstCodingTicketTutorial from './locales/en-gb/firstCodingTicketTutorial.json'
import type firstComputerTutorial from './locales/en-gb/firstComputerTutorial.json'
import type firstCustomerTutorial from './locales/en-gb/firstCustomerTutorial.json'
import type firstInvoiceTutorial from './locales/en-gb/firstInvoiceTutorial.json'
import type firstKnowledgeSpaceTutorial from './locales/en-gb/firstKnowledgeSpaceTutorial.json'
import type firstNewsletterTutorial from './locales/en-gb/firstNewsletterTutorial.json'
import type firstOutreachTutorial from './locales/en-gb/firstOutreachTutorial.json'
import type firstProjectTutorial from './locales/en-gb/firstProjectTutorial.json'
import type firstTeamTutorial from './locales/en-gb/firstTeamTutorial.json'
import type firstWorkflowTutorial from './locales/en-gb/firstWorkflowTutorial.json'
import type googleWorkspaceGuide from './locales/en-gb/googleWorkspaceGuide.json'
import type modelsAndCostTutorial from './locales/en-gb/modelsAndCostTutorial.json'
import type ownAiModelTutorial from './locales/en-gb/ownAiModelTutorial.json'
import type personalAssistant from './locales/en-gb/personalAssistant.json'
import type phoneNumbersGuide from './locales/en-gb/phoneNumbersGuide.json'
import type scheduledAgentTutorial from './locales/en-gb/scheduledAgentTutorial.json'
import type securityGuide from './locales/en-gb/securityGuide.json'
import type siteAgentsGuide from './locales/en-gb/siteAgentsGuide.json'
import type taskSetsGuide from './locales/en-gb/taskSetsGuide.json'
import type teamFinance from './locales/en-gb/teamFinance.json'
import type dashboardsGuide from './locales/en-gb/dashboardsGuide.json'
import type demos from './locales/en-gb/demos.json'
import type developmentGuide from './locales/en-gb/developmentGuide.json'
import type devGuide from './locales/en-gb/devGuide.json'
import type docsChannels from './locales/en-gb/docsChannels.json'
import type docsClients from './locales/en-gb/docsClients.json'
import type docsCrm from './locales/en-gb/docsCrm.json'
import type docsNewsletters from './locales/en-gb/docsNewsletters.json'
import type docsOutreach from './locales/en-gb/docsOutreach.json'
import type employees from './locales/en-gb/employees.json'
import type documents from './locales/en-gb/documents.json'
import type download from './locales/en-gb/download.json'
import type eu from './locales/en-gb/eu.json'
import type executors from './locales/en-gb/executors.json'
import type family from './locales/en-gb/family.json'
import type familyHelp from './locales/en-gb/familyHelp.json'
import type familyStart from './locales/en-gb/familyStart.json'
import type executorSetup from './locales/en-gb/executorSetup.json'
import type folderSync from './locales/en-gb/folderSync.json'
import type hero from './locales/en-gb/hero.json'
import type home from './locales/en-gb/home.json'
import type inboxGuide from './locales/en-gb/inboxGuide.json'
import type industries from './locales/en-gb/industries.json'
import type industryIndex from './locales/en-gb/industryIndex.json'
import type installation from './locales/en-gb/installation.json'
import type localAi from './locales/en-gb/localAi.json'
import type localModelsGuide from './locales/en-gb/localModelsGuide.json'
import type marketing from './locales/en-gb/marketing.json'
import type mcp from './locales/en-gb/mcp.json'
import type microsoft365Guide from './locales/en-gb/microsoft365Guide.json'
import type newBusiness from './locales/en-gb/newBusiness.json'
import type newsletter from './locales/en-gb/newsletter.json'
import type peopleGuide from './locales/en-gb/peopleGuide.json'
import type privacy from './locales/en-gb/privacy.json'
import type projectManagement from './locales/en-gb/projectManagement.json'
import type projectsGuide from './locales/en-gb/projectsGuide.json'
import type sales from './locales/en-gb/sales.json'
import type salesAgentGuide from './locales/en-gb/salesAgentGuide.json'
import type scenes from './locales/en-gb/scenes.json'
import type sharedDocuments from './locales/en-gb/sharedDocuments.json'
import type signedInTeams from './locales/en-gb/signedInTeams.json'
import type siteAgents from './locales/en-gb/siteAgents.json'
import type softwareFactory from './locales/en-gb/softwareFactory.json'
import type softwareFactoryGuide from './locales/en-gb/softwareFactoryGuide.json'
import type spreadsheets from './locales/en-gb/spreadsheets.json'
import type support from './locales/en-gb/support.json'
import type tablesGuide from './locales/en-gb/tablesGuide.json'
import type teamsGuide from './locales/en-gb/teamsGuide.json'
import type terms from './locales/en-gb/terms.json'
import type pageMeta from './locales/en-gb/pageMeta.json'
import type workflowsGuide from './locales/en-gb/workflowsGuide.json'
import type yourSettings from './locales/en-gb/yourSettings.json'
import type usingNessie from './locales/en-gb/usingNessie.json'
import { useCopyLocale } from './locale-context'
import type { LocaleCode } from './locales'

export type Catalogs = {
  agentApprovalsTutorial: typeof agentApprovalsTutorial
  agentAutomations: typeof agentAutomations
  agentConversations: typeof agentConversations
  agents: typeof agents
  agentsGuide: typeof agentsGuide
  aiModelsGuide: typeof aiModelsGuide
  api: typeof api
  billingGuide: typeof billingGuide
  boardSourcesGuide: typeof boardSourcesGuide
  boardsGuide: typeof boardsGuide
  browsers: typeof browsers
  browsersGuide: typeof browsersGuide
  callsGuide: typeof callsGuide
  channelsGuide: typeof channelsGuide
  communication: typeof communication
  common: typeof common
  connect: typeof connect
  connectAiAppTutorial: typeof connectAiAppTutorial
  connectionsGuide: typeof connectionsGuide
  contact: typeof contact
  contactFormsGuide: typeof contactFormsGuide
  crm: typeof crm
  ctoEngineeringGuide: typeof ctoEngineeringGuide
  deepTestGuide: typeof deepTestGuide
  deepwaterGuide: typeof deepwaterGuide
  desktopAppGuide: typeof desktopAppGuide
  emailAddressesGuide: typeof emailAddressesGuide
  financeAgents: typeof financeAgents
  financeBank: typeof financeBank
  financeCash: typeof financeCash
  financeCompliance: typeof financeCompliance
  financeGuide: typeof financeGuide
  financeInvoicing: typeof financeInvoicing
  financeLedger: typeof financeLedger
  financePayroll: typeof financePayroll
  financeSuppliers: typeof financeSuppliers
  firstAgentTutorial: typeof firstAgentTutorial
  firstBooksTutorial: typeof firstBooksTutorial
  firstChannelTutorial: typeof firstChannelTutorial
  firstCodingTicketTutorial: typeof firstCodingTicketTutorial
  firstComputerTutorial: typeof firstComputerTutorial
  firstCustomerTutorial: typeof firstCustomerTutorial
  firstInvoiceTutorial: typeof firstInvoiceTutorial
  firstKnowledgeSpaceTutorial: typeof firstKnowledgeSpaceTutorial
  firstNewsletterTutorial: typeof firstNewsletterTutorial
  firstOutreachTutorial: typeof firstOutreachTutorial
  firstProjectTutorial: typeof firstProjectTutorial
  firstTeamTutorial: typeof firstTeamTutorial
  firstWorkflowTutorial: typeof firstWorkflowTutorial
  googleWorkspaceGuide: typeof googleWorkspaceGuide
  modelsAndCostTutorial: typeof modelsAndCostTutorial
  ownAiModelTutorial: typeof ownAiModelTutorial
  personalAssistant: typeof personalAssistant
  phoneNumbersGuide: typeof phoneNumbersGuide
  scheduledAgentTutorial: typeof scheduledAgentTutorial
  securityGuide: typeof securityGuide
  siteAgentsGuide: typeof siteAgentsGuide
  taskSetsGuide: typeof taskSetsGuide
  teamFinance: typeof teamFinance
  dashboardsGuide: typeof dashboardsGuide
  demos: typeof demos
  developmentGuide: typeof developmentGuide
  devGuide: typeof devGuide
  docsChannels: typeof docsChannels
  docsClients: typeof docsClients
  docsCrm: typeof docsCrm
  docsNewsletters: typeof docsNewsletters
  docsOutreach: typeof docsOutreach
  documents: typeof documents
  download: typeof download
  employees: typeof employees
  eu: typeof eu
  executors: typeof executors
  executorSetup: typeof executorSetup
  family: typeof family
  familyHelp: typeof familyHelp
  familyStart: typeof familyStart
  folderSync: typeof folderSync
  hero: typeof hero
  home: typeof home
  inboxGuide: typeof inboxGuide
  industries: typeof industries
  industryIndex: typeof industryIndex
  installation: typeof installation
  localAi: typeof localAi
  localModelsGuide: typeof localModelsGuide
  marketing: typeof marketing
  mcp: typeof mcp
  microsoft365Guide: typeof microsoft365Guide
  newBusiness: typeof newBusiness
  newsletter: typeof newsletter
  pageMeta: typeof pageMeta
  peopleGuide: typeof peopleGuide
  privacy: typeof privacy
  projectManagement: typeof projectManagement
  projectsGuide: typeof projectsGuide
  sales: typeof sales
  salesAgentGuide: typeof salesAgentGuide
  scenes: typeof scenes
  sharedDocuments: typeof sharedDocuments
  signedInTeams: typeof signedInTeams
  siteAgents: typeof siteAgents
  softwareFactory: typeof softwareFactory
  softwareFactoryGuide: typeof softwareFactoryGuide
  spreadsheets: typeof spreadsheets
  support: typeof support
  tablesGuide: typeof tablesGuide
  teamsGuide: typeof teamsGuide
  terms: typeof terms
  workflowsGuide: typeof workflowsGuide
  yourSettings: typeof yourSettings
  usingNessie: typeof usingNessie
}

export type Namespace = keyof Catalogs

export type CatalogLoaders = Record<string, () => Promise<unknown>>

// Filled by `sources.ts`, the one module that knows how the bundler finds the
// catalogs, so this one also runs where there is no bundler — under a test.
let loaders: CatalogLoaders = {}

/** Keys are `./locales/<code>/<namespace>.json`. */
export const registerCatalogs = (sources: CatalogLoaders) => {
  loaders = sources
}

const loaded = new Map<string, unknown>()
const loading = new Map<string, Promise<unknown>>()

const keyFor = (locale: LocaleCode, namespace: string) =>
  `./locales/${locale}/${namespace}.json`

export const loadNamespace = <N extends Namespace>(locale: LocaleCode, namespace: N): Promise<Catalogs[N]> => {
  const key = keyFor(locale, namespace)
  if (loaded.has(key)) return Promise.resolve(loaded.get(key) as Catalogs[N])
  let pending = loading.get(key)
  if (!pending) {
    const loader = loaders[key]
    if (!loader) return Promise.reject(new Error(`No ${namespace} catalog for ${locale}`))
    pending = loader().then((value) => {
      loaded.set(key, value)
      return value
    })
    loading.set(key, pending)
  }
  return pending as Promise<Catalogs[N]>
}

export const loadNamespaces = (locale: LocaleCode, namespaces: readonly Namespace[]) =>
  Promise.all(namespaces.map((namespace) => loadNamespace(locale, namespace)))

/** Every namespace there is, for the prerender. */
export const allNamespaces = (): Namespace[] => {
  const names = new Set<string>()
  for (const key of Object.keys(loaders)) {
    const match = key.match(/^\.\/locales\/en-gb\/(.+)\.json$/)
    if (match?.[1]) names.add(match[1])
  }
  return [...names] as Namespace[]
}

/** The namespaces a language has: all of them, less any published only in other languages. */
export const namespacesOf = (locale: LocaleCode): Namespace[] =>
  allNamespaces().filter((namespace) => keyFor(locale, namespace) in loaders)

/** A namespace already in memory, or `null` — for code that must not suspend. */
export const loadedNamespace = <N extends Namespace>(locale: LocaleCode, namespace: N): Catalogs[N] | null =>
  (loaded.get(keyFor(locale, namespace)) as Catalogs[N] | undefined) ?? null

/** The current language's copy for one namespace. Suspends until it has loaded. */
export const useCopy = <N extends Namespace>(namespace: N): Catalogs[N] => {
  const code = useCopyLocale()
  return loadedNamespace(code, namespace) ?? use(loadNamespace(code, namespace))
}

export type CopyGetter = <N extends Namespace>(namespace: N) => Catalogs[N]

const batches = new Map<string, Promise<unknown>>()

/**
 * Several namespaces at once, for code that picks the namespace from data —
 * a page's title lives in whichever catalog the page names. Suspends once
 * until they have all loaded, then hands back a getter.
 */
export const useNamespaces = (namespaces: readonly Namespace[]): CopyGetter => {
  const code = useCopyLocale()
  const missing = namespaces.filter((namespace) => !loadedNamespace(code, namespace))
  if (missing.length) {
    const key = `${code}:${[...missing].sort().join(',')}`
    let batch = batches.get(key)
    if (!batch) {
      batch = loadNamespaces(code, missing)
      batches.set(key, batch)
    }
    use(batch)
  }
  return <N extends Namespace>(namespace: N): Catalogs[N] => {
    const copy = loadedNamespace(code, namespace)
    if (!copy) throw new Error(`The ${namespace} catalog was read before it was requested`)
    return copy
  }
}

/** `{{name}}` placeholders filled from `values`; anything unmatched is left visible. */
export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/{{\s*(\w+)\s*}}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))
