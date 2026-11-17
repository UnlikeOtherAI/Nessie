import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * QuickBooks Online Accounting API
 * (https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/account),
 * production, minor version 75: Intuit dropped 1–74 on 1 August 2025 and
 * answers every request as 75. A person signs in with Intuit OAuth 2
 * (endpoints from https://developer.api.intuit.com/.well-known/openid_configuration,
 * which accepts the client secret in the request body). Every call names the
 * company (realm) the sign-in was granted for; Intuit sends that id to the
 * redirect, not in the token response, so the person enters their company id
 * as a connection field and it stands in the base address.
 *
 * QuickBooks has no draft invoices: a created invoice is in the books at once,
 * so creating one is a write the person approves. Nothing here emails it.
 */

const DATE = '^\\d{4}-\\d{2}-\\d{2}$'
const date = (description: string, path?: string): ApiAppPropertyInput => ({
  type: 'string', in: path ? 'body' : 'query', required: false, maxLength: 10, pattern: DATE, description,
  ...(path ? { path } : {}),
})
const ref = (path: string, required: boolean, description: string): ApiAppPropertyInput => ({
  type: 'string', in: 'body', path, required, minLength: 1, maxLength: 20, pattern: '^[0-9]{1,20}$', description,
})
const MINOR_VERSION = { minorversion: 75 }

export const quickbooksOnline = {
  slug: 'quickbooks-online',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000010',
  name: 'QuickBooks Online',
  vendor: 'Intuit',
  website: 'https://quickbooks.intuit.com',
  documentation: 'https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/account',
  categories: ['finance'],
  listing: {
    shortDescription: 'Let your agents read QuickBooks Online records and reports, and create invoices.',
    longDescription: 'Sign in to QuickBooks Online and enter your company ID. Your agents can look up customers, '
      + 'invoices, bills, payments, items and accounts, and run the profit and loss, balance sheet and cash flow '
      + 'reports. They can create an invoice after you approve it; QuickBooks has no draft invoices, so an approved '
      + 'invoice goes straight into your books. Nessie does not email invoices.',
    tags: ['accounting', 'bookkeeping', 'invoices', 'reports', 'finance'],
    aliases: ['quickbooks', 'quickbooks online', 'qbo', 'intuit quickbooks'],
  },
  auth: {
    method: 'oauth2',
    authorizationUrl: 'https://appcenter.intuit.com/connect/oauth2',
    tokenUrl: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
    scopes: ['com.intuit.quickbooks.accounting'],
    clientSource: 'operator_or_instance',
  },
  connectionFields: [{
    key: 'companyId', kind: 'company_id', pattern: '^[0-9]{1,20}$', example: '9130355377388236', required: true,
  }],
  baseUrl: 'https://quickbooks.api.intuit.com/v3/company/{companyId}',
  operations: [
    {
      name: 'company_get', title: 'Read the company', effect: 'read', method: 'GET', path: '/query',
      description: 'Read the QuickBooks company this connection is for: its name, legal name, address, country and '
        + 'fiscal year start.',
      input: {},
      fixed: { query: { query: 'select * from CompanyInfo', ...MINOR_VERSION } },
    },
    {
      name: 'query', title: 'Look up records', effect: 'read', method: 'GET', path: '/query',
      description: 'Read records with a QuickBooks query, such as "select * from Invoice where Balance > \'0\' '
        + 'maxresults 50" or "select * from Customer where DisplayName like \'Acme%\'". Entities include Customer, '
        + 'Vendor, Invoice, Bill, Payment, Estimate, Item and Account. Queries only read; returns at most 1,000 rows, '
        + 'use startposition and maxresults to page.',
      input: {
        query: { type: 'string', in: 'query', required: true, minLength: 8, maxLength: 4000,
          pattern: '^\\s*[Ss][Ee][Ll][Ee][Cc][Tt]\\s', description: 'The query, starting with select.' },
      },
      fixed: { query: MINOR_VERSION },
    },
    {
      name: 'report_get', title: 'Run a report', effect: 'read', method: 'GET', path: '/reports/{report}',
      description: 'Run a financial report for a date range and return its rows and totals.',
      input: {
        report: { type: 'string', in: 'path', required: true, maxLength: 13,
          enum: ['ProfitAndLoss', 'BalanceSheet', 'CashFlow'],
          description: 'ProfitAndLoss, BalanceSheet or CashFlow.' },
        start_date: date('First day of the range, such as 2026-01-01.'),
        end_date: date('Last day of the range, such as 2026-10-31.'),
        accounting_method: { type: 'string', in: 'query', required: false, maxLength: 7, enum: ['Accrual', 'Cash'],
          description: 'Accrual or Cash. Defaults to the company\'s own setting.' },
      },
      fixed: { query: MINOR_VERSION },
    },
    {
      name: 'invoice_create', title: 'Create an invoice', effect: 'write', method: 'POST', path: '/invoice',
      description: 'Create an invoice for a customer with its lines. It is recorded in the books at once and is not '
        + 'emailed. The person is asked to approve each invoice first. Returns the invoice with its id and number.',
      input: {
        customer_id: ref('CustomerRef.value', true, 'Id of the customer, from a Customer query.'),
        lines: { type: 'array', in: 'body', path: 'Line', required: true, minItems: 1, maxItems: 100,
          description: 'The invoice lines, each for one product or service.',
          items: { type: 'object', fixed: { DetailType: 'SalesItemLineDetail' }, properties: {
            item_id: { type: 'string', path: 'SalesItemLineDetail.ItemRef.value', required: true, maxLength: 20,
              pattern: '^[0-9]{1,20}$', description: 'Id of the product or service, from an Item query.' },
            amount: { type: 'number', path: 'Amount', required: true, minimum: -1_000_000_000, maximum: 1_000_000_000,
              description: 'The line total, quantity times unit price, such as 150.00.' },
            quantity: { type: 'number', path: 'SalesItemLineDetail.Qty', required: false, minimum: 0,
              maximum: 1_000_000_000, description: 'How many.' },
            unit_price: { type: 'number', path: 'SalesItemLineDetail.UnitPrice', required: false,
              minimum: -1_000_000_000, maximum: 1_000_000_000, description: 'Price per unit.' },
            description: { type: 'string', path: 'Description', required: false, maxLength: 4000,
              description: 'What the line is for.' },
          } } },
        txn_date: date('The invoice date. Defaults to today.', 'TxnDate'),
        due_date: date('When payment is due. Defaults to the customer\'s terms.', 'DueDate'),
        memo: { type: 'string', in: 'body', path: 'CustomerMemo.value', required: false, maxLength: 1000,
          description: 'A message to the customer, printed on the invoice.' },
        private_note: { type: 'string', in: 'body', path: 'PrivateNote', required: false, maxLength: 4000,
          description: 'A note only your company sees.' },
      },
      fixed: { query: MINOR_VERSION },
    },
  ],
  check: { operation: 'company_get', arguments: {} },
} satisfies ApiAppDefinitionInput
