export class GeneralLedgerError extends Error {
  constructor(readonly reason: 'invalid' | 'not_found' | 'conflict' | 'closed' | 'unbalanced' | 'unmapped') {
    super('FINANCE_GL_' + reason.toUpperCase())
  }
}
