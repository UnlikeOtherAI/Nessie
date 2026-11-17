import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * BambooHR (https://documentation.bamboohr.com/docs/getting-started). Each
 * company lives at `https://<companyDomain>.bamboohr.com/api/v1`, and a
 * person's API key is sent with Basic authentication as the user name, with
 * any password (`x`). BambooHR answers in XML unless asked for JSON, which the
 * shared sender always asks for. Every answer is limited to what the key's
 * user may see. This app only reads.
 */

const DATE = '^\\d{4}-\\d{2}-\\d{2}$'
const date = (required: boolean, description: string): ApiAppPropertyInput => ({
  type: 'string', in: 'query', required, maxLength: 10, pattern: DATE, description,
})
const FIELD = '[A-Za-z][A-Za-z0-9_]{0,63}|[0-9]{1,10}'

export const bamboohr = {
  slug: 'bamboohr',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000013',
  name: 'BambooHR',
  vendor: 'BambooHR',
  website: 'https://www.bamboohr.com',
  documentation: 'https://documentation.bamboohr.com/docs/getting-started',
  categories: ['productivity'],
  listing: {
    shortDescription: 'Let your agents read your BambooHR company directory, employee records and time off.',
    longDescription: 'Connect BambooHR with your company domain and an API key. Your agents can read the company\'s '
      + 'details and employee directory, read the fields of one employee record, list time off requests and see '
      + 'who is out. They cannot change anything. BambooHR shows them only what the user whose key you use may see.',
    tags: ['hr', 'human resources', 'employees', 'time off', 'people'],
    aliases: ['bamboohr', 'bamboo hr', 'bamboo'],
  },
  auth: { method: 'basic', username: { from: 'credential' }, password: { from: 'fixed', value: 'x' } },
  connectionFields: [{
    key: 'companyDomain', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'yourcompany',
    required: true,
  }],
  baseUrl: 'https://{companyDomain}.bamboohr.com/api/v1',
  operations: [
    {
      name: 'company_get', title: 'Read the company', effect: 'read', method: 'GET', path: '/company_information',
      description: 'Read the company\'s legal and display name, address, phone number and time zone.',
      input: {},
    },
    {
      name: 'directory_get', title: 'Read the employee directory', effect: 'read', method: 'GET',
      path: '/employees/directory',
      description: 'Read the company\'s published employee directory: each employee\'s id, name, job title, '
        + 'department, location, work email and phone, as the company chose to publish them.',
      input: {
        only_current: { type: 'boolean', in: 'query', param: 'onlyCurrent', required: false,
          description: 'true (the default) leaves out people whose start date is still in the future.' },
      },
    },
    {
      name: 'employee_get', title: 'Read an employee\'s fields', effect: 'read', method: 'GET', path: '/employees/{id}',
      description: 'Read chosen fields of one employee\'s record. Fields the key\'s user may not see are left out. Use '
        + 'id 0 for the key\'s own user.',
      input: {
        id: { type: 'integer', in: 'path', required: true, minimum: 0, maximum: 9_999_999_999,
          description: 'The employee\'s id, from directory_get.' },
        fields: { type: 'string', in: 'query', required: true, maxLength: 4000, pattern: `^(${FIELD})(,(${FIELD}))*$`,
          description: 'Field names, comma-separated, such as firstName,lastName,jobTitle,department,hireDate,'
            + 'supervisor,workEmail,location,employmentHistoryStatus.' },
      },
    },
    {
      name: 'time_off_requests_list', title: 'List time off requests', effect: 'read', method: 'GET',
      path: '/time_off/requests',
      description: 'List time off requests that overlap a date range, with each request\'s employee, dates, type, '
        + 'amount and status.',
      input: {
        start: date(true, 'First day of the range, such as 2026-12-01.'),
        end: date(true, 'Last day of the range, such as 2026-12-31.'),
        status: { type: 'string', in: 'query', required: false, maxLength: 60,
          pattern: '^(approved|denied|superceded|requested|canceled)(,(approved|denied|superceded|requested|canceled))*$',
          description: 'Only these statuses, comma-separated: approved, denied, superceded, requested, canceled.' },
        employee_id: { type: 'string', in: 'query', param: 'employeeId', required: false, maxLength: 10,
          pattern: '^[0-9]{1,10}$', description: 'Only requests of this employee id.' },
        action: { type: 'string', in: 'query', required: false, maxLength: 10, enum: ['view', 'approve', 'myRequests'],
          description: 'view (the default): requests the key\'s user can see; approve: requests they can approve; '
            + 'myRequests: their own.' },
      },
    },
    {
      name: 'whos_out_list', title: 'See who is out', effect: 'read', method: 'GET', path: '/time_off/whos_out',
      description: 'List the employees who are out and the company holidays in a date range, sorted by date. Defaults '
        + 'to the next 14 days.',
      input: {
        start: date(false, 'First day, such as 2026-12-01. Defaults to today.'),
        end: date(false, 'Last day. Defaults to 14 days after start.'),
      },
    },
  ],
  check: { operation: 'company_get', arguments: {} },
} satisfies ApiAppDefinitionInput
