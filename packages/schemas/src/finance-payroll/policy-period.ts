// Each jurisdiction owns its effective dates, tables, rounding rules and eligibility.
export interface PayrollPolicyPeriod {
  readonly country: string
  readonly currency: string
  readonly version: string
  readonly effectiveFrom: string
  readonly effectiveThrough: string
}
