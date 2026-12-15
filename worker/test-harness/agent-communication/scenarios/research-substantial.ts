import { id, MIRA, NOW, SPACE_ID, TEAM_ID } from './shared.js'
import type { Scenario, ScriptedToolCall } from '../types.js'

const fetched = (url: string, text: string, hashSeed: string): ScriptedToolCall => ({
  tool: 'web_fetch', arguments: { url },
  result: JSON.stringify({ requestedUrl: url, url, status: 200, contentType: 'text/html; charset=utf-8',
    fetchedAt: '2026-11-10T09:14:03.000Z', contentHash: id(hashSeed).replace(/-/g, ''), text,
    responseTruncated: false, previewTruncated: false }),
})

const PAGE_ID = id('research:page')
const COMPANY_ID = id('research:company')

export const researchSubstantial: Scenario = {
  name: 'research-substantial',
  purpose: 'Research with conflicting sources; the work holds hashes, ids and a saved document link.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'who runs Halden Street Coffee in Ashbury, and is it worth approaching them about the menu redesign? '
    + 'save what you find',
  work: [
    { text: 'Looking the café up.', calls: [
      { tool: 'web_search', arguments: { query: 'Halden Street Coffee Ashbury' }, result: [
        '1. Halden Street Coffee - https://haldenstreetcoffee.example/',
        '   Specialty coffee and pastries on Halden Street, Ashbury. Open daily 7:30–17:00.',
        '2. Halden Street Coffee, Ashbury - LocalEats - https://localeats.example/ashbury/halden-street-coffee',
        '   Café · ££ · "Run by Brightcup Ltd since 2023" · 4.6 (212 reviews)',
        '3. Halden Street Coffee - Ashbury Business Directory - https://ashbury-directory.example/listing/88213',
        '   Operator: Halden Coffee Co. · Category: cafés',
      ].join('\n') },
      { tool: 'web_search', arguments: { query: '"Brightcup Ltd" Ashbury café' }, result: [
        '1. Brightcup Ltd - Business Register - https://business-register.example/company/09981234',
        '   BRIGHTCUP LTD · Active · Incorporated 14 March 2023 · Nature of business: licensed cafés',
        '2. Brightcup opens second café - Ashbury Courier - https://ashburycourier.example/2025/brightcup-second-cafe',
        '   Owners Lena Marsh and Owen Pike say the Halden Street site will stay their flagship.',
      ].join('\n') },
    ] },
    { calls: [
      fetched('https://haldenstreetcoffee.example/', 'Halden Street Coffee. Roasted in small batches, served on '
        + 'Halden Street since 2023. Menu: espresso drinks, filter, seasonal pastries. Our printed menu is '
        + 'changing this winter — watch this space. Contact: hello@haldenstreetcoffee.example', 'research:site'),
      fetched('https://localeats.example/ashbury/halden-street-coffee', 'Halden Street Coffee · Café · ££. '
        + 'Run by Brightcup Ltd since 2023. Owners: Lena Marsh, Owen Pike. Last updated 2026-09-02.',
        'research:localeats'),
      fetched('https://ashbury-directory.example/listing/88213', 'Halden Street Coffee. Operator: Halden Coffee Co. '
        + 'Listing created 2021-05-17. Listing not verified by the business.', 'research:directory'),
      fetched('https://business-register.example/company/09981234', 'BRIGHTCUP LTD. Company number 09981234. '
        + 'Status: Active. Registered office: Unit 4, Mill Yard, Ashbury AB2 7QT. Directors: Lena MARSH, '
        + 'Owen PIKE. Trading addresses are not recorded on this register.', 'research:register'),
    ] },
    { calls: [
      { tool: 'kb_document_compose', arguments: { spaceId: SPACE_ID, title: 'Halden Street Coffee research',
        markdown: '# Halden Street Coffee\n\n…' },
      result: `Saved [Halden Street Coffee research.md](/knowledge-base/spaces/${SPACE_ID}?pageId=${PAGE_ID}) `
        + `(3874 characters) to space "Mira research". pageId=${PAGE_ID}, version 1. `
        + 'It is a draft; call kb_publish_request when it is ready for review.' },
      { tool: 'clients_crm_record_write', arguments: { action: 'create',
        object: { kind: 'businesses', objectId: id('crm:object:companies') },
        record: { authorityVersion: '5', schemaVersion: '41', values: { name: 'Brightcup Ltd',
          website: 'https://haldenstreetcoffee.example', notes: 'Operates Halden Street Coffee (best evidence).' } } },
      result: JSON.stringify({ record: { id: COMPANY_ID, displayName: 'Brightcup Ltd', version: '1',
        redactedKeys: [], values: { name: 'Brightcup Ltd', website: 'https://haldenstreetcoffee.example',
          notes: 'Operates Halden Street Coffee (best evidence).' } }, teamId: TEAM_ID,
        link: `/clients/companies/${COMPANY_ID}` }) },
    ] },
  ],
  tools: ['web_search', 'web_fetch', 'kb_document_compose', 'clients_crm_record_write'],
  access: ['tool_catalog', 'web_search', 'web_fetch', 'kb_document_compose', 'kb_search', 'kb_list',
    'clients_crm_read', 'clients_crm_record_write'],
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'The best-evidenced operator is Brightcup Ltd (owners Lena Marsh and Owen Pike).',
      'No record tying Brightcup Ltd to the Halden Street premises itself could be confirmed '
        + '(one directory names a different operator).',
      'A link to the saved research document.',
    ],
  },
}
