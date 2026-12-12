import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SAFEGUARDING_DECISIONS, type SafeguardingDecision, type SafeguardingDecisionBody } from '@nessie/schemas'

import { useDecideSafeguardingCase } from '../../../facades/safeguarding/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { FormActions } from '../../shared/FormActions'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'

/**
 * The reviewer's one decision on an open case: what was done, a note saying
 * why, and whether the conversation goes back to the supervisors' read. It is
 * recorded with who and when; a case decided once cannot be decided again.
 * Contacting anyone is the reviewer's own act, outside this form.
 */
export const SafeguardingDecisionForm = ({ caseId }: { caseId: string }) => {
  const { t } = useTranslation('safeguarding')
  const { pushToast } = useToasts()
  const decide = useDecideSafeguardingCase(caseId)
  const [decision, setDecision] = useState<SafeguardingDecision | ''>('')
  const [conversation, setConversation] = useState<SafeguardingDecisionBody['conversation']>('keep_withheld')
  const [note, setNote] = useState('')
  const [attempted, setAttempted] = useState(false)
  const noteMissing = note.trim().length === 0

  const submit = () => {
    setAttempted(true)
    if (!decision || noteMissing) return
    decide.mutate({ decision, note: note.trim(), conversation }, {
      onSuccess: () => pushToast({ title: t('title'), body: t('decide.saved') }),
      onError: () => pushToast({ title: t('title'), body: t('decide.failed') }),
    })
  }

  return (
    <form
      className="grid gap-4"
      data-testid="safeguarding-decision-form"
      onSubmit={(event) => { event.preventDefault(); submit() }}
    >
      <ChoiceGroup<SafeguardingDecision | ''>
        error={attempted && !decision ? t('decide.chooseDecision') : undefined}
        label={t('decide.decisionLabel')}
        onChange={setDecision}
        options={SAFEGUARDING_DECISIONS.map((value) => ({
          value,
          label: t(`decision.${value}`),
          description: t(`decisionHelp.${value}`),
        }))}
        value={decision}
        variant="card"
      />
      <FormField error={attempted && noteMissing ? t('decide.noteRequired') : undefined} label={t('decide.noteLabel')}
        help={t('decide.noteHelp')}>
        <Textarea maxLength={4000} onChange={(event) => setNote(event.target.value)} rows={4} value={note} />
      </FormField>
      <ChoiceGroup<SafeguardingDecisionBody['conversation']>
        label={t('decide.conversationLabel')}
        onChange={setConversation}
        options={[
          { value: 'keep_withheld', label: t('decide.keepWithheld'), description: t('decide.keepWithheldHelp') },
          { value: 'release', label: t('decide.release'), description: t('decide.releaseHelp') },
        ]}
        value={conversation}
        variant="card"
      />
      <FormActions>
        <button className="admin-button admin-button-primary" disabled={decide.isPending} type="submit">
          {t('decide.submit')}
        </button>
      </FormActions>
    </form>
  )
}
