import { parseArgs } from 'node:util'

import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'

/**
 * Read or set a person's platform safeguarding-reviewer flag
 * (docs/standards/safeguarding-review.md → "The reviewers' page"). Granted
 * out-of-band, as `superAdmin` is; the flag opens Super users › Safeguarding
 * only together with `superAdmin`.
 *
 *   pnpm --filter @nessie/api safeguarding:reviewer --user <user id>
 *   pnpm --filter @nessie/api safeguarding:reviewer --user <user id> --set on|off
 *
 * Export `DATABASE_URL` first. It prints the person's two flags after the change.
 */

const usage = 'Usage: safeguarding:reviewer --user <user id> [--set on|off]'

const main = async (): Promise<void> => {
  const { values } = parseArgs({ options: { user: { type: 'string' }, set: { type: 'string' } } })
  if (!values.user || (values.set !== undefined && values.set !== 'on' && values.set !== 'off')) throw new Error(usage)
  const prisma = getPrismaClient()
  try {
    const select = { id: true, superAdmin: true, safeguardingReviewer: true } as const
    const user = values.set === undefined
      ? await prisma.user.findUnique({ where: { id: values.user }, select })
      : await prisma.user.update({ where: { id: values.user }, data: { safeguardingReviewer: values.set === 'on' }, select })
    if (!user) throw new Error(`User ${values.user} does not exist.`)
    console.log(`${user.id}: superAdmin=${user.superAdmin} safeguardingReviewer=${user.safeguardingReviewer}`)
  } finally {
    await disconnectPrismaClient()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
