import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type { ValidateFunction } from 'ajv'
import {
  billingOrganisationFinancialV1Schemas,
  type BillingOrganisationFinancialTypes,
} from '@unlikeotherai/billing-statement-protocol'
import { invalidUoaBillingResponse } from './uoa-billing-client.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
type Key = keyof BillingOrganisationFinancialTypes
const validators = Object.fromEntries(Object.entries(billingOrganisationFinancialV1Schemas)
  .map(([key, schema]) => [key, ajv.compile(schema)])) as Record<Key, ValidateFunction>

/** Compile only on the server; the browser never needs code generation. */
export const parseOrganisationFinancial = <K extends Key>(
  key: K, value: unknown,
): BillingOrganisationFinancialTypes[K] => {
  if (!validators[key](value)) return invalidUoaBillingResponse(`an invalid organisation billing ${key}`)
  return value as BillingOrganisationFinancialTypes[K]
}
