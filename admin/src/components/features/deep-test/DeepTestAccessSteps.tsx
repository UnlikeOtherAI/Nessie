import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Icon } from '../../primitives/icons'
import { Notice } from '../../primitives/Notice'
import { SetupStep } from '../../shared/SetupStep'
import { hasDeepTestAccess, type DeepTestAccess } from '../../../lib/deep-test-model'
import { useDeepTestWords } from './deep-test-words'

type DeepTestAccessStepsProps = {
  access: DeepTestAccess
  /** Hands the signing to somebody else in the organisation. */
  onAskToSign: () => void
  onNewProject: () => void
  /** Opens the agreement, to read it and — for somebody verified — to sign it. */
  onOpenAgreement: () => void
  /** Leaves for Stripe's identity check and comes back here. */
  onVerify: () => void
}

const Text = ({ children }: { children: ReactNode }) => (
  <p className="max-w-2xl text-sm text-[color:var(--tx2)]">{children}</p>
)

/** Why a step cannot be done yet, said where its button would be. */
const Later = ({ children }: { children: ReactNode }) => (
  <p className="flex max-w-2xl items-start gap-2 text-sm text-[color:var(--tx3)]">
    <Icon className="mt-0.5" name="lock" size="sm" />
    <span>{children}</span>
  </p>
)

/**
 * The three things between a person and their first review: prove who they
 * are, have the organisation's agreement signed, connect a repository. Each
 * step keeps its place and says where it stands, so a colleague who arrives
 * after the agreement is signed sees one step left, not a different page.
 */
export const DeepTestAccessSteps = ({
  access, onAskToSign, onNewProject, onOpenAgreement, onVerify,
}: DeepTestAccessStepsProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const { agreement, identity, organisation } = access
  const waiting = access.waiting ?? []
  const verified = identity.state === 'verified'
  const signed = agreement.state === 'signed'
  return (
    <div className="grid gap-8" data-testid="deep-test-steps">
      <SetupStep done={verified} number={1} testId="deep-test-step-identity" title={t('steps.identity.title')}>
        {identity.state === 'verified' ? (
          <Text>{t('steps.identity.verified', { name: identity.name, date: words.date(identity.at) })}</Text>
        ) : (
          <Text>{t('steps.identity.text')}</Text>
        )}
        {identity.state === 'checking' ? (
          <Notice data-testid="deep-test-identity-checking" role="status" tone="info">{t('steps.identity.checking')}</Notice>
        ) : null}
        {identity.state === 'refused' ? (
          <Notice data-testid="deep-test-identity-refused" role="alert" tone="danger">
            {t('steps.identity.refused.lead', { reason: words.refusal(identity.reason) })}
          </Notice>
        ) : null}
        {identity.state === 'none' || identity.state === 'refused' ? (
          <div>
            <Button data-testid="deep-test-verify" onClick={onVerify} variant="primary">
              {t(identity.state === 'refused' ? 'steps.identity.again' : 'steps.identity.action')}
              <Icon name="arrowUpRight" size="sm" />
            </Button>
          </div>
        ) : null}
      </SetupStep>

      <SetupStep done={signed} number={2} testId="deep-test-step-agreement"
        title={t('steps.agreement.title', { organisation })}>
        {agreement.state === 'signed' ? (
          <Text>
            {t('steps.agreement.signed', { by: agreement.by, role: agreement.role, date: words.date(agreement.at) })}
          </Text>
        ) : (
          <Text>{t('steps.agreement.text', { organisation })}</Text>
        )}
        {agreement.state === 'asked' ? (
          <Notice data-testid="deep-test-agreement-asked" role="status" tone="info">
            {t('steps.agreement.asked', { name: agreement.askedName, date: words.date(agreement.askedAt) })}
          </Notice>
        ) : null}
        {signed ? (
          <div><Button onClick={onOpenAgreement}>{t('steps.agreement.read')}</Button></div>
        ) : verified ? (
          <div className="flex flex-wrap gap-2">
            <Button data-testid="deep-test-sign" onClick={onOpenAgreement} variant="primary">{t('steps.agreement.action')}</Button>
            <Button data-testid="deep-test-ask-to-sign" onClick={onAskToSign}>
              {t(agreement.state === 'asked' ? 'steps.agreement.askOther' : 'steps.agreement.ask')}
            </Button>
          </div>
        ) : (
          <>
            <Later>{t('steps.agreement.later')}</Later>
            <div><Button onClick={onOpenAgreement}>{t('steps.agreement.read')}</Button></div>
          </>
        )}
      </SetupStep>

      {waiting.length > 0 && !verified ? (
        // Somebody added to a project came for that project, not to start another: the last step names it.
        <SetupStep number={3} testId="deep-test-step-open"
          title={t('steps.open.title', { count: waiting.length, project: waiting[0]?.name })}>
          {waiting.map((project) => (
            <Text key={project.id}>
              {t('steps.open.added', { date: words.date(project.addedAt), name: project.addedBy, project: project.name })}
            </Text>
          ))}
          <Later>{t('steps.open.later')}</Later>
        </SetupStep>
      ) : (
        <SetupStep number={3} testId="deep-test-step-project" title={t('steps.project.title')}>
          <Text>{t('steps.project.text')}</Text>
          {hasDeepTestAccess(access) ? (
            <div>
              <Button data-testid="deep-test-new-project" onClick={onNewProject} variant="primary">
                <Icon name="plus" size="sm" />
                {t('newProject')}
              </Button>
            </div>
          ) : (
            <Later>{t(verified ? 'steps.project.laterAgreement' : signed ? 'steps.project.laterIdentity' : 'steps.project.later')}</Later>
          )}
        </SetupStep>
      )}
    </div>
  )
}
