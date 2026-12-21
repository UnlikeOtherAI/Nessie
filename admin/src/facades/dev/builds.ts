import { devSnapshot } from '../../lib/dev-snapshots'
import { BUILD_EVIDENCE_HEADER, DevBuildReportSchema, DevBuildStopResult, type DevBuildStop, type DevBuildReport } from '@nessie/schemas'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation, useAdmittedQuery } from '../shared/api-hooks'
import { devKeys } from './keys'

export const displayBuildReport = (report: DevBuildReport): DevBuildReport => ({
  ...report, jobs: report.jobs.map(job => ({ ...job, stop: null })),
})

const root = '/api/v1/executors/dev/builds'
export const useBuildReport = (id?: string, enabled = true) => {
  const { generation } = useTeamContentContext()
  return useAdmittedQuery({
    ...devSnapshot(devKeys.builds(generation, id), DevBuildReportSchema, displayBuildReport),
    enabled,
    queryKey: generation => devKeys.builds(String(generation), id),
    queryFn: api => api.get(id ? root + '/' + encodeURIComponent(id) : root, DevBuildReportSchema,
      { [BUILD_EVIDENCE_HEADER]: '1' }),
    refetchInterval: 5000, refetchIntervalInBackground: false, retry: false, staleTime: 2000,
  })
}

export const useStopBuild = (id: string) => {
  const context = String(useTeamContentContext().generation)
  return useApiMutation({
    retry: false,
    invalidate: [devKeys.builds(context), devKeys.builds(context, id)],
    mutationFn: (api, proof: DevBuildStop) =>
      api.post(root + '/' + encodeURIComponent(id) + '/stop', proof, undefined, DevBuildStopResult),
  })
}
