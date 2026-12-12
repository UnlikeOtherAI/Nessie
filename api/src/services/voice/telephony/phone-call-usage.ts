import type { PrismaClient } from '@prisma/client'

/** One selected team's provider-backed telephone totals, with each leg rounded separately. */
export const readPhoneCallUsage = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; month: string;
}) => {
  const [year, number] = input.month.split('-').map(Number)
  const from = new Date(Date.UTC(year!, number! - 1, 1))
  const to = new Date(Date.UTC(year!, number!, 1))
  const rows = await prisma.$queryRaw<Array<{ participant: string | null; calls: bigint;
    duration: bigint; billedMinutes: bigint; credits: { toString(): string }; pending: bigint }>>`
    SELECT CASE WHEN c.direction = 'outbound' THEN c.initiated_by_subject ELSE c.caller_subject END AS participant,
      count(*) AS calls, coalesce(sum(c.duration_seconds), 0)::bigint AS duration,
      coalesce(sum(coalesce(ceil(c.duration_seconds::numeric / 60), 0)
        + coalesce(ceil(NULLIF(c.transfer->>'durationSeconds', '')::numeric / 60), 0)), 0)::bigint AS "billedMinutes",
      coalesce(sum(coalesce(c.consumed_credits, 0)
        + coalesce(NULLIF(c.transfer->>'consumedCredits', '')::numeric, 0)), 0) AS credits,
      count(*) FILTER (WHERE c.billing_state NOT IN ('settled', 'released')
        OR (c.transfer_id IS NOT NULL AND coalesce(c.transfer_billing_state, '') NOT IN ('settled', 'released'))) AS pending
    FROM phone_calls c
    WHERE c.organization_id = ${input.organizationId}::uuid
      AND c.team_id = ${input.teamId}::uuid
      AND c.created_at >= ${from} AND c.created_at < ${to}
    GROUP BY participant ORDER BY duration DESC, participant ASC
  `
  return { month: input.month, people: rows.map(row => ({ subject: row.participant,
    calls: Number(row.calls), connectedSeconds: Number(row.duration),
    billedMinutes: Number(row.billedMinutes), phoneCredits: row.credits.toString(),
    unsettledCalls: Number(row.pending) })) }
}
