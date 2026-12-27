import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Pill, type PillTone } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import { KeyValueList } from '../../shared/KeyValueList'
import { Section } from '../../shared/PageBody'
import type { AccessPerson, AccessPersonState, AgreementDocument, DeepTestAccess } from '../../../lib/deep-test-model'
import { useDeepTestWords } from './deep-test-words'

type DeepTestAccessTabProps = {
  access: DeepTestAccess
  document: Pick<AgreementDocument, 'revisedAt' | 'version'>
  onOpenAgreement: () => void
  people: AccessPerson[]
}

const PERSON_TONE: Record<AccessPersonState, PillTone> = {
  checking: 'info', invited: 'warning', refused: 'danger', verified: 'success',
}

/**
 * Who may use DeepTest here and on what terms: the agreement and who signed
 * it, the reader's own identity check, and everybody in a security project
 * with whether they can open it yet. It is where somebody finds out why a
 * colleague still cannot see a finding. With nobody in a project yet, the
 * list is left out.
 */
export const DeepTestAccessTab = ({ access, document, onOpenAgreement, people }: DeepTestAccessTabProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const { agreement, identity, organisation } = access
  return (
    <div className="grid gap-8" data-testid="deep-test-access">
      <Section actions={<Button compact onClick={onOpenAgreement}>{t('steps.agreement.read')}</Button>}
        title={t('access.agreement.title')}>
        <KeyValueList className="max-w-3xl" items={[
          { label: t('access.agreement.organisation'), value: organisation },
          ...(agreement.state === 'signed' ? [
            { label: t('access.agreement.signedBy'), value: t('access.agreement.signer', { by: agreement.by, role: agreement.role }) },
            { label: t('access.agreement.signedOn'), value: words.date(agreement.at) },
          ] : []),
          { label: t('access.agreement.versionLabel'),
            value: t('agreement.version', { version: document.version, date: words.date(document.revisedAt) }) },
        ]} layout="grid" />
      </Section>

      <Section title={t('access.you.title')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {identity.state === 'verified'
            ? t('steps.identity.verified', { name: identity.name, date: words.date(identity.at) })
            : t('access.you.notVerified')}
        </p>
      </Section>

      {people.length > 0 ? (
        <Section description={t('access.people.text')} title={t('access.people.title')}>
          <DataTable<AccessPerson>
            columns={[
              { key: 'person', header: t('access.people.person'), render: (person) => (
                <div className="grid min-w-0 gap-0.5">
                  <span className="truncate font-medium text-[color:var(--tx)]">{person.name}</span>
                  <span className="truncate text-xs text-[color:var(--tx3)]">{person.projects.join(', ')}</span>
                </div>
              ) },
              { key: 'identity', header: t('access.people.identity'), width: '17rem', render: (person) => (
                <div className="grid justify-items-start gap-1">
                  <Pill height="control" tone={PERSON_TONE[person.state]} uppercase={false}>
                    {t(`access.people.state.${person.state}`)}
                  </Pill>
                  <span className="text-xs text-[color:var(--tx3)]">
                    {person.state === 'verified' && person.verifiedAt
                      ? t('access.people.verifiedOn', { date: words.date(person.verifiedAt) })
                      : t(`access.people.note.${person.state}`)}
                  </span>
                </div>
              ) },
            ]}
            empty={null}
            expandable={false}
            label={t('access.people.title')}
            layout="fixed"
            rowKey={(person) => person.id}
            rows={people}
            stackBelowSm
          />
        </Section>
      ) : null}
    </div>
  )
}
