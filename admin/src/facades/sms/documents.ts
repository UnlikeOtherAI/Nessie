import type { SmsApplication } from './contracts'

export const smsDocumentMatches = (requirement: SmsApplication['requirements'][number], kind: string): boolean =>
  requirement.documentTypes.some((type) => type.value === kind)

/** Encode locally for the authenticated upload API; never keep evidence bytes in query state or storage. */
export const smsDocumentContent = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('Document read failed'))
  reader.onload = () => {
    if (typeof reader.result !== 'string' || !reader.result.includes(',')) reject(new Error('Document read failed'))
    else resolve(reader.result.slice(reader.result.indexOf(',') + 1))
  }
  reader.readAsDataURL(file)
})
