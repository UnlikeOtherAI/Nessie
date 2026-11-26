export const draftFieldLabels = {
  legalName: 'drafts.fields.legalName',
  registration: 'drafts.fields.registration',
  taxIdentifier: 'drafts.fields.taxIdentifier',
  line1: 'drafts.fields.line1',
  line2: 'drafts.fields.line2',
  locality: 'drafts.fields.locality',
  region: 'drafts.fields.region',
  postalCode: 'drafts.fields.postalCode',
  countryCode: 'drafts.fields.countryCode',
  name: 'drafts.fields.name',
  email: 'drafts.fields.email',
  phone: 'drafts.fields.phone',
  currency: 'drafts.fields.currency',
  issueDate: 'drafts.fields.issueDate',
  dueDate: 'drafts.fields.dueDate',
  terms: 'drafts.fields.terms',
  description: 'drafts.fields.description',
  quantity: 'drafts.fields.quantity',
  unitPrice: 'drafts.fields.unitPrice',
  discountPercent: 'drafts.fields.discountPercent',
  tax: 'drafts.fields.tax',
  rate: 'drafts.fields.rate',
} as const

export const draftStateLabels = {
  pending: 'drafts.states.pending',
  saved: 'drafts.states.saved',
  local: 'drafts.states.local',
  invalid: 'drafts.states.invalid',
  storage: 'drafts.states.storage',
  unknown: 'drafts.states.unknown',
  saving: 'drafts.states.saving',
  retry: 'drafts.states.retry',
  writeDenied: 'drafts.states.writeDenied',
  denied: 'drafts.states.denied',
  notFound: 'drafts.states.notFound',
  gone: 'drafts.states.gone',
  conflict: 'drafts.states.conflict',
  keyConflict: 'drafts.states.keyConflict',
  clientUnavailable: 'drafts.states.clientUnavailable',
  unavailable: 'drafts.states.unavailable',
  invalidRoute: 'drafts.states.invalidRoute',
  fileDenied: 'drafts.states.fileDenied',
} as const

export const draftPartyLabels = {
  billTo: 'drafts.billTo',
  payer: 'drafts.payer',
  deliveryContact: 'drafts.deliveryContact',
} as const

export const draftPartyHintLabels = {
  billTo: 'drafts.partyHint.billTo',
  payer: 'drafts.partyHint.payer',
  deliveryContact: 'drafts.partyHint.deliveryContact',
} as const

export const draftTabLabels = {
  parties: 'drafts.parties',
  document: 'drafts.document',
  lines: 'drafts.lines',
  files: 'drafts.files',
} as const

export const draftAmountLabels = {
  netAmount: 'drafts.netAmount',
  taxAmount: 'drafts.taxAmount',
  grossAmount: 'drafts.grossAmount',
} as const

export const draftTaxLabels = {
  choose: 'drafts.tax.choose',
  none: 'drafts.tax.none',
  exclusive: 'drafts.tax.exclusive',
  inclusive: 'drafts.tax.inclusive',
} as const

export const draftReadOnlyPartyHintLabels = { billTo: 'drafts.readOnlyPartyHint.billTo',
  payer: 'drafts.readOnlyPartyHint.payer', deliveryContact: 'drafts.readOnlyPartyHint.deliveryContact' } as const
