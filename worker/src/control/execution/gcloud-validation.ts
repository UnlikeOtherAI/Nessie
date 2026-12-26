/**
 * Strict CLI-argument validation and custom-delimiter encoding for `gcloud`.
 *
 * Every user- or template-supplied value passed to `gcloud` is validated before
 * spawning the subprocess so no flag injection (leading `-`), provider-ref
 * delimiter smuggling (`:`), or `--metadata` / `--set-env-vars` delimiter
 * injection (`,` / `^`) can reach the CLI.
 */

const GCLOUD_IDENTIFIER = /^[a-z0-9][a-z0-9-]{0,62}$/
const GCLOUD_RESOURCE_PATH = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/
const GCLOUD_IMAGE_REF = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,511}$/
const GCLOUD_SERVICE_ACCOUNT = /^[a-zA-Z0-9][a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+$/
const GCLOUD_SCOPE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/
const GCLOUD_TAG = /^[a-z][a-z0-9-]{0,62}$/
const GCLOUD_NON_NEGATIVE_INT = /^\d{1,6}$/
const GCLOUD_ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/
const GCLOUD_METADATA_KEY = /^[A-Za-z0-9_-]{1,128}$/

const CUSTOM_DELIMITERS = ['@', '|', ';', '~', ':', '!', '#']

const assertNoControlChars = (value: string, label: string): void => {
  // `execFile` invokes `gcloud` without a shell, so multi-line metadata values
  // (`startup-script`, `ssh-keys`, `user-data`) are safe; only NUL bytes are invalid.
  if (value.includes('\0')) {
    throw new Error(`GCLOUD_INVALID_${label.toUpperCase()}`)
  }
}

export const assertGcloudIdentifier = (value: string, label: string): string => {
  if (!GCLOUD_IDENTIFIER.test(value)) {
    throw new Error(`GCLOUD_INVALID_${label.toUpperCase()}`)
  }
  return value
}

export const assertGcloudResourcePath = (value: string, label: string): string => {
  if (!GCLOUD_RESOURCE_PATH.test(value) || value.includes('..')) {
    throw new Error(`GCLOUD_INVALID_${label.toUpperCase()}`)
  }
  return value
}

export const assertGcloudImageRef = (value: string): string => {
  if (!GCLOUD_IMAGE_REF.test(value)) {
    throw new Error('GCLOUD_INVALID_IMAGE')
  }
  return value
}

export const assertGcloudServiceAccount = (value: string): string => {
  if (!GCLOUD_SERVICE_ACCOUNT.test(value)) {
    throw new Error('GCLOUD_INVALID_SERVICE_ACCOUNT')
  }
  return value
}

export const assertGcloudScopes = (scopes: readonly string[]): string[] =>
  scopes.map((scope) => {
    if (!GCLOUD_SCOPE.test(scope)) {
      throw new Error('GCLOUD_INVALID_SCOPE')
    }
    return scope
  })

export const assertGcloudTags = (tags: readonly string[]): string[] =>
  tags.map((tag) => {
    if (!GCLOUD_TAG.test(tag)) {
      throw new Error('GCLOUD_INVALID_TAG')
    }
    return tag
  })

export const assertGcloudNumericFlag = (value: string, label: string): string => {
  if (!GCLOUD_NON_NEGATIVE_INT.test(value)) {
    throw new Error(`GCLOUD_INVALID_${label.toUpperCase()}`)
  }
  return value
}

/**
 * Encode `KEY=VALUE` pairs for `--set-env-vars` / `--metadata`.
 *
 * Uses gcloud's `^<delim>^` alternate-delimiter syntax whenever any value
 * contains `,` or starts with `^`, preventing delimiter smuggling into
 * additional key/value pairs (such as `startup-script` or `ssh-keys`).
 */
export const encodeGcloudKeyValueFlag = (
  record: Record<string, string>,
  kind: 'env' | 'metadata',
): string => {
  const keyPattern = kind === 'env' ? GCLOUD_ENV_KEY : GCLOUD_METADATA_KEY
  const entries = Object.entries(record).map(([key, value]) => {
    if (!keyPattern.test(key)) {
      throw new Error(`GCLOUD_INVALID_${kind.toUpperCase()}_KEY`)
    }
    assertNoControlChars(value, `${kind}_value`)
    return `${key}=${value}`
  })
  const needsCustomDelimiter = entries.some(
    (entry) => entry.includes(',') || entry.includes('^'),
  )
  if (!needsCustomDelimiter) {
    return entries.join(',')
  }
  const delimiter = CUSTOM_DELIMITERS.find((candidate) =>
    entries.every((entry) => !entry.includes(candidate)),
  )
  if (!delimiter) {
    throw new Error(`GCLOUD_${kind.toUpperCase()}_DELIMITER_UNAVAILABLE`)
  }
  return `^${delimiter}^${entries.join(delimiter)}`
}

export const buildGcloudRunJobArgs = (input: {
  env: Record<string, string>
  image: string
  jobName: string
  maxRetries?: string
  projectId: string
  region: string
  tasks?: string
}): { deployArgs: string[]; executeArgs: string[] } => {
  const jobName = assertGcloudIdentifier(input.jobName, 'job_name')
  const projectId = assertGcloudIdentifier(input.projectId, 'project_id')
  const region = assertGcloudIdentifier(input.region, 'region')
  const image = assertGcloudImageRef(input.image)
  const deployArgs = [
    'run', 'jobs', 'deploy', jobName,
    '--project', projectId, '--region', region, '--image', image,
    '--quiet', '--format=json',
  ]
  if (Object.keys(input.env).length > 0) {
    deployArgs.push('--set-env-vars', encodeGcloudKeyValueFlag(input.env, 'env'))
  }
  if (input.tasks) {
    deployArgs.push('--tasks', assertGcloudNumericFlag(input.tasks, 'tasks'))
  }
  if (input.maxRetries) {
    deployArgs.push('--max-retries', assertGcloudNumericFlag(input.maxRetries, 'max_retries'))
  }
  return {
    deployArgs,
    executeArgs: [
      'run', 'jobs', 'execute', jobName,
      '--project', projectId, '--region', region,
      '--wait', '--quiet', '--format=json',
    ],
  }
}
