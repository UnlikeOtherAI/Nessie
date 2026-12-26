import { useState, type ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Checkbox } from '../../primitives/Checkbox'
import { Icon } from '../../primitives/icons'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { PageBody, Section } from '../../shared/PageBody'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { useHeaderMark } from './deep-test-header'
import type { AgreementDocument, DeepTestAccess } from '../../../lib/deep-test-model'
import { useDeepTestWords } from './deep-test-words'

export type DeepTestAgreementPageProps = {
  access: DeepTestAccess
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  document: AgreementDocument
  onBack: () => void
  /** Records the signature against the signer's verified identity. Resolves false when it was not recorded. */
  onSign: (signature: { role: string }) => Promise<boolean>
  /** Back to the steps, for somebody who has to verify their identity before they may sign. */
  onVerifyFirst: () => void
}

const strong = <strong className="font-semibold text-[color:var(--tx)]" />

/**
 * The organisation's agreement: every section in full, and at its end the
 * signature. The signer names their role and makes two declarations — that
 * they may sign for the organisation, and what it will test — because those
 * two sentences are what the agreement rests on. Reading is open to anybody
 * in the organisation; signing is for somebody whose identity is verified.
 */
export const DeepTestAgreementPage = ({
  access, banner, document, onBack, onSign, onVerifyFirst,
}: DeepTestAgreementPageProps) => {
  const { t } = useTranslation('deepTest')
  const mark = useHeaderMark(<Icon name="fileText" />)
  const words = useDeepTestWords()
  const { agreement, identity, organisation } = access
  const [role, setRole] = useState('')
  const [authority, setAuthority] = useState(false)
  const [scope, setScope] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const ready = role.trim().length > 1 && authority && scope
  const sign = async () => {
    setBusy(true)
    setFailed(false)
    try {
      if (!await onSign({ role: role.trim() })) setFailed(true)
    } finally { setBusy(false) }
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="deep-test-agreement">
      <ScreenHeader backLabel={t('title')} leading={mark} onBack={onBack} title={t('agreement.title')} />
      <PageBody>
        <div className="grid max-w-3xl gap-3">
          {banner}
          <div className="flex flex-wrap items-center gap-2">
            <Pill height="control" tone={agreement.state === 'signed' ? 'success' : 'muted'} uppercase={false}>
              {t(agreement.state === 'signed' ? 'agreement.stateSigned' : 'agreement.stateUnsigned')}
            </Pill>
            <span className="text-xs text-[color:var(--tx3)]">
              {t('agreement.version', { version: document.version, date: words.date(document.revisedAt) })}
            </span>
          </div>
          <p className="text-sm text-[color:var(--tx2)]">
            {t('agreement.description', { organisation })} {t('agreement.readsOnly')}
          </p>
          {document.draft ? <Notice data-testid="deep-test-agreement-draft" tone="warning">{t('agreement.draft')}</Notice> : null}
        </div>

        <nav aria-label={t('agreement.contents')} className="max-w-3xl">
          <ol className="grid gap-1 text-sm sm:grid-cols-2">
            {document.sections.map((section, index) => (
              <li key={section.id}>
                <a className="text-[color:var(--lnk)] hover:underline" href={`#deep-test-agreement-${section.id}`}>
                  {index + 1}. {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <article className="grid max-w-3xl gap-8 border-t border-[color:var(--sep)] pt-6">
          {document.sections.map((section, index) => (
            <section className="grid gap-3 scroll-mt-6" id={`deep-test-agreement-${section.id}`} key={section.id}>
              <h2 className="text-base font-semibold text-[color:var(--tx)]">{index + 1}. {section.title}</h2>
              {section.paragraphs.map((paragraph, position) => (
                <p className="text-sm leading-6 text-[color:var(--tx2)]" key={position}>{paragraph}</p>
              ))}
            </section>
          ))}
        </article>

        <div className="max-w-3xl border-t border-[color:var(--sep)] pt-6">
          {agreement.state === 'signed' ? (
            <Notice data-testid="deep-test-agreement-signed" tone="success">
              {t('agreement.signed', {
                by: agreement.by, role: agreement.role, date: words.date(agreement.at), organisation,
              })}
            </Notice>
          ) : identity.state !== 'verified' ? (
            <Section description={t('agreement.verifyFirst.text')} title={t('agreement.sign.title', { organisation })}>
              <div><Button onClick={onVerifyFirst} variant="primary">{t('agreement.verifyFirst.action')}</Button></div>
            </Section>
          ) : (
            <Section title={t('agreement.sign.title', { organisation })}>
              <form className="grid gap-5" data-testid="deep-test-sign-form" onSubmit={(event) => {
                event.preventDefault()
                if (ready && !busy) void sign()
              }}>
                <p className="text-sm text-[color:var(--tx2)]">
                  <Trans components={{ strong }} i18nKey="agreement.sign.as" ns="deepTest"
                    values={{ name: identity.name, date: words.date(identity.at) }} />
                </p>
                <FormField className="max-w-md" help={t('agreement.sign.roleHelp')} label={t('agreement.sign.role', { organisation })}
                  required>
                  <Input autoComplete="organization-title" disabled={busy} onChange={(event) => setRole(event.target.value)}
                    value={role} />
                </FormField>
                <div className="grid gap-1">
                  <Checkbox checked={authority} disabled={busy} label={t('agreement.sign.authority', { organisation })}
                    onChange={setAuthority} target="touch" />
                  <Checkbox checked={scope} disabled={busy} label={t('agreement.sign.scope', { organisation })}
                    onChange={setScope} target="touch" />
                </div>
                {failed ? <Notice role="alert" tone="danger">{t('agreement.sign.failed')}</Notice> : null}
                <div className="grid gap-2">
                  <div>
                    <Button data-testid="deep-test-sign-submit" disabled={!ready} loading={busy} type="submit" variant="primary" wrap>
                      {t(busy ? 'agreement.sign.signing' : 'agreement.sign.action', { organisation })}
                    </Button>
                  </div>
                  <p className="text-xs text-[color:var(--tx3)]">
                    {t(ready ? 'agreement.sign.records' : 'agreement.sign.missing', { version: document.version })}
                  </p>
                </div>
              </form>
            </Section>
          )}
        </div>
      </PageBody>
    </div>
  )
}
