import { FIRST_PARTY_TOOL_EFFECT_META_KEY, type FirstPartyToolEffect } from '@nessie/schemas'

/**
 * The Xero connector's tools, in MCP tool shape. They are projected into the
 * tool registry exactly as a probed connector's are, so each is granted per
 * agent against a fingerprint of this descriptor and a changed descriptor is
 * granted again. `_meta[FIRST_PARTY_TOOL_EFFECT_META_KEY]` classifies each
 * tool `read` or `draft` for the drafts-only boundary; a read tool also says
 * `readOnlyHint: true`, and a draft tool says `false`, so the class is part of
 * what a grant pins.
 *
 * The input schemas mirror `xero-inputs.ts`; a test holds the two together.
 */

export type XeroToolName =
  | 'organisation_get'
  | 'accounts_list'
  | 'tax_rates_list'
  | 'contacts_search'
  | 'bills_list'
  | 'bill_get'
  | 'contact_create'
  | 'bill_draft_create'
  | 'bill_draft_update'
  | 'bill_attach'

export type XeroToolDescriptor = {
  name: XeroToolName
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: Record<string, unknown>
  _meta: Record<string, unknown>
}

const GUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
const id = (description: string) => ({ type: 'string', pattern: GUID_PATTERN, description })
const date = (description: string) => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description })
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const READ = { readOnlyHint: true }
const DRAFT = { readOnlyHint: false, destructiveHint: false }
const effect = (value: FirstPartyToolEffect) => ({ [FIRST_PARTY_TOOL_EFFECT_META_KEY]: value })

const BILL_LINE = object({
  description: { type: 'string', minLength: 1, maxLength: 4000, description: 'What was bought, as on the invoice.' },
  quantity: { type: 'number', description: 'Defaults to 1. May not be zero.' },
  unitAmount: { type: 'number', description: 'Price per unit, at most four decimal places.' },
  accountCode: { type: 'string', maxLength: 10, description: 'An account code from accounts_list.' },
  taxType: { type: 'string', maxLength: 50, description: 'A taxType from tax_rates_list.' },
}, ['description', 'unitAmount'])

const BILL_FIELDS = {
  contactId: id('The supplier\'s contactId, from contacts_search or contact_create.'),
  date: date('The invoice date, YYYY-MM-DD.'),
  dueDate: date('When it is due, YYYY-MM-DD.'),
  reference: { type: 'string', maxLength: 255, description: 'The supplier\'s own invoice number.' },
  currency: { type: 'string', pattern: '^[A-Z]{3}$', description: 'ISO currency code; defaults to the base currency.' },
  amountsIncludeTax: { type: 'boolean', description: 'True when unit amounts already include tax.' },
  lines: { type: 'array', minItems: 1, maxItems: 100, items: BILL_LINE },
}

const DRAFT_NOTE = 'The result is a DRAFT in Xero: nothing is approved, sent or paid, and a person must do that in Xero.'

