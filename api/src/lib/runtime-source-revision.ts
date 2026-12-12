/** Deployment copies this server-owned value from the verified image's OCI label. */
export const resolveRuntimeSourceRevision = (
  env: NodeJS.ProcessEnv = process.env,
): string | null => {
  const revision = env.NESSIE_SOURCE_REVISION?.trim()
  return revision && /^[a-f0-9]{40}$/.test(revision) ? revision : null
}
