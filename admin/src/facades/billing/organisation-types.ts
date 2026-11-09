import type { BillingOrganisationFinancialTypes as Financial } from '@unlikeotherai/billing-statement-protocol'

export type OrganisationCycles = Financial['cycles_list_response']
export type OrganisationCycle = Financial['cycle_detail_response']
export type OrganisationInvoices = Financial['invoices_list_response']
export type OrganisationInvoice = Financial['invoice_detail_response']
export type OrganisationPurchaseStatus = Financial['purchase_status_response']
export type OrganisationCancellationPreview = Financial['cancellation_preview_response']
export type OrganisationCancellationConfirmation = Financial['cancellation_confirmation_response']
export type OrganisationAddons = Financial['addons_response']
export type OrganisationAddonCancellationPreview = Financial['addon_cancellation_preview_response']
export type OrganisationAddonCancellationConfirmation = Financial['addon_cancellation_confirmation_response']
export type BillingHistoryMode = 'live' | 'sandbox'
