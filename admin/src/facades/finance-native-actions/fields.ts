export type NativeField = { key: string; control?: 'calendar'; options?: readonly string[]; optional?: boolean }
export const invoiceFieldGroups: readonly (readonly NativeField[])[] = [
  [
    { key: 'debtorEstablishedCountryCode', options: ['GB', 'CZ'] },
    { key: 'placeOfSupplyCountryCode', options: ['GB', 'CZ'] },
    { key: 'recipientKind', options: ['business', 'consumer', 'public_authority'] },
    { key: 'supplyKind', options: ['goods', 'services', 'other'] },
    { key: 'supplyStatus', options: ['completed', 'advance', 'continuous', 'instalment', 'other'] },
    { key: 'discountTreatment', options: ['none', 'unconditional_before_tax', 'conditional', 'other'] },
    { key: 'earlierPaymentOrInvoice', options: ['yes', 'no'] },
    { key: 'supplyDate', control: 'calendar' }, { key: 'taxPointDate', control: 'calendar', optional: true },
  ],
  [
    { key: 'taxTreatment', options: ['non_registered_domestic', 'domestic_standard', 'reduced', 'zero',
      'exempt', 'reverse_charge', 'out_of_scope', 'unknown'] },
    { key: 'recipientTaxIdentifierStatus', options: ['not_allocated', 'allocated', 'unknown'] },
    { key: 'recipientTaxIdentifierValue', optional: true },
    { key: 'dueDateBasis', options: ['agreed_date', 'statutory_trigger_unknown', 'other'] },
    { key: 'electronicRecipientAgreement', options: ['yes', 'no'] },
    { key: 'plannedAvailabilityDate', control: 'calendar' },
  ],
  [
    { key: 'accountingPeriodEnd', control: 'calendar' }, { key: 'vatPeriodEnd', control: 'calendar', optional: true },
    { key: 'retentionExtensionThrough', control: 'calendar', optional: true }, { key: 'legalHold', options: ['yes', 'no'] },
  ],
]
export const creditFieldGroups: readonly (readonly NativeField[])[] = [
  [
    { key: 'correctionCase', options: ['agreed_price_reduction', 'increase', 'tax_error', 'bad_debt', 'void', 'other'] },
    { key: 'reason' }, { key: 'issueDate', control: 'calendar' }, { key: 'eventDate', control: 'calendar' },
    { key: 'vatStatusUnchanged', options: ['yes', 'no'] }, { key: 'refundOrOffsetDate', control: 'calendar', optional: true },
  ],
  invoiceFieldGroups[2]!,
]
export const nativeActionFieldNames = [...invoiceFieldGroups.flat(), ...creditFieldGroups.flat()]
  .map(field => field.key)