export const XERO_TOOL_DESCRIPTORS: readonly XeroToolDescriptor[] = [
  {
    name: 'organisation_get',
    title: 'Read organisation',
    description: 'Read the connected Xero organisation: name, legal name, base currency, country, tax '
      + 'number, sales-tax basis and period, and financial year end. Read it before choosing a currency '
      + 'or a tax treatment.',
    inputSchema: object({}),
    annotations: READ,
    _meta: effect('read'),
  },
  {
    name: 'accounts_list',
    title: 'List accounts',
    description: 'List the chart of accounts: each account\'s code, name, type, class and default tax type. '
      + 'Use a returned code as a bill line\'s accountCode; never guess one. Archived accounts are left out '
      + 'unless includeArchived is true.',
    inputSchema: object({ includeArchived: { type: 'boolean' } }),
    annotations: READ,
    _meta: effect('read'),
  },
  {
    name: 'tax_rates_list',
    title: 'List tax rates',
    description: 'List the tax rates: each rate\'s name, taxType and effective rate, and whether it applies '
      + 'to expenses. Use a returned taxType on bill lines; never invent one. Archived rates are left out '
      + 'unless includeArchived is true.',
    inputSchema: object({ includeArchived: { type: 'boolean' } }),
    annotations: READ,
    _meta: effect('read'),
  },
  {
    name: 'contacts_search',
    title: 'Find contacts',
    description: 'Find contacts by name (matched case-insensitively against name, email and contact '
      + 'number) or by exact tax number. Returns each contact\'s contactId, name, tax number, email and '
      + 'whether it is a supplier, 50 to a page. Search before contact_create so a supplier is not made twice.',
    inputSchema: object({
      name: { type: 'string', minLength: 1, maxLength: 255 },
      taxNumber: { type: 'string', maxLength: 50 },
      page: { type: 'integer', minimum: 1 },
    }),
    annotations: READ,
    _meta: effect('read'),
  },
  {
    name: 'bills_list',
    title: 'List bills',
    description: 'List supplier bills, newest first, 50 to a page, filtered by statuses, contact, date range '
      + 'or reference (the supplier\'s invoice number). Check here for the same supplier, reference and date '
      + 'before drafting a bill.',
    inputSchema: object({
      statuses: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', enum: ['DRAFT', 'SUBMITTED', 'AUTHORISED', 'PAID', 'VOIDED', 'DELETED'] },
      },
      contactId: id('Only this supplier\'s bills.'),
      dateFrom: date('Bills dated on or after this day.'),
      dateTo: date('Bills dated on or before this day.'),
      reference: { type: 'string', maxLength: 255, description: 'Text in the bill\'s reference.' },
      page: { type: 'integer', minimum: 1 },
    }),
    annotations: READ,
    _meta: effect('read'),
  },
  {
    name: 'bill_get',
    title: 'Read bill',
    description: 'Read one supplier bill: its contact, dates, reference, currency, whether amounts include '
      + 'tax, every line, totals, status and attached files.',
    inputSchema: object({ billId: id('The billId, from bills_list or bill_draft_create.') }, ['billId']),
    annotations: READ,
    _meta: effect('read'),
  },
  {
    name: 'contact_create',
    title: 'Create contact',
    description: 'Create a supplier contact with a name and, optionally, a tax number and email. Names are '
      + 'unique in Xero, so search first. Nothing else about a contact, such as bank details, can be set.',
    inputSchema: object({
      name: { type: 'string', minLength: 1, maxLength: 255 },
      taxNumber: { type: 'string', maxLength: 50 },
      email: { type: 'string', format: 'email', maxLength: 255 },
    }, ['name']),
    annotations: DRAFT,
    _meta: effect('draft'),
  },
  {
    name: 'bill_draft_create',
    title: 'Create draft bills',
    description: 'Create one to twenty supplier bills. Each names its contact, date, optional due date, '
      + 'reference (the supplier\'s invoice number), currency, whether amounts include tax, its lines and a '
      + 'sourceKey saying where it came from; the result lists each bill\'s outcome by sourceKey. Repeating '
      + 'the same sourceKeys within six minutes returns the first answer instead of making duplicates; after '
      + `that, check bills_list first. ${DRAFT_NOTE}`,
    inputSchema: object({
      bills: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        items: object({
          ...BILL_FIELDS,
          sourceKey: { type: 'string', minLength: 1, maxLength: 200, description: 'Unique per purchase.' },
        }, ['contactId', 'date', 'amountsIncludeTax', 'lines', 'sourceKey']),
      },
    }, ['bills']),
    annotations: DRAFT,
    _meta: effect('draft'),
  },
  {
    name: 'bill_draft_update',
    title: 'Change draft bill',
    description: 'Change a supplier bill that is still a DRAFT: its contact, dates, reference, currency, '
      + 'whether amounts include tax, or its lines (lines given replace every existing line). A bill that is '
      + `not a draft is refused. ${DRAFT_NOTE}`,
    inputSchema: object({ billId: id('The draft bill to change.'), ...BILL_FIELDS }, ['billId']),
    annotations: DRAFT,
    _meta: effect('draft'),
  },
  {
    name: 'bill_attach',
    title: 'Attach file to draft bill',
    description: 'Attach a stored file, by its attachment id, to a supplier bill that is still a DRAFT, '
      + 'optionally under another file name. Files over 10 MB are refused. The file goes from storage '
      + 'straight to Xero; its contents are not returned here.',
    inputSchema: object({
      billId: id('The draft bill.'),
      attachmentId: id('The stored file\'s attachment id.'),
      fileName: { type: 'string', minLength: 1, maxLength: 200 },
    }, ['billId', 'attachmentId']),
    annotations: DRAFT,
    _meta: effect('draft'),
  },
]
