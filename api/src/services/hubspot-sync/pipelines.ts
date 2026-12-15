import { z } from 'zod'
import type { HubSpotSyncGroup } from '@nessie/schemas'
import { HubSpotSyncError } from './protocol.js'

const Pipelines = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      stages: z.array(z.object({ id: z.string(), label: z.string() })),
    }),
  ),
})
export const hubSpotStages = async (request: (path: string) => Promise<unknown>, group: HubSpotSyncGroup) => {
  if (group !== 'deals' && group !== 'tickets') return []
  return Pipelines.parse(await request(`/crm/v3/pipelines/${group}`)).results.flatMap((pipeline) =>
    pipeline.stages.map((stage) => ({
      id: stage.id,
      label: `${pipeline.label}: ${stage.label}`,
      pipelineId: pipeline.id,
    })),
  )
}
export const withHubSpotPipeline = async (
  request: (path: string) => Promise<unknown>,
  group: HubSpotSyncGroup,
  values: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  const stageKey = group === 'deals' ? 'dealstage' : group === 'tickets' ? 'hs_pipeline_stage' : null
  const pipelineKey = group === 'deals' ? 'pipeline' : 'hs_pipeline'
  if (!stageKey || !values[stageKey]) return values
  const matches = (await hubSpotStages(request, group)).filter((stage) => stage.id === values[stageKey])
  if (matches.length !== 1 || (values[pipelineKey] && values[pipelineKey] !== matches[0]!.pipelineId)) {
    throw new HubSpotSyncError('OPTION_MAPPING_REQUIRED')
  }
  return { ...values, [pipelineKey]: matches[0]!.pipelineId }
}
