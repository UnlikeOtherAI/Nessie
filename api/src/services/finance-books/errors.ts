export class FinanceBooksError extends Error {
  override readonly name = 'FinanceBooksError'
  constructor(public readonly status: number, public readonly code: string) { super(code) }
}
export const booksFailure = (status: number, reason: string): never => {
  throw new FinanceBooksError(status, 'FINANCE_BOOKS_' + reason.toUpperCase())
}
