import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { billingCyclesListV2JsonSchema, billingCycleDetailV2JsonSchema,
  billingCustomerInvoicesListV1JsonSchema, billingCustomerInvoiceDetailV1JsonSchema,
  type BillingCyclesListV2, type BillingCycleDetailV2,
  type BillingCustomerInvoicesListV1, type BillingCustomerInvoiceDetailV1 } from '@unlikeotherai/billing-statement-protocol'
import type { ApiResponseDataSchema } from '@nessie/client-core'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const contract = <T>(schema: object): ApiResponseDataSchema<T> => {
  const validate = ajv.compile<T>(schema)
  return { safeParse: (input) => validate(input)
    ? { success: true, data: input }
    : { success: false, error: { flatten: () => validate.errors } } }
}
export const billingCyclesContract = contract<BillingCyclesListV2>(billingCyclesListV2JsonSchema)
export const billingCycleContract = contract<BillingCycleDetailV2>(billingCycleDetailV2JsonSchema)
export const billingInvoicesContract = contract<BillingCustomerInvoicesListV1>(billingCustomerInvoicesListV1JsonSchema)
export const billingInvoiceContract = contract<BillingCustomerInvoiceDetailV1>(billingCustomerInvoiceDetailV1JsonSchema)
