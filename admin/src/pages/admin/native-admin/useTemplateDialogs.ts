import { AgentPackageKeySchema } from '@nessie/schemas'
import { AgentPackageImportReportSchema } from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRefreshImportedTemplate } from '../../../facades/agent-templates/hooks'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { agentTemplatePath } from '../../../components/features/agent-templates/agent-template-view'

export function useTemplateDialogs(replacing?: string) {
  const { t } = useTranslation('agentStore')
  const open = useOpenRoute()
  const refresh = useRefreshImportedTemplate()
  const [dialog, setDialog] = useState<'upload'>()
  const close = () => setDialog(undefined)
  const actions: AdminItem[] = [
    { kind: 'button', id: 'upload', label: t(replacing ? 'templates.uploadVersion' : 'templates.upload'),
      primary: !replacing, run: () => setDialog('upload') },
  ]
  let sheet: AdminSheet | undefined
  if (dialog === 'upload') sheet = {
    title: t('templates.uploadDialog.title'), close, items: [
      { id: 'intro', kind: 'row', label: replacing
        ? t('templates.uploadDialog.replaces', { name: replacing }) : t('templates.uploadDialog.intro') },
      { id: 'package', kind: 'templateUpload', label: t('templates.uploadDialog.file'),
        detail: t('templates.uploadDialog.fileHelp'), submit: t('templates.uploadDialog.upload'),
        progress: t('templates.uploadDialog.uploading'), error: t('templates.uploadDialog.failed'),
        run: receipt => {
          if (!receipt || typeof receipt !== 'object' || !('key' in receipt) || !('report' in receipt)) return
          const key = AgentPackageKeySchema.safeParse(receipt.key)
          const report = AgentPackageImportReportSchema.safeParse(receipt.report)
          if (!key.success || !report.success) return
          close()
          refresh(key.data)
          void open(agentTemplatePath(key.data) + '?tab=check', { state: { importReport: report.data } })
        } },
      { id: 'cancel', kind: 'button', label: t('templates.cancel'), run: close },
    ],
  }
  return { actions, sheet }
}
