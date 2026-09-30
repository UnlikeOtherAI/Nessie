export class CustomerImportError extends Error {
  override readonly name = 'CustomerImportError'
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
