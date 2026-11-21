import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'

export type AtRestSecretRotationResult = Record<string, {
  conflicts: number
  rotated: number
}>

export class AtRestSecretRotationError extends Error {
  constructor(store: string, cause: unknown) {
    super(`[at-rest-secret-rotation] ${store} could not be authenticated and re-encrypted.`)
    this.name = 'AtRestSecretRotationError'
    this.cause = cause
  }
}

export type RotationCounts = { conflicts: number; rotated: number }
export type Page<T, Cursor = string> = { id: Cursor; row: T }

export const packedReplacement = (
  encryption: EncryptionKeyRingInput,
  purpose: string,
  packed: string,
): string => sealSecret(encryption, openSecret(encryption, packed, purpose), purpose)

export const rotatePages = async <T, Cursor = string>(
  store: string,
  load: (after: Cursor | null) => Promise<Array<Page<T, Cursor>>>,
  rotate: (row: T) => Promise<boolean>,
  counts: RotationCounts,
): Promise<void> => {
  let after: Cursor | null = null
  while (true) {
    const page = await load(after)
    if (page.length === 0) return
    for (const item of page) {
      try {
        if (await rotate(item.row)) counts.rotated += 1
        else counts.conflicts += 1
      } catch (error) {
        throw new AtRestSecretRotationError(store, error)
      }
    }
    after = page.at(-1)?.id ?? null
  }
}

export const countsFor = (
  result: AtRestSecretRotationResult,
  store: string,
): RotationCounts => (result[store] = { conflicts: 0, rotated: 0 })
