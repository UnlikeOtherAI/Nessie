import { loadConfig } from '@nessie/config'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'

const COMMANDS = [
  'grant-super-admin',
  'revoke-super-admin',
  'list-super-admins',
] as const

type SuperAdminCommand = typeof COMMANDS[number]
type PrismaClient = ReturnType<typeof getPrismaClient>
export type ListedSuperAdmin = {
  displayName: string | null
  email: string | null
  id: string
}

export type SuperAdminTarget =
  | { kind: 'email'; value: string }
  | { kind: 'user-id'; value: string }
  | { kind: 'uoa-subject'; value: string }

export const superAdminHelpLines = [
  'nessie grant-super-admin <email | --user-id <id> | --uoa-subject <sub>>',
  'nessie revoke-super-admin <email | --user-id <id> | --uoa-subject <sub>>',
  'nessie list-super-admins',
]

export const isSuperAdminCommand = (
  command: string | undefined,
): command is SuperAdminCommand =>
  typeof command === 'string' && (COMMANDS as readonly string[]).includes(command)

export const parseSuperAdminTarget = (args: string[], usage: string): SuperAdminTarget => {
  if (args.length === 2 && args[1]) {
    if (args[0] === '--user-id' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args[1])) {
      return { kind: 'user-id', value: args[1] }
    }
    if (args[0] === '--uoa-subject') return { kind: 'uoa-subject', value: args[1] }
  }
  if (args[0]?.startsWith('--')) throw new Error(`Usage: ${usage}`)
  const [email, ...extra] = args
  if (!email || extra.length > 0) {
    throw new Error(`Usage: ${usage}`)
  }

  return { kind: 'email', value: email }
}

const createPrismaClient = (): PrismaClient => {
  const config = loadConfig()
  const databaseUrl = process.env.DATABASE_URL ?? config.database.url
  process.env.DATABASE_URL = databaseUrl

  return getPrismaClient({
    connectionLimit: config.database.poolMax,
    log: config.mode === 'local' ? ['warn', 'error'] : ['error'],
  })
}

export const formatSuperAdminUser = (user: ListedSuperAdmin): string =>
  user.displayName
    ? `${user.email ?? user.id} (${user.displayName})`
    : user.email ?? user.id

const setSuperAdmin = async (
  prisma: PrismaClient,
  target: SuperAdminTarget,
  superAdmin: boolean,
): Promise<void> => {
  const user = await prisma.user.findUnique({
    select: {
      displayName: true,
      email: true,
      id: true,
    },
    where: target.kind === 'email' ? { email: target.value }
      : target.kind === 'user-id' ? { id: target.value } : { uoaSub: target.value },
  })

  if (!user) {
    const label = target.kind === 'email' ? 'email'
      : target.kind === 'user-id' ? 'id' : 'UOA subject'
    throw new Error(`No user found with ${label} ${target.value}.`)
  }

  await prisma.user.update({
    data: {
      superAdmin,
    },
    where: {
      id: user.id,
    },
  })

  const action = superAdmin ? 'Granted' : 'Revoked'
  console.log(`${action} platform super-admin for ${formatSuperAdminUser(user)}.`)
}

const listSuperAdmins = async (prisma: PrismaClient): Promise<void> => {
  const users = await prisma.user.findMany({
    orderBy: {
      email: 'asc',
    },
    select: {
      displayName: true,
      email: true,
      id: true,
    },
    where: {
      superAdmin: true,
    },
  })

  if (users.length === 0) {
    console.log('No platform super-admins.')
    return
  }

  for (const user of users) {
    console.log(formatSuperAdminUser(user))
  }
}

export const runSuperAdminCommand = async (
  command: SuperAdminCommand,
  args: string[],
): Promise<void> => {
  const prisma = createPrismaClient()
  try {
    switch (command) {
      case 'grant-super-admin':
        await setSuperAdmin(
          prisma,
          parseSuperAdminTarget(args, 'nessie grant-super-admin <email | --user-id <id> | --uoa-subject <sub>>'),
          true,
        )
        return
      case 'revoke-super-admin':
        await setSuperAdmin(
          prisma,
          parseSuperAdminTarget(args, 'nessie revoke-super-admin <email | --user-id <id> | --uoa-subject <sub>>'),
          false,
        )
        return
      case 'list-super-admins':
        if (args.length > 0) {
          throw new Error('Usage: nessie list-super-admins')
        }
        await listSuperAdmins(prisma)
        return
    }
  } finally {
    await disconnectPrismaClient()
  }
}
