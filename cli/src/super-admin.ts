import { loadConfig } from '@nessie/config'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { CliExpectedError } from './expected-error.js'

const COMMANDS = [
  'grant-super-admin',
  'revoke-super-admin',
  'list-super-admins',
] as const

type SuperAdminCommand = typeof COMMANDS[number]
type PrismaClient = ReturnType<typeof getPrismaClient>
type ListedSuperAdmin = {
  id: string
  uoaSub: string | null
  displayName: string | null
  email: string | null
}

export const superAdminHelpLines = [
  'nessie grant-super-admin <email|uoa:subject|user:id>',
  'nessie revoke-super-admin <email|uoa:subject|user:id>',
  'nessie list-super-admins',
]

export const isSuperAdminCommand = (
  command: string | undefined,
): command is SuperAdminCommand =>
  typeof command === 'string' && (COMMANDS as readonly string[]).includes(command)

const requireSelector = (args: string[], usage: string): string => {
  const [selector, ...extra] = args
  if (!selector || extra.length > 0) {
    throw new CliExpectedError(`Usage: ${usage}`)
  }

  return selector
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

export const formatSuperAdminReference = (user: ListedSuperAdmin): string => {
  if (user.uoaSub) return `uoa:${user.uoaSub}`
  const reference = user.email ?? `user:${user.id}`
  return user.displayName ? `${reference} (${user.displayName})` : reference
}

export const resolveSuperAdminSelector = async (
  prisma: Pick<PrismaClient, 'user'>, selector: string,
): Promise<ListedSuperAdmin> => {
  const value = selector.trim()
  const prefix = value.startsWith('uoa:') ? 'uoa' : value.startsWith('user:') ? 'user' : 'email'
  const reference = prefix === 'email' ? value : value.slice(prefix.length + 1)
  if (!reference || reference !== reference.trim()) throw new Error('An exact account reference is required.')
  const where = prefix === 'uoa' ? { uoaSub: reference }
    : prefix === 'user' ? { id: reference } : { email: reference, uoaSub: null }
  const users = await prisma.user.findMany({ where, take: 2,
    select: { id: true, uoaSub: true, displayName: true, email: true } })
  if (users.length === 0) throw new Error(`No account found for ${value}.`)
  if (users.length !== 1) throw new Error(`Account reference ${value} is ambiguous; use user:<id>.`)
  return users[0]!
}

export const setSuperAdmin = async (
  prisma: PrismaClient, selector: string, superAdmin: boolean,
): Promise<void> => {
  const exactSelector = selector.trim()
  const user = await resolveSuperAdminSelector(prisma, exactSelector)

  const changed = await prisma.user.updateMany({
    data: { superAdmin },
    where: { id: user.id, uoaSub: user.uoaSub,
      ...(!exactSelector.startsWith('uoa:') && !exactSelector.startsWith('user:') ? { email: exactSelector } : {}) },
  })
  if (changed.count !== 1) throw new Error('The account reference changed; resolve it again before changing authority.')

  const action = superAdmin ? 'Granted' : 'Revoked'
  console.log(`${action} platform super-admin for ${formatSuperAdminReference(user)}.`)
}

const listSuperAdmins = async (prisma: PrismaClient): Promise<void> => {
  const users = await prisma.user.findMany({
    orderBy: {
      email: 'asc',
    },
    select: {
      id: true,
      uoaSub: true,
      displayName: true,
      email: true,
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
    console.log(formatSuperAdminReference(user))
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
          requireSelector(args, 'nessie grant-super-admin <email|uoa:subject|user:id>'),
          true,
        )
        return
      case 'revoke-super-admin':
        await setSuperAdmin(
          prisma,
          requireSelector(args, 'nessie revoke-super-admin <email|uoa:subject|user:id>'),
          false,
        )
        return
      case 'list-super-admins':
        if (args.length > 0) {
          throw new CliExpectedError('Usage: nessie list-super-admins')
        }
        await listSuperAdmins(prisma)
        return
    }
  } finally {
    await disconnectPrismaClient()
  }
}
