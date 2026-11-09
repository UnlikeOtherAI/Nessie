import type { ViewableAttachment } from '../../shared/AttachmentViewer'
import { saveDownloadBlob } from '../../../lib/uploads'
import { isCurrentTeamContent, type TeamContentContext } from '../../../lib/team-content-context'
import type { FinanceSession } from './finance-records'
import { selectedFinanceExport, updateFinanceExport } from './agent-export-model'
import { agentCan, withAgent } from './agent-model'

/** Share the attachment viewer and byte saver; retain no second URL or original-file store. */
export const handleFinanceExportFile = (session: FinanceSession, nodeId: string | undefined,
  context: TeamContentContext, openAttachment: (attachment: ViewableAttachment) => void,
  update: (change: (current: FinanceSession) => FinanceSession) => void,
  navigate: (route: string) => void): boolean => {
  if (!['button_1696', 'agent-export-preview'].includes(nodeId ?? '')) return false
  const file = selectedFinanceExport(session)
  if (!file?.blob || file.epoch !== session.epoch || !agentCan(session, 'files', file.actor)
    || !isCurrentTeamContent(context)) return true
  if (nodeId === 'agent-export-preview') {
    openAttachment({ id: file.id, filename: file.filename, mime: file.mime, localBlob: file.blob })
    return true
  }
  if (file.download === 'saving') return true
  let started = false
  update(current => {
    if (current.epoch !== file.epoch || current.records.agents.exports[file.id] !== file) return current
    started = true
    return updateFinanceExport(current, { ...file, download: 'saving' })
  })
  if (!started) return true
  const finish = (download: 'requested' | 'failed') => {
    if (!isCurrentTeamContent(context)) return
    let active = false
    update(current => {
      const retained = current.records.agents.exports[file.id]
      if (current.epoch !== file.epoch || !retained || retained.blob !== file.blob) return current
      active = selectedFinanceExport(current)?.id === file.id && agentCan(current, 'files', file.actor)
      return withAgent(current, { exports: { ...current.records.agents.exports,
        [file.id]: { ...retained, download } } })
    })
    if (active && download === 'requested') navigate('agent_file_downloaded')
  }
  void saveDownloadBlob(file.blob, file.filename, context).then(() => finish('requested'), () => finish('failed'))
  return true
}
