import { readFileSync } from 'node:fs'

import { timingSafeEqual } from 'node:crypto'
import { safeFetch, sealSecret, AT_REST_SECRET_PURPOSE, type EncryptionKeyRingInput } from '@nessie/runtime'
import { matchesSessionSecretFingerprint } from './secret-session-fingerprint.js'

const REQUIRED_ENV = [
  'INFISICAL_API_URL',
  'INFISICAL_SERVICE_TOKEN',
  'INFISICAL_PROJECT_ID',
] as const

export class InfisicalVaultError extends Error {
  constructor(message: string, readonly code: 'NOT_CONFIGURED' | 'UNAVAILABLE') {
    super(message)
  }
}

type InfisicalSettings = {
  apiUrl: URL
  environment: string
  projectId: string
  serviceToken: string
}

export type InfisicalSecretNamespace = {
  organizationId: string
  scopeId: string
  scopeType: 'personal' | 'team' | 'project' | 'organization'
}

export const infisicalSecretPath = (namespace: InfisicalSecretNamespace): string =>
  `/nessie/${namespace.organizationId}/${namespace.scopeType}/${namespace.scopeId}`

/**
 * Where an org-scoped secret written before the workspace->team rename still
 * lives.
 *
 * The folder is derived from the scope type, and that enum value was
 * `workspace` until migration 20260903150000 renamed it to `organization`.
 * The migration moves database rows, not vault folders, so every secret
 * stored under the old name would otherwise become unreachable: rotate and
 * revoke would 404 and surface as "the vault could not complete this
 * operation", leaving the secret impossible to retire through the product.
 *
 * Only the two operations that address an *existing* secret consult this;
 * `put` always writes at the current path, so nothing new lands in the old
 * folder and the fallback drains as secrets are rotated. Null for every other
 * scope, whose folder name the rename never touched.
 */
const legacyInfisicalSecretPath = (namespace: InfisicalSecretNamespace): string | null =>
  namespace.scopeType === 'organization'
    ? `/nessie/${namespace.organizationId}/workspace/${namespace.scopeId}`
    : null

const infisicalNamespaceFolders = (namespace: InfisicalSecretNamespace): Array<{
  name: string
  path: string
}> => [
  { name: 'nessie', path: '/' },
  { name: namespace.organizationId, path: '/nessie' },
  { name: namespace.scopeType, path: `/nessie/${namespace.organizationId}` },
  { name: namespace.scopeId, path: `/nessie/${namespace.organizationId}/${namespace.scopeType}` },
]

const settingsFromEnv = (env: NodeJS.ProcessEnv = process.env): InfisicalSettings => {
  let token = env.INFISICAL_SERVICE_TOKEN?.trim()
  if (env.INFISICAL_SERVICE_TOKEN_FILE?.trim()) {
    try {
      token = readFileSync(env.INFISICAL_SERVICE_TOKEN_FILE, 'utf8').trim()
    } catch {
      token = undefined
    }
  }
  const missing = REQUIRED_ENV.filter((name) =>
    name === 'INFISICAL_SERVICE_TOKEN' ? !token : !env[name]?.trim(),
  )
  if (missing.length > 0) {
    throw new InfisicalVaultError(
      'Secrets are not configured for this deployment.',
      'NOT_CONFIGURED',
    )
  }
  let apiUrl: URL
  try {
    apiUrl = new URL(env.INFISICAL_API_URL as string)
  } catch {
    throw new InfisicalVaultError('Secrets are not configured for this deployment.', 'NOT_CONFIGURED')
  }
  if (apiUrl.protocol !== 'https:') {
    throw new InfisicalVaultError('Secrets are not configured for this deployment.', 'NOT_CONFIGURED')
  }
  return {
    apiUrl,
    environment: env.INFISICAL_ENVIRONMENT?.trim() || 'prod',
    projectId: env.INFISICAL_PROJECT_ID as string,
    serviceToken: token as string,
  }
}

const responseOk = async (response: Response): Promise<void> => {
  if (response.ok) return
  await response.body?.cancel().catch(() => undefined)
  throw new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')
}

const fetchInfisical = async (url: URL, init: RequestInit): Promise<Response> => {
  try {
    return await safeFetch(url, init, { credentialsPresent: true, maxRedirects: 0 })
  } catch (error) {
    if (error instanceof InfisicalVaultError) throw error
    throw new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')
  }
}

const folderAlreadyExists = async (
  response: Response,
  folder: { name: string; path: string },
): Promise<boolean> => {
  if (response.status === 409) {
    await response.body?.cancel().catch(() => undefined)
    return true
  }
  if (response.status !== 400) return false
  const body = await response.json().catch(() => undefined) as { message?: unknown } | undefined
  return body?.message === `Folder with name '${folder.name}' already exists in path '${folder.path}'`
}

