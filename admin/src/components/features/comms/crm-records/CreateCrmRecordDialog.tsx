import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import type { CrmRecordKind } from '@nessie/schemas'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import {
  crmRecordPath,
  useCrmIdentity,
  useCrmRecordSchema,
  type CrmScope,
} from '../../../../facades/comms-crm/records'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Dialog } from '../../../shared/Dialog'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { CrmRecordForm } from './CrmRecordForm'

export const CreateCrmRecordDialog = ({
  kind,
  onClose,
  scope: explicitScope,
  initialValues,
  context,
}: {
  kind: CrmRecordKind
  onClose: () => void
  scope?: CrmScope
} & (
  | { initialValues?: undefined; context?: never }
  | {
      initialValues: Record<string, unknown>
      context: { key: string; label: string }
    }
)) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useNavigate()
  const { me } = useAuthSession()
  const identity = useCrmIdentity()
  const authorities = useCustomerAuthorities()
  const [pending, setPending] = useState(false)
  const teamId = explicitScope?.teamId ?? me?.context.teamId ?? ''
  const authority = authorities.data?.authorities.find(
    (row) => row.teamId === teamId && (!explicitScope || row.provider === explicitScope.provider),
  )
  const scope = authority ? { ...explicitScope, kind, provider: authority.provider, teamId } : null
  const query = useCrmRecordSchema(scope)
  const schema = query.isSuccess ? query.data : null
  const canConfigure = authorities.data?.teams.find((team) => team.id === teamId)?.canConfigure
  return (
    <Dialog
      dismissDisabled={pending}
      onClose={onClose}
      open
      title={t(
        kind === 'contacts'
          ? 'create.title'
          : kind === 'businesses'
            ? 'businesses.add'
            : 'profiles.createRecord',
      )}
    >
      {context ? (
        <p className="mb-4 text-sm text-[color:var(--tx2)]">
          {t('profiles.forRecord', { name: context.label })}
        </p>
      ) : null}
      <QueryState
        errorLabel={t('fields.loadFailed')}
        loadingLabel={t('loading')}
        query={authorities}
      >
        {() =>
          scope ? (
            <QueryState
              errorLabel={t('fields.loadFailed')}
              loadingLabel={t('loading')}
              query={query}
            >
              {() =>
                schema ? (
                  <CrmRecordForm
                    key={`${identity}:${schema.authorityId}:${schema.authorityVersion}:${schema.objectId}:${context?.key ?? 'global'}`}
                    initialValues={initialValues}
                    draftContext={context?.key}
                    onCreated={(id) => {
                      onClose()
                      void navigate(crmRecordPath({ ...schema, kind: 'objects' }, id))
                    }}
                    onPendingChange={setPending}
                    schema={schema}
                  />
                ) : null
              }
            </QueryState>
          ) : (
            <EmptyState
              action={
                canConfigure ? (
                  <Link
                    className="admin-button admin-button-secondary"
                    onClick={onClose}
                    to={`/comms/crm-settings?team=${encodeURIComponent(teamId)}`}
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
      </QueryState>
    </Dialog>
  )
}
