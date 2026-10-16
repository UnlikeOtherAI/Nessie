/**
 * Why the CRM definitely refused a record, where its answer says: it needs a
 * person's approval first, it will not let this person write it, or a value is
 * not one it takes. A signup the CRM refused is listed under that reason.
 */
export type CustomerImportRefusal = 'approval' | 'denied' | 'invalid'

/** No upstream payload/message is persisted; an unknown write is never retried automatically. */
export class CustomerImportWriteError extends Error {
  override readonly name = 'CustomerImportWriteError'
  constructor(readonly definite: boolean, readonly code: string, readonly refusal: CustomerImportRefusal | null = null) {
    super(code)
  }
}