/**
 * Narrow server-only Infisical boundary. Session reconciliation compares values
 * internally; authorized delivery returns only the existing purpose-bound seal.
 * One raw read leaves this class, `revealValue`, and only the person-only
 * reveal route calls it (docs/secret-management-spec.md → "Showing a secret").
 * A value never reaches a model, a tool or any other caller.
 */
export class InfisicalVault {
  readonly #settings: InfisicalSettings

  constructor(env?: NodeJS.ProcessEnv) {
    this.#settings = settingsFromEnv(env)
  }

  referenceFor(input: { name: string; namespace: InfisicalSecretNamespace }): string {
    return `infisical://${this.#settings.projectId}/${this.#settings.environment}${infisicalSecretPath(input.namespace)}/${input.name}`
  }

  /** Exact canonical location only; no imports, global reads or legacy-path fallback. */
  async #readSessionValue(input: { name: string; namespace: InfisicalSecretNamespace }): Promise<string | null> {
    const url = new URL(`/api/v4/secrets/${encodeURIComponent(input.name)}`, this.#settings.apiUrl)
    url.searchParams.set('projectId', this.#settings.projectId)
    url.searchParams.set('environment', this.#settings.environment)
    url.searchParams.set('secretPath', infisicalSecretPath(input.namespace))
    url.searchParams.set('type', 'shared')
    url.searchParams.set('viewSecretValue', 'true')
    url.searchParams.set('expandSecretReferences', 'false')
    url.searchParams.set('includeImports', 'false')
    const response = await fetchInfisical(url, { method: 'GET', headers: {
      Accept: 'application/json', Authorization: `Bearer ${this.#settings.serviceToken}`,
    }, signal: AbortSignal.timeout(10_000) })
    if (response.status === 404) { await response.body?.cancel(); return null }
    await responseOk(response)
    // Bound before JSON decoding. Neither the remote error nor its body escapes.
    const reader = response.body?.getReader()
    if (!reader) throw new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')
    const chunks: Uint8Array[] = []
    let length = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        length += part.value.byteLength
        if (length > 1_048_576) throw new Error('bounded')
        chunks.push(part.value)
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!body || typeof body !== 'object' || !('secret' in body)) throw new Error('shape')
      const secret = body.secret
      if (!secret || typeof secret !== 'object' || !('secretValue' in secret)
        || typeof secret.secretValue !== 'string' || !('secretKey' in secret) || secret.secretKey !== input.name
        || Buffer.byteLength(secret.secretValue) > 262_144) throw new Error('shape')
      return secret.secretValue
    } catch {
      throw new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')
    } finally {
      await reader.cancel().catch(() => undefined)
      for (const chunk of chunks) chunk.fill(0)
    }
  }

  /**
   * The value at exactly the row's stored location, for a person's reveal.
   * No legacy-folder fallback and no import: a row whose reference is not this
   * vault's canonical location for its namespace is refused.
   */
  async revealValue(input: {
    name: string; namespace: InfisicalSecretNamespace; vaultReference: string
  }): Promise<string> {
    if (input.vaultReference !== this.referenceFor(input)) {
      throw new InfisicalVaultError('The vault location has changed.', 'UNAVAILABLE')
    }
    const value = await this.#readSessionValue(input)
    if (value === null) throw new InfisicalVaultError('The saved secret is unavailable.', 'UNAVAILABLE')
    return value
  }

  /** Retry a preclaimed create at the SAME name. Never replace or compensate an uncertain write. */
  async reconcileSessionPut(input: {
    name: string; namespace: InfisicalSecretNamespace; value: string; vaultReference: string
  }): Promise<'saved' | 'conflict'> {
    if (input.vaultReference !== this.referenceFor(input)) {
      throw new InfisicalVaultError('The vault location has changed.', 'UNAVAILABLE')
    }
    const matches = (value: string): boolean => {
      const expected = Buffer.from(input.value, 'utf8')
      const actual = Buffer.from(value, 'utf8')
      try { return expected.length === actual.length && timingSafeEqual(expected, actual) }
      finally { expected.fill(0); actual.fill(0) }
    }
    const before = await this.#readSessionValue(input)
    if (before !== null) return matches(before) ? 'saved' : 'conflict'
    try { await this.put(input) } catch {
      // A transport failure can follow a committed POST. Read the same object;
      // an unavailable read leaves the durable claim pending for reconciliation.
      const after = await this.#readSessionValue(input)
      if (after !== null) return matches(after) ? 'saved' : 'conflict'
      throw new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')
    }
    const after = await this.#readSessionValue(input)
    if (after === null) throw new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')
    return matches(after) ? 'saved' : 'conflict'
  }

