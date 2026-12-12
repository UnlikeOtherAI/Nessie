import { draftFieldLabels, draftPartyLabels } from '../../../../facades/finance-drafts/labels'
import { useTranslation } from 'react-i18next'
import type { DraftBuffer } from '../../../../facades/finance-drafts/model'
import { Section } from '../../../shared/PageBody'
import { DraftAddress, DraftCommercial, DraftTextField } from './DraftFields'
import { DraftLines } from './DraftLines'
/** Separate browser evidence. Never substituted for current server content or submitted automatically. */
export const DraftPreviousWords = ({ buffer }: { buffer: DraftBuffer }) => {
  const { t } = useTranslation('finance')
  const fields = { buffer, disabled: true, previousCopy: true, change: () => undefined }
  return <Section title={t('drafts.previousWords')} description={t('drafts.previousHint')}>
    <div className="grid gap-6">
      {(['billTo', 'payer'] as const).map(slot => buffer.base?.[slot] ? <DraftCommercial {...fields}
        key={slot} owner={slot + '.commercial'} title={t(draftPartyLabels[slot])} /> : null)}
      {buffer.base?.deliveryContact ? <Section title={t('drafts.deliveryContact')}>
        {(['name', 'email', 'phone'] as const).map(key => <DraftTextField {...fields} key={key}
          path={'deliveryContact.' + key} label={t(draftFieldLabels[key])} />)}
      </Section> : null}
      <DraftCommercial {...fields} owner="issuerIntent" title={t('drafts.issuer')} />
      <DraftAddress {...fields} owner="serviceLocation" />
      {(['currency', 'issueDate', 'dueDate', 'terms'] as const).map(key => <DraftTextField {...fields}
        key={key} path={key} label={t(draftFieldLabels[key])} />)}
      <DraftLines buffer={buffer} disabled change={() => undefined} />
    </div>
  </Section>
}
