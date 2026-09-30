import type { PoolClient } from 'pg'
import { selectLearningCohortConfiguration } from './learning-cohort.js'

export class LegacyLearningWriteBlocked extends Error {
  constructor() { super('legacy_learning_write_disabled_by_cohort') }
}
export type LegacyLearningScope = {
  organizationId: string; userId: string; threadId: string; agentIds: readonly string[]
}

/** A cohort gate only: it grants no source, identity or write authorization. */
export const mayWriteLegacyLearning = async (
  client: Pick<PoolClient, 'query'>, input: LegacyLearningScope,
): Promise<boolean> => {
  const thread = await client.query<{ team_id: string; visibility: string }>(
    `SELECT c.team_id,c.visibility::text FROM threads t JOIN channels c ON c.id=t.channel_id
     WHERE t.id=$1::uuid AND c.organization_id=$2::uuid FOR SHARE OF t,c`, [input.threadId, input.organizationId])
  const channel = thread.rows[0]
  if (!channel) return false
  const configs = await client.query<{ agent_id: string; scope: string; mode: string }>(
    `SELECT agent_id,scope,mode FROM learning_cohorts WHERE organization_id=$1::uuid
     AND agent_id=ANY($2::uuid[]) AND ((scope='personal' AND user_id=$3::uuid AND team_id=$4::uuid)
     OR (scope='shared' AND user_id IS NULL AND team_id=$4::uuid))`,
    [input.organizationId, input.agentIds, input.userId, channel.team_id])
  return input.agentIds.every(agentId => {
    const config = selectLearningCohortConfiguration(
      configs.rows.filter(row => row.agent_id === agentId), channel.visibility)
    return !config || config.mode === 'legacy'
  })
}

/** Call only inside the final write transaction; covers first-time configuration inserts too. */
export const guardLegacyLearningWrite = async (
  client: Pick<PoolClient, 'query'>, input: LegacyLearningScope,
): Promise<void> => {
  await client.query('LOCK TABLE learning_cohorts IN SHARE MODE')
  if (!(await mayWriteLegacyLearning(client, input))) throw new LegacyLearningWriteBlocked()
}
