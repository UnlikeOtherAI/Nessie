import { Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SKILL_REFERENCE_MAX_BYTES, SKILL_REFERENCES_MAX, type SkillRecord } from '@nessie/schemas'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { skillPath, useAddSkillReference, useRemoveSkillReference } from '../../../facades/skills/hooks'
import { downloadAuthedPath } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { SharedActionButton } from '../../shared/ActionToolbar'
import { Section } from '../../shared/PageBody'
import { RowList, Row } from '../../shared/RowList'

/**
 * A skill's text files: what the agent can open on demand. Download is
 * everyone's; adding and removing a file is the skill's editors'. A script is
 * refused by the server and said here.
 */
export const SkillReferencesSection = ({ skill }: { skill: SkillRecord }) => {
  const { t } = useTranslation('skills')
  const { token } = useAuthSession()
  const addReference = useAddSkillReference()
  const removeReference = useRemoveSkillReference()
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const add = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    if (file.size > SKILL_REFERENCE_MAX_BYTES) {
      setError(t('references.tooLarge', { kb: SKILL_REFERENCE_MAX_BYTES / 1024 }))
      return
    }
    try {
      await addReference.mutateAsync({ skillId: skill.id, body: { name: file.name, body: await file.text() } })
    } catch (failure) {
      setError(formErrorMessage(failure, t('references.addFailed')))
    }
  }

  const full = skill.references.length >= SKILL_REFERENCES_MAX
  return (
    <Section
      actions={skill.viewerCanEdit ? (
        <>
          <input
            className="hidden"
            data-testid="skill-reference-input"
            onChange={(event) => {
              // The File is taken before the reset empties the live FileList.
              const file = event.target.files?.[0]
              event.target.value = ''
              void add(file)
            }}
            ref={inputRef}
            type="file"
          />
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={full || addReference.isPending}
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            {addReference.isPending ? t('references.adding') : t('references.add')}
          </button>
        </>
      ) : undefined}
      description={t('references.description')}
      title={t('references.title')}
    >
      {skill.references.length === 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('references.none')}</p>
      ) : (
        <RowList label={t('references.title')}>
          {skill.references.map((reference) => (
            <Row
              key={reference.id}
              subtitle={t('references.size', { kb: Math.max(1, Math.round(reference.bytes / 1024)) })}
              title={reference.name}
              trailing={(
                <span className="flex items-center gap-1">
                  <button
                    className="admin-button admin-button-secondary admin-button-compact"
                    onClick={() => {
                      downloadAuthedPath(`${skillPath(skill.id)}/references/${reference.id}/download`, reference.name, token)
                        .catch(() => setError(t('references.downloadFailed')))
                    }}
                    type="button"
                  >
                    {t('references.download')}
                  </button>
                  {skill.viewerCanEdit ? (
                    <SharedActionButton
                      aria-label={t('references.removeNamed', { name: reference.name })}
                      disabled={removeReference.isPending}
                      onClick={() => {
                        setError(null)
                        removeReference.mutate({ skillId: skill.id, referenceId: reference.id }, {
                          onError: (failure) => setError(formErrorMessage(failure, t('references.removeFailed'))),
                        })
                      }}
                      title={t('references.remove')}
                    >
                      <Trash2 aria-hidden size={14} />
                    </SharedActionButton>
                  ) : null}
                </span>
              )}
            />
          ))}
        </RowList>
      )}
      {full && skill.viewerCanEdit ? (
        <p className="text-xs text-[color:var(--tx3)]">{t('references.full', { max: SKILL_REFERENCES_MAX })}</p>
      ) : null}
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </Section>
  )
}
