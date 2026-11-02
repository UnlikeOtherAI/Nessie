/** No upstream payload/message is persisted; an unknown write is never retried automatically. */
export class CustomerImportWriteError extends Error {
  override readonly name = 'CustomerImportWriteError'
  constructor(readonly definite: boolean, readonly code: string) { super(code) }
}
