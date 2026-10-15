import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import type { ClientProfileRole, CrmRecordKind } from '@nessie/schemas'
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

/** What the dialog calls what it adds: a contact, a business, a location, or a record of the given type. */
const titleKey = (kind: CrmRecordKind, role?: ClientProfileRole): string =>
  kind === 'contacts' ? 'create.title'
    : kind === 'businesses' ? 'businesses.add'
      : role === 'location' ? 'profiles.addLocation' : 'profiles.createRecord'

const leadKey = (kind: CrmRecordKind, role?: ClientProfileRole): string | null =>
  kind === 'contacts' ? 'create.lead.contacts'
    : kind === 'businesses' ? 'create.lead.businesses'
      : role === 'location' ? 'create.lead.location' : null

/**
 * Add contact, Add business, Add location: one dialog over the one record
 * form, titled for what it adds and with a line saying what that is. Without
 * a CRM for the team there is nothing to add to, and the dialog says where
 * one is chosen.
 */
export const CreateCrmRecordDialog = ({
  kind,
  onClose,
  onCreated,
  role,
  scope: explicitScope,
  initialValues,
  context,
}: {
  kind: CrmRecordKind
  onClose: () => void
  onCreated?: (id: string, scope: CrmScope, name: string) => void
  role?: ClientProfileRole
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
  const lead = leadKey(kind, role)
  return (
    <Dialog
      description={context ? t('profiles.forRecord', { name: context.label }) : lead ? t(lead) : undefined}
      dismissDisabled={pending}
      onClose={onClose}
      open
      size="lg"
      title={t(titleKey(kind, role))}
    >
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
                  <div className="pt-3">
                    <CrmRecordForm
                      key={`${identity}:${schema.authorityId}:${schema.authorityVersion}:${schema.objectId}:${context?.key ?? 'global'}`}
                      initialValues={initialValues}
                      draftContext={context?.key}
                      onCancel={onClose}
                      onCreated={(id, name) => {
                        if (onCreated) {
                          onCreated(id, { ...schema, kind }, name)
                          return
                        }
                        onClose()
                        void navigate(crmRecordPath({ ...schema, kind: 'objects' }, id))
                      }}
                      onPendingChange={setPending}
                      schema={schema}
                    />
                  </div>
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
