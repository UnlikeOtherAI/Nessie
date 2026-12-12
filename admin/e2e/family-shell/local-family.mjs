// A signed-in family team on a local install, for the family shell's journey
// and for every agent building a family section after it.
//
//   export DATABASE_URL=postgresql://…   # a migrated local database
//   NESSIE_API_PORT=5564 NESSIE_ADMIN_PORT=5565 pnpm --filter @nessie/admin family:local
//
// It starts the API (local mode) and the admin on this worktree's ports, or
// reuses them when they already answer; signs in, through the one-time owner
// bootstrap on a fresh database (owner family-local@example.test, password
// below) or the localhost dev-login otherwise; and makes the signed-in team a
// family with `pnpm --filter @nessie/api team:interface`. Then it prints the
// sign-in details and keeps the servers running until Ctrl+C. Recipe and
// timings: docs/plans/2026-11-17-family-teams/build.md → As built → Wave 1.
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

export const FAMILY_OWNER = {
  displayName: 'Sarah Carter',
  email: 'family-local@example.test',
  password: 'family-local-password',
}

const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

const signIn = async (apiServer) => {
  const bootstrapToken = readBootstrapToken(apiServer)
  if (bootstrapToken) {
    const result = await request('/api/auth/bootstrap', {
      body: { bootstrapToken, ...FAMILY_OWNER }, method: 'POST',
    })
    return { origin: 'bootstrap', token: result.token }
  }
  return { origin: 'dev-login', token: (await request('/api/auth/dev-login')).token }
}

/** Set a local team's interface through the API package's development command. */
export const setTeamInterface = (teamId, teamInterface) => {
  if (!/^[0-9a-f-]{36}$/i.test(teamId) || !['work', 'family'].includes(teamInterface)) {
    throw new Error(`Refusing team:interface for ${teamId} → ${teamInterface}`)
  }
  // pnpm is a .cmd shim on Windows, which Node starts only through a shell;
  // both arguments were checked above, so the command line is fixed text.
  const output = execSync(
    `pnpm --filter @nessie/api --silent team:interface --team ${teamId} --set ${teamInterface}`,
    { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl() } },
  )
  if (!output.includes(`${teamId}: ${teamInterface}`)) {
    throw new Error(`team:interface did not report ${teamInterface}: ${output}`)
  }
}

/** Sign in on the local install: the session's token, the signed-in person and their selected team. */
export const prepareLocalSession = async (apiServer) => {
  if (!databaseUrl()) throw new Error('Export DATABASE_URL for the local database first')
  const session = await signIn(apiServer)
  const me = await request('/api/auth/me', { token: session.token })
  const teamId = me?.context.teamId
  if (!teamId) throw new Error('The signed-in session has no selected team')
  return { ...session, me, teamId }
}

/** Sign in and make the signed-in team a family. */
export const prepareLocalFamily = async (apiServer) => {
  const session = await prepareLocalSession(apiServer)
  setTeamInterface(session.teamId, 'family')
  return session
}

const main = async () => {
  const started = Date.now()
  const api = await startApi()
  const admin = await startAdmin()
  const family = await prepareLocalFamily(api)
  console.log([
    '',
    `Family team ${family.teamId} is ready after ${Math.round((Date.now() - started) / 1000)} s `
      + `(signed in through ${family.origin}).`,
    family.origin === 'bootstrap'
      ? `Open ${ADMIN_URL}/login and sign in with ${FAMILY_OWNER.email} / ${FAMILY_OWNER.password}`
      : `Open ${ADMIN_URL}/login and sign in as ${family.me.user.email}, the database's first owner `
        + `(password ${FAMILY_OWNER.password} if this command or the journey created it).`,
    `Make it a work team again with: pnpm --filter @nessie/api team:interface --team ${family.teamId} --set work`,
    'Ctrl+C stops the servers this command started.',
  ].filter(Boolean).join('\n'))
  const stop = async () => {
    await Promise.all([stopProcess(admin), stopProcess(api)])
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
