import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CrmObject, CrmRecordKind } from '@nessie/schemas'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { useCrmIdentity, useCrmRecordSchema, type CrmScope } from '../../../../facades/comms-crm/records'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { CreateCrmRecordForm } from './CreateCrmRecordForm'

/**
 * Nothing can be added to a team that has not chosen where its records are
 * kept. Says so, and gives the person who may choose the way to do it.
 */
export const NoCrmNotice = ({ canConfigure, onLeave, teamId }: {
  canConfigure: boolean
  /** The dialog this stands in closes when the person follows the link. */
  onLeave: () => void
  teamId: string
}) => {
  const { t } = useTranslation('commsCrm')
  return (
    <EmptyState
      action={
        canConfigure ? (
          <Link
            className="admin-button admin-button-secondary"
            onClick={onLeave}
            to={`/admin/apps/deep-crm?team=${encodeURIComponent(teamId)}`}
          >
            {t('create.configure')}
          </Link>
        ) : undefined
      }
    >
      <p>{t('create.noCrm')}</p>
      {!canConfigure ? <p>{t('create.askAdmin')}</p> : null}
    </EmptyState>
  )
}

/**
 * The record form for a new record of the team's CRM: it finds the
 * team's CRM and that record's fields, and without a CRM says where one is
 * chosen. A dialog supplies the frame around it — its title, and where the
 * buttons go.
 */
export const CreateCrmRecordBody = ({
  beforeActions,
  context,
  formClassName,
  formId,
  initialName,
  initialValues,
  kind,
  onCancel,
  onCreated,
  onLeave,
  onPendingChange,
  onRecoveryChange,
  scope: explicitScope,
  submitLabel,
}: {
  /** What the host asks between the record's fields and the buttons. */
  beforeActions?: ReactNode
  context?: { key: string; label: string } | undefined
  /** Spacing the host wants around the form itself, where its frame needs some. */
  formClassName?: string
  /** The host draws the buttons and submits by this id; the form then draws none. */
  formId?: string
  /** Prefills the record's name field when that field is plain text. */
  initialName?: string | undefined
  initialValues?: Record<string, unknown> | undefined
  kind: CrmRecordKind
  onCancel?: () => void
  onCreated: (id: string, schema: CrmObject, name: string) => void
  onLeave: () => void
  onPendingChange: (pending: boolean) => void
  onRecoveryChange?: (recovering: boolean) => void
  scope?: CrmScope | undefined
  /** The new record's button, where the host names what it makes. */
  submitLabel?: string | undefined
}) => {
  const { t } = useTranslation('commsCrm')
  const { me } = useAuthSession()
  const identity = useCrmIdentity()
  const authorities = useCustomerAuthorities()
  const teamId = explicitScope?.teamId ?? me?.context.teamId ?? ''
  const authority = authorities.data?.authorities.find(
    (row) => row.teamId === teamId && (!explicitScope || row.provider === explicitScope.provider),
  )
  const scope = authority ? { ...explicitScope, kind, provider: authority.provider, teamId } : null
  const query = useCrmRecordSchema(scope)
  const schema = query.isSuccess ? query.data : null
  const named = initialName && schema?.fields.some((field) => field.key === schema.nameField && field.type === 'text')
    ? { [schema.nameField]: initialName, ...initialValues } : initialValues
  const canConfigure = authorities.data?.teams.find((team) => team.id === teamId)?.canConfigure ?? false
  return (
    <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
      {() =>
        scope ? (
          <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={query}>
            {() =>
              schema ? (
                <div className={formClassName}>
                <CreateCrmRecordForm
                  key={`${identity}:${schema.provider}:${schema.teamId}:${schema.kind}:${schema.authorityId}:${schema.objectId}:${context?.key ?? 'global'}`}
                  beforeActions={beforeActions}
                  draftContext={context?.key}
                  formId={formId}
                  initialValues={named}
                  onCancel={onCancel}
                  onCreated={(id, name) => onCreated(id, schema, name)}
                  onPendingChange={onPendingChange}
                  onRecoveryChange={onRecoveryChange}
                  schema={schema}
                  submitLabel={submitLabel}
                />
                </div>
              ) : null
            }
          </QueryState>
        ) : (
          <NoCrmNotice canConfigure={canConfigure} onLeave={onLeave} teamId={teamId} />
        )
      }
    </QueryState>
  )
}