  /** Internal delivery primitive. The authorized session service owns one-use claims. */
  async sealSessionValue(input: {
    name: string; namespace: InfisicalSecretNamespace; vaultReference: string; encryption: EncryptionKeyRingInput
  }): Promise<string> {
    if (input.vaultReference !== this.referenceFor(input)) {
      throw new InfisicalVaultError('The vault location has changed.', 'UNAVAILABLE')
    }
    const value = await this.#readSessionValue(input)
    if (value === null) throw new InfisicalVaultError('The saved secret is unavailable.', 'UNAVAILABLE')
    return sealSecret(input.encryption, JSON.stringify({ secret: value }), AT_REST_SECRET_PURPOSE.executorSessionAnswer)
  }

  /** Reconcile a lost save without asking the person to resend the value. */
  async inspectSessionClaim(input: {
    name: string; namespace: InfisicalSecretNamespace; vaultReference: string;
    encryption: EncryptionKeyRingInput; target: unknown; fingerprint: string
  }): Promise<'absent' | 'saved' | 'conflict'> {
    if (input.vaultReference !== this.referenceFor(input)) {
      throw new InfisicalVaultError('The vault location has changed.', 'UNAVAILABLE')
    }
    const value = await this.#readSessionValue(input)
    if (value === null) return 'absent'
    return matchesSessionSecretFingerprint(input.encryption, input.target, value, input.fingerprint) ? 'saved' : 'conflict'
  }

  async #ensureNamespace(namespace: InfisicalSecretNamespace): Promise<void> {
    for (const folder of infisicalNamespaceFolders(namespace)) {
      const response = await fetchInfisical(new URL('/api/v2/folders', this.#settings.apiUrl), {
        body: JSON.stringify({
          environment: this.#settings.environment,
          name: folder.name,
          path: folder.path,
          projectId: this.#settings.projectId,
        }),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.#settings.serviceToken}`,
          'Content-Type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
      })
      // Infisical currently returns a specific 400 for this idempotent case;
      // accept 409 too so concurrent first writes remain safe across versions.
      if (await folderAlreadyExists(response, folder)) continue
      await responseOk(response)
    }
  }

  async put(input: {
    name: string
    value: string
    description?: string
    namespace: InfisicalSecretNamespace
  }): Promise<string> {
    await this.#ensureNamespace(input.namespace)
    const url = new URL(`/api/v4/secrets/${encodeURIComponent(input.name)}`, this.#settings.apiUrl)
    const response = await fetchInfisical(url, {
      body: JSON.stringify({
        environment: this.#settings.environment,
        projectId: this.#settings.projectId,
        secretComment: input.description ?? '',
        secretPath: infisicalSecretPath(input.namespace),
        secretValue: input.value,
        type: 'shared',
      }),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${this.#settings.serviceToken}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
    })
    await responseOk(response)
    return this.referenceFor(input)
  }

  /**
   * Address an existing secret, retrying once at the pre-rename folder when
   * the current one holds nothing under that name. Only a 404 retries: any
   * other failure is the vault's own and is reported as-is.
   */
  async #atExistingPath(
    namespace: InfisicalSecretNamespace,
    send: (secretPath: string) => Promise<Response>,
  ): Promise<void> {
    const response = await send(infisicalSecretPath(namespace))
    if (response.ok) return
    const legacyPath = legacyInfisicalSecretPath(namespace)
    if (response.status !== 404 || !legacyPath) {
      await responseOk(response)
      return
    }
    await response.body?.cancel().catch(() => undefined)
    await responseOk(await send(legacyPath))
  }

  async replace(input: {
    name: string
    value: string
    description?: string
    namespace: InfisicalSecretNamespace
  }): Promise<void> {
    const url = new URL(`/api/v4/secrets/${encodeURIComponent(input.name)}`, this.#settings.apiUrl)
    await this.#atExistingPath(input.namespace, (secretPath) => fetchInfisical(url, {
      body: JSON.stringify({
        environment: this.#settings.environment,
        projectId: this.#settings.projectId,
        secretComment: input.description ?? '',
        secretPath,
        secretValue: input.value,
        type: 'shared',
      }),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${this.#settings.serviceToken}`,
        'Content-Type': 'application/json',
      },
      method: 'PATCH',
      signal: AbortSignal.timeout(10_000),
    }))
  }

  async remove(input: { name: string; namespace: InfisicalSecretNamespace }): Promise<void> {
    const url = new URL(`/api/v4/secrets/${encodeURIComponent(input.name)}`, this.#settings.apiUrl)
    await this.#atExistingPath(input.namespace, (secretPath) => fetchInfisical(url, {
      body: JSON.stringify({
        environment: this.#settings.environment,
        projectId: this.#settings.projectId,
        secretPath,
        type: 'shared',
      }),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${this.#settings.serviceToken}`,
        'Content-Type': 'application/json',
      },
      method: 'DELETE',
      signal: AbortSignal.timeout(10_000),
    }))
  }
}
