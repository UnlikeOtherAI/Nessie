import { useTranslation } from 'react-i18next'

import { EmptyState } from '../../shared/EmptyState'
import { PageBody } from '../../shared/PageBody'
import { ProjectAvatar } from '../../shared/ProjectAvatar'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { SETUP_DOORWAY_BODY_CLASS, SETUP_DOORWAY_PAGE_CLASS, SetupDoorway } from '../../shared/SetupDoorway'
import { useHeaderMark } from './deep-test-header'
import type { IdentityCheck } from '../../../lib/deep-test-model'
import { DEEP_TEST_PATH } from './deep-test-paths'
import { useDeepTestWords } from './deep-test-words'

export type SecurityProjectGateProps = {
  /** Who added the reader to the project, and when. */
  addedBy: { at: string; name: string }
  identity: Exclude<IdentityCheck, { state: 'verified' }>
  projectName: string
}

/**
 * What a security project shows a member whose identity is not verified, in
 * place of every section of it: that the project exists, why it is closed to
 * them, and the one place that opens it. Nothing the project holds is drawn —
 * no board, no documents, no chat — because any of it could say what was
 * found. The identity check itself lives in Dev › DeepTest; this only points
 * there (docs/standards/setup-flows.md).
 */
export const SecurityProjectGate = ({ addedBy, identity, projectName }: SecurityProjectGateProps) => {
  const { t } = useTranslation('deepTest')
  const { t: shell } = useTranslation('shell')
  const words = useDeepTestWords()
  const mark = <ProjectAvatar security size={72} token={null} />
  // On a phone the triangle is the one in the page: `mark`, above the reason the project is locked.
  const headerMark = useHeaderMark(<ProjectAvatar security size={32} token={null} />)
  const added = t('gate.added', { name: addedBy.name, date: words.date(addedBy.at) })
  return (
    <div className={`flex h-full min-h-0 flex-col ${SETUP_DOORWAY_PAGE_CLASS}`} data-testid="deep-test-gate">
      <ScreenHeader leading={headerMark} title={projectName} />
      <PageBody className={SETUP_DOORWAY_BODY_CLASS}>
        {identity.state === 'checking' ? (
          // Stripe has the documents: there is nothing to press, and the project opens by itself.
          <div className="mx-auto my-auto w-full max-w-[608px] px-5 py-8 text-center" data-testid="deep-test-gate-checking">
            <EmptyState className="w-full" illustration={mark}
              title={<h2 className="text-xl font-semibold">{t('gate.checking.title')}</h2>}>
              {t('gate.checking.text', { project: projectName })}
            </EmptyState>
          </div>
        ) : (
          <SetupDoorway home={{ place: [shell('navigation.dev'), t('title')], to: DEEP_TEST_PATH }} mark={mark}
            testId="deep-test-gate-verify" title={t('gate.title', { project: projectName })}>
            {identity.state === 'refused'
              ? t('gate.refused', { reason: words.refusal(identity.reason) })
              : `${t('gate.text')} ${added} ${t('gate.how')}`}
          </SetupDoorway>
        )}
      </PageBody>
    </div>
  )
}
