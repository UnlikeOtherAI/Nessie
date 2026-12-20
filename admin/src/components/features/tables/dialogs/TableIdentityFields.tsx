import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { TableAudienceField, type TableAudience } from './TableAudienceField'

/**
 * Shared Name, Description, and Audience fields used by both `NewTableDialog`
 * and `TableSettingsDialog`.
 */
export const TableIdentityFields = ({
  audience,
  description,
  descriptionId,
  name,
  nameError,
  nameId,
  nameRef,
  onAudienceChange,
  onDescriptionBlur,
  onDescriptionChange,
  onNameBlur,
  onNameChange,
  onNameEnter,
  projectError,
  teamDisabledReason,
}: {
  audience: TableAudience
  description: string
  descriptionId: string
  name: string
  nameError?: string
  nameId: string
  nameRef?: RefObject<HTMLInputElement | null>
  onAudienceChange: (audience: TableAudience) => void
  onDescriptionBlur?: () => void
  onDescriptionChange: (value: string) => void
  onNameBlur?: () => void
  onNameChange: (value: string) => void
  onNameEnter?: () => void
  projectError?: string
  teamDisabledReason?: string
}) => {
  const { t } = useTranslation('tables')
  return (
    <>
      <FormField error={nameError} id={nameId} label={t('newTable.name')} required>
        <Input
          autoComplete="off"
          onBlur={onNameBlur}
          onChange={(event) => onNameChange(event.target.value)}
          onKeyDown={onNameEnter ? (event) => { if (event.key === 'Enter') onNameEnter() } : undefined}
          placeholder={t('newTable.namePlaceholder')}
          ref={nameRef}
          required
          value={name}
        />
      </FormField>
      <FormField id={descriptionId} label={t('newTable.description')}>
        <Input
          autoComplete="off"
          onBlur={onDescriptionBlur}
          onChange={(event) => onDescriptionChange(event.target.value)}
          placeholder={t('newTable.descriptionPlaceholder')}
          value={description}
        />
      </FormField>
      <TableAudienceField
        error={projectError}
        onChange={onAudienceChange}
        teamDisabledReason={teamDisabledReason}
        value={audience}
      />
    </>
  )
}
