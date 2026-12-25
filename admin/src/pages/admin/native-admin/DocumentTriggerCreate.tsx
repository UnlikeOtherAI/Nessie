import { useTranslation } from 'react-i18next'

import { useDocumentTriggerDefaults } from '../../../components/features/knowledge/finder/useDocumentTriggerDefaults'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { useSpaceDocumentTriggers } from '../../../facades/knowledge/document-trigger-hooks'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { TriggerEditor } from './TriggerEditor'

/** The Triggers editor, opened on the folder or page a person chose in Documents. */
export function DocumentTriggerCreate({ frame, spaceId, pageId }: {
  frame: AccountFrame
  spaceId: string
  pageId: string
}) {
  const { t } = useTranslation('triggers')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const navigation = usePhoneNavigation()
  const { state } = useAdminList()
  const page = useKnowledgePage(pageId)
  const access = useSpaceDocumentTriggers(spaceId, '')
  const projectId = access.data?.viewerCanCreateTriggers ? access.data.projectId : null
  const setup = useDocumentTriggerDefaults(page.data, projectId)
  const back = () => {
    if (navigation) navigation.performRouteBack()
    else void open('/admin/automations?tab=triggers', { replace: true })
  }

  const waiting = state(page, t('detail.loadFailed')) ?? state(access, t('detail.loadFailed'))
  if (waiting) return <AdminContent {...frame} items={[...frame.items, ...waiting]} />
  if (!projectId) return <AdminContent {...frame}
    items={[...frame.items, { id: 'denied', kind: 'empty', label: common('adminAccessRequired') }]} />
  if (!setup.loaded) return <AdminContent {...frame} items={frame.items} />

  return <TriggerEditor frame={frame} agents={setup.agents} channels={setup.channels}
    defaultTarget={setup.defaultTarget} draftId={`document:${pageId}`} onClose={back}
    onSaved={row => void open(triggerUrl(row.id), { replace: true })}
    workflowInstallations={[]} workflowTemplates={[]} />
}
