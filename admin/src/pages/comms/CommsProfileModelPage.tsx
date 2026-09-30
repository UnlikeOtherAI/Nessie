import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  ClientProfileRoleSchema,
  ClientRelationRoleSchema,
  CrmProfileProposalSchema,
  CrmProfileSetupResultSchema,
  type ClientProfileMapping,
  type CrmProfileProposal,
  type CrmProfileSetupResult,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { useCrmIdentity } from '../../facades/comms-crm/records'
import {
  crmProfilesBase,
  crmObjectsPath,
  useCrmCatalog,
  useCrmSetupStatus,
} from '../../facades/comms-crm/profiles'
import { commsCrmKeys } from '../../facades/comms-crm/keys'
import { CrmObjectDefinitionDialog } from '../../components/features/comms/crm-records/CrmObjectDefinitionDialog'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { EmptyState } from '../../components/shared/EmptyState'
import { FormField } from '../../components/shared/FormField'
import { Select } from '../../components/shared/FormControls'
import { Row, RowList } from '../../components/shared/RowList'
import { Notice } from '../../components/primitives/Notice'

const CommsProfileModelBody = () => {
  const { t } = useTranslation('commsCrm')
  const params = useParams()
  const identity = useCrmIdentity()
  const api = useApiClient()
  const client = useQueryClient()
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find(
    (row) => row.teamId === params.teamId && row.provider === params.provider,
  )
  const scope = authority ? { provider: authority.provider, teamId: authority.teamId } : null
  const catalog = useCrmCatalog(scope)
  const status = useCrmSetupStatus(catalog.data?.canConfigure ? scope : null)
  const [mapping, setMapping] = useState<ClientProfileMapping | null>(null)
  const [proposal, setProposal] = useState<CrmProfileProposal | null>(null)
  const [progress, setProgress] = useState<CrmProfileSetupResult | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const fence = `${identity}:${scope?.provider}:${scope?.teamId}`
  const live = useRef({ mounted: true, fence })
  live.current.fence = fence
  useEffect(() => {
    const state = live.current
    state.mounted = true
    return () => {
      state.mounted = false
    }
  }, [])
  const current = catalog.data
  const unavailableCapabilities = current
    ? Object.entries(current.capabilities).filter(([, capability]) => capability.state !== 'ready')
    : []
  const setup = progress ?? status.data
  const selection = mapping ??
    current?.mapping ?? { version: 1 as const, objects: {}, relations: {}, presentations: [] }
  const guarded = async (action: () => Promise<void>) => {
    if (pending || !scope || !current?.canConfigure) return
    setPending(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      if (live.current.mounted && live.current.fence === fence) {
        setError(failure instanceof ApiClientError ? (failure.code ?? 'failed') : 'failed')
      }
    } finally {
      if (live.current.mounted && live.current.fence === fence) {
        setPending(false)
        await client.invalidateQueries({ queryKey: commsCrmKeys.all })
      }
    }
  }
  const review = () =>
    guarded(async () => {
      const result = CrmProfileProposalSchema.parse(
        await api.post(`${crmProfilesBase(scope!)}/review`, { mapping: selection }),
      )
      if (live.current.mounted && live.current.fence === fence) setProposal(result)
    })
  const advance = async (initial: CrmProfileSetupResult, acceptContinuation = false) => {
    let result = initial
    for (let count = 0; count < 200 && live.current.mounted && live.current.fence === fence; count++) {
      if (result.state !== 'running' && !(result.state === 'confirmation' && acceptContinuation)) break
      result = CrmProfileSetupResultSchema.parse(
        await api.post(`${crmProfilesBase(scope!)}/advance`, {
          setupId: result.setupId,
          confirmed: true,
          ...(acceptContinuation ? { acceptContinuation: true } : {}),
        }),
      )
      acceptContinuation = false
      if (live.current.mounted && live.current.fence === fence) setProgress(result)
    }
  }
  const install = () =>
    guarded(async () => {
      if (!proposal) return
      const result = CrmProfileSetupResultSchema.parse(
        await api.post(`${crmProfilesBase(scope!)}/install`, {
          authorityVersion: proposal.authorityVersion,
          schemaVersion: proposal.schemaVersion,
          proposalHash: proposal.proposalHash,
          mapping: selection,
          confirmed: true,
          ...(setup && setup.state !== 'complete' ? { replaceSetupId: setup.setupId } : {}),
        }),
      )
      if (!live.current.mounted || live.current.fence !== fence) return
      setProgress(result)
      setProposal(null)
      await advance(result)
    })
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        title={t('profiles.setup.title')}
        actions={
          scope
            ? [
                {
                  id: 'crm-objects',
                  kind: 'link',
                  href: crmObjectsPath(scope),
                  label: t('profiles.objects'),
                  priority: 70,
                },
              ]
            : undefined
        }
      />
      {creating && current ? (
        <CrmObjectDefinitionDialog catalog={current} onClose={() => setCreating(false)} />
      ) : null}
      <PageBody>
        <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
          {() =>
            scope ? (
              <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={catalog}>
                {() =>
                  current ? (
                    <div className="grid gap-5">
                      <p className="text-sm text-[color:var(--tx2)]">{t('profiles.setup.help')}</p>
                      {unavailableCapabilities.length ? (
                        <Notice tone="neutral">
                          <ul className="grid gap-2">
                            {unavailableCapabilities.map(([name, capability]) => (
                              <li key={name}>
                                {t(`profiles.setup.capabilities.${name}`)}:{' '}
                                {t(`profiles.setup.capabilityStates.${capability.state}`)}
                              </li>
                            ))}
                          </ul>
                        </Notice>
                      ) : null}
                      {error ? (
                        <Notice role="alert" tone="danger">
                          {t(`fields.errors.${error}`, { defaultValue: t('fields.failed') })}
                        </Notice>
                      ) : null}
                      {!current.canConfigure ? (
                        <Notice tone="neutral">{t('fields.adminRequired')}</Notice>
                      ) : (
                        <>
                          <div className="grid gap-4 sm:grid-cols-2">
                            {ClientProfileRoleSchema.options.map((role) => (
                              <FormField key={role} label={t(`profiles.roles.${role}`)}>
                                <Select
                                  disabled={pending}
                                  value={selection.objects[role] ?? ''}
                                  onChange={(event) => {
                                    const objects = { ...selection.objects }
                                    if (event.target.value) objects[role] = event.target.value
                                    else delete objects[role]
                                    setMapping({ ...selection, objects })
                                    setProposal(null)
                                  }}
                                >
                                  <option value="">{t('profiles.setup.defaultObject')}</option>
                                  {current.objects.map((object) => (
                                    <option key={object.id} value={object.id}>
                                      {object.label}
                                    </option>
                                  ))}
                                </Select>
                              </FormField>
                            ))}
                          </div>
                          <details>
                            <summary className="cursor-pointer text-sm font-semibold text-[color:var(--tx)]">
                              {t('profiles.setup.mapRelationships')}
                            </summary>
                            <div className="grid gap-4 py-4 sm:grid-cols-2">
                              {ClientRelationRoleSchema.options.map((role) => (
                                <FormField key={role} label={t(`profiles.relationRoles.${role}`)}>
                                  <Select
                                    disabled={pending}
                                    multiple
                                    value={selection.relations[role] ?? []}
                                    onChange={(event) => {
                                      const relations = { ...selection.relations }
                                      const ids = Array.from(event.target.selectedOptions).map(
                                        (option) => option.value,
                                      )
                                      if (ids.length) relations[role] = ids
                                      else delete relations[role]
                                      setMapping({ ...selection, relations })
                                      setProposal(null)
                                    }}
                                  >
                                    {current.relations.map((relation) => (
                                      <option key={relation.id} value={relation.id}>
                                        {relation.label} ·{' '}
                                        {
                                          current.objects.find(
                                            (object) => object.id === relation.fromObjectId,
                                          )?.label
                                        }
                                        {' → '}
                                        {current.objects.find((object) => object.id === relation.toObjectId)
                                          ?.label ?? t('profiles.objects')}
                                      </option>
                                    ))}
                                  </Select>
                                </FormField>
                              ))}
                            </div>
                          </details>
                          <div className="flex flex-wrap gap-3">
                            <button
                              className="admin-button admin-button-primary"
                              disabled={pending}
                              onClick={() => void review()}
                              type="button"
                            >
                              {t('profiles.setup.review')}
                            </button>
                            <button
                              className="admin-button admin-button-secondary"
                              disabled={pending || current.capabilities.objectDefinition.state !== 'ready'}
                              onClick={() => setCreating(true)}
                              type="button"
                            >
                              {t('profiles.newObject')}
                            </button>
                          </div>
                          {proposal ? (
                            <div className="grid gap-4">
                              <RowList label={t('profiles.setup.review')}>
                                {proposal.steps.map((step) => (
                                  <Row
                                    key={step.key}
                                    title={step.label}
                                    subtitle={t(`profiles.setup.steps.${step.state}`)}
                                  />
                                ))}
                              </RowList>
                              {!proposal.supported ? (
                                <Notice tone="warning">{t('profiles.setup.conflicts')}</Notice>
                              ) : (
                                <button
                                  className="admin-button admin-button-primary justify-self-start"
                                  disabled={pending}
                                  onClick={() => void install()}
                                  type="button"
                                >
                                  {t('profiles.setup.install')}
                                </button>
                              )}
                            </div>
                          ) : null}
                          {setup ? (
                            <Notice role="status" tone={setup.state === 'complete' ? 'success' : 'neutral'}>
                              <p>
                                {t(`profiles.setup.states.${setup.state}`)} · {setup.completed}/{setup.total}
                              </p>
                              {setup.message ? <p className="mt-2">{setup.message}</p> : null}
                              {setup.state !== 'complete' ? (
                                <p className="mt-2 text-sm">{t('profiles.setup.resumeHelp')}</p>
                              ) : null}
                              {setup.state === 'running' && !setup.needsReview ? (
                                <button
                                  className="admin-button admin-button-secondary mt-3"
                                  disabled={pending}
                                  onClick={() => void guarded(() => advance(setup))}
                                  type="button"
                                >
                                  {t('profiles.setup.resume')}
                                </button>
                              ) : null}
                              {setup.state === 'confirmation' && !setup.needsReview ? (
                                <button
                                  className="admin-button admin-button-primary mt-3"
                                  disabled={pending}
                                  onClick={() => void guarded(() => advance(setup, true))}
                                  type="button"
                                >
                                  {t('fields.confirm')}
                                </button>
                              ) : null}
                            </Notice>
                          ) : null}
                        </>
                      )}
                      <Link className="text-sm text-[color:var(--lnk)] underline" to={crmObjectsPath(scope)}>
                        {t('profiles.objects')}
                      </Link>
                    </div>
                  ) : null
                }
              </QueryState>
            ) : (
              <EmptyState>{t('detail.unavailable')}</EmptyState>
            )
          }
        </QueryState>
      </PageBody>
    </div>
  )
}

export const CommsProfileModelPage = () => {
  const identity = useCrmIdentity()
  const { provider, teamId } = useParams()
  return <CommsProfileModelBody key={`${identity}:${provider}:${teamId}`} />
}
