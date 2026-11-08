import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ClientRecordReferenceSchema } from '@nessie/schemas'
import {
  crmRecordPath,
  type CrmScope,
} from '../../../../facades/comms-crm/records'
import { CrmRecordPicker } from './CrmRecordPicker'

/** The shared record picker retains actual object identity and uses the shared cursor trail. */
export const CrmReferenceInput = ({
  scope,
  targets,
  value,
  onChange,
  disabled,
  open,
  onOpen,
  pickerId,
  toggle = true,
}: {
  scope: CrmScope
  targets: string[]
  value: unknown
  onChange: (value: unknown) => void
  disabled?: boolean
  open: boolean
  onOpen: (id: string | null) => void
  pickerId: string
  /** False when the host opens the picker itself, so it draws neither the choice nor its own toggle. */
  toggle?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const parsed = ClientRecordReferenceSchema.safeParse(value)
  const selected = parsed.success ? parsed.data : null
  return (
    <div className="grid gap-3">
      {toggle && selected ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="text-sm text-[color:var(--lnk)] underline"
            to={crmRecordPath(
              { ...scope, kind: 'objects', objectId: selected.objectId },
              selected.recordId,
            )}
          >
            {selected.displayName || t('profiles.linkedRecord')}
          </Link>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={disabled}
            onClick={() => onChange(null)}
            type="button"
          >
            {t('profiles.clear')}
          </button>
        </div>
      ) : null}
      {toggle ? (
        <button
          className="admin-button admin-button-secondary justify-self-start"
          disabled={disabled}
          onClick={() => onOpen(open ? null : pickerId)}
          type="button"
        >
          {t(open ? 'profiles.closePicker' : 'profiles.chooseRecord')}
        </button>
      ) : null}
      <CrmRecordPicker
        scope={scope}
        targets={targets}
        disabled={disabled}
        open={open}
        pickerId={pickerId}
        onSelect={({ record }) => {
          onChange({ objectId: record.objectId, recordId: record.id, displayName: record.displayName })
          onOpen(null)
        }}
      />
    </div>
  )
}
