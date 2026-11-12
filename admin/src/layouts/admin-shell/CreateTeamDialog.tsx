import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { toFormErrors } from '../../facades/forms/form-errors'
import {
  newIdempotencyKey,
  pendingCreation,
  useCreateOrganization,
  useCreateTeamTeam,
} from '../../facades/team/provisioning'
import { Dialog } from '../../components/shared/Dialog'
import { FormActions, FormError } from '../../components/shared/FormActions'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { Switch } from '../../components/primitives/Switch'
import { TabBar } from '../../components/primitives/TabBar'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useDetectedBillingRegion, type BillingRegionV1 } from '../../facades/billing/region'
import { BillingRegionChoice } from '../../components/features/billing/BillingRegionChoice'
import { TeamAddressField } from './TeamAddressField'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { creationInputRefused } from '../../facades/team/creation-recovery'

/**
 * Creating an organisation, or a team inside the current one, in place.
 *
 * This replaces the rail's old "Add team" redirect, which sent the person
 * through UnlikeOtherAI's chooser and charged them a second interactive login
 * for what is two fields and a switch.
 *
 * One doorway, one dialog, one strip. The two flows differ upstream — founding
 * an organisation and adding a team to one are different acts with
 * different authorization — but to the person they are the same question
 * ("where do I want to work?") asked at two scopes, so a second entry point
 * would be the look-alike surface Rule zero names.
 *
 * The doorway says "Add team", so the dialog opens on the team tab and is
 * titled "Create a team" for anybody who may create one here. It used to open
 * on the organisation tab, titled "Create an organisation": the door said
 * "team" and the room said "organisation", and founding a whole organisation
 * was one accidental Enter away (2026-09-13 invitation e2e run, F7). Somebody
 * who may not create a team in this organisation still gets the organisation
 * form — that is the only thing open to them — and the dialog says so.
 */

type CreateScope = 'organization' | 'team'

type CreateTeamDialogProps = {
  /** The active organisation's name, so the team tab can say where. */
  organizationName?: string | null
  /** Hidden when the person is not in a UOA-linked team. */
  canCreateTeam: boolean
  onClose: () => void
  open: boolean
}

export const CreateTeamDialog = ({
  canCreateTeam,
  onClose,
  open,
  organizationName,
}: CreateTeamDialogProps) => {
  const { t } = useTranslation('shell')
  const { me } = useAuthSession()
  const creationContext = useTeamContentContext()
  const resumed = useRef<string | null>(null)
  // The chosen tab, or `null` for "whatever this person's authority defaults
  // to". Not seeded into state at mount: `canCreateTeam` depends on a
  // permissions read that can still be in flight when the shell first renders
  // this dialog, and a default captured before that answer arrives would leave
  // an administrator on the organisation tab.
  const [chosenScope, setChosenScope] = useState<CreateScope | null>(null)
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [slug, setSlug] = useState('')
  // An address UOA would refuse must not be submittable; an empty one is fine,
  // because UOA derives one from the name.
  const [addressUsable, setAddressUsable] = useState(true)
  const [formError, setFormError] = useState<string | undefined>()
  // An organisation-wide team: everyone in the organisation is in it. Offered
  // only to an organisation owner or admin, and only when the team is made —
  // the API refuses it from anybody else.
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [organizationWide, setOrganizationWide] = useState(false)
  // A new organisation's billing region, prefilled with the one detected for
  // this person until they choose; it is set as soon as UOA has created it.
  const detectedRegion = useDetectedBillingRegion()
  const [chosenRegion, setChosenRegion] = useState<BillingRegionV1 | null>(null)
  const region = chosenRegion ?? detectedRegion
  // Held across retries so a second attempt is recognised as the same intent.
  const idempotencyKey = useRef(newIdempotencyKey())
  const nameRef = useRef<HTMLInputElement>(null)

  const scope: CreateScope = chosenScope ?? (canCreateTeam ? 'team' : 'organization')

  const createOrganization = useCreateOrganization()
  const createTeam = useCreateTeamTeam()
  const active = scope === 'organization' ? createOrganization : createTeam
  const pending = createOrganization.isPending || createTeam.isPending
  const resumeOrganization = createOrganization.mutateAsync
  const resumeTeam = createTeam.mutateAsync
  useEffect(() => {
    if (!open) { resumed.current = null; return }
    const saved = pendingCreation(creationContext)
    if (!saved) return
    const key = `${creationContext.generation}:${saved.input.idempotencyKey}`
    if (resumed.current === key) return
    resumed.current = key
    const isOrganization = saved.path === '/api/teams/organizations'
    setChosenScope(isOrganization ? 'organization' : 'team')
    setName(saved.input.name)
    setSlug(saved.input.slug ?? '')
    setChosenRegion(saved.input.region ?? null)
    setOrganizationWide(saved.input.organizationWide ?? false)
    idempotencyKey.current = saved.input.idempotencyKey
    const resume = isOrganization ? resumeOrganization : resumeTeam
    void resume(saved.input).then(onClose, (error: unknown) => {
      if (creationInputRefused(error)) idempotencyKey.current = newIdempotencyKey()
      if (isCurrentTeamContent(creationContext)) setFormError(toFormErrors(error).formError ?? t('teams.createFailed'))
    })
  }, [creationContext, onClose, open, resumeOrganization, resumeTeam, t])

  const handleClose = () => {
    if (pending) return
    setName('')
    setNameError(undefined)
    setSlug('')
    setFormError(undefined)
    setChosenScope(null)
    setOrganizationWide(false)
    setChosenRegion(null)
    idempotencyKey.current = newIdempotencyKey()
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (pending) return
    if (!trimmed) {
      setNameError(t('teams.nameRequired'))
      return
    }
    setNameError(undefined)
    if (!addressUsable) return
    setFormError(undefined)
    try {
      await active.mutateAsync({
        idempotencyKey: idempotencyKey.current,
        name: trimmed,
        slug: slug.trim() || undefined,
        ...(offerOrganizationWide && organizationWide ? { organizationWide: true } : {}),
        ...(scope === 'organization' ? { region } : {}),
      })
      // The mutation has already switched and navigated; only the shell is left.
      setName('')
      setSlug('')
      setOrganizationWide(false)
      setChosenRegion(null)
      idempotencyKey.current = newIdempotencyKey()
      onClose()
    } catch (error) {
      if (!isCurrentTeamContent(creationContext)) return
      if (creationInputRefused(error)) idempotencyKey.current = newIdempotencyKey()
      setFormError(
        toFormErrors(error).formError
          ?? t('teams.createFailed'),
      )
    }
  }

  const inOrganization = organizationName?.trim()
  const offerOrganizationWide = scope === 'team' && isOrganizationAdmin && me?.auth.providerType !== 'uoa'

  return (
    <Dialog
      dismissDisabled={pending}
      initialFocusRef={nameRef}
      onClose={handleClose}
      open={open}
      title={scope === 'organization' ? t('teams.createOrganizationTitle') : t('teams.createTeamTitle')}
    >
      <form className="grid gap-4" noValidate onSubmit={handleSubmit}>
        {/* Omitted entirely when only one flow is open to this person: a strip
            with one option is a label pretending to be a choice. */}
        {canCreateTeam ? (
          <TabBar
            ariaLabel={t('teams.whatToCreate')}
            fullWidth
            items={[
              {
                label: inOrganization ? t('teams.inOrganization', { name: inOrganization }) : t('teams.inThisOrganization'),
                value: 'team',
              },
              { label: t('teams.newOrganization'), value: 'organization' },
            ]}
            onChange={(next) => {
              if (pending) return
              setChosenScope(next)
              setFormError(undefined)
            }}
            role="radiogroup"
            value={scope}
          />
        ) : null}

        <FormField error={nameError} label={t('teams.name')} required>
          <Input
            autoComplete="off"
            disabled={pending}
            onChange={(event) => {
              setName(event.target.value)
              if (nameError) setNameError(undefined)
            }}
            placeholder={scope === 'organization' ? t('teams.organizationExample') : t('teams.teamExample')}
            ref={nameRef}
            value={name}
          />
        </FormField>

        <TeamAddressField
          disabled={pending}
          name={name}
          onChange={setSlug}
          onUsableChange={setAddressUsable}
          scope={scope === 'organization' ? 'organisation' : 'team'}
          value={slug}
        />

        {scope === 'organization' ? (
          <BillingRegionChoice context="creation" disabled={pending} onChange={setChosenRegion} value={region} />
        ) : null}

        {offerOrganizationWide ? (
          <div className="grid gap-1">
            {/* The label is the switch's too: pressing the words flips it. */}
            <label className="inline-flex cursor-pointer items-center justify-between gap-3 text-sm text-[color:var(--tx1)]">
              <span>{t('teams.organizationWide')}</span>
              <Switch
                checked={organizationWide}
                describedBy="create-team-organization-wide-hint"
                disabled={pending}
                label={t('teams.organizationWide')}
                onChange={setOrganizationWide}
              />
            </label>
            <p className="text-xs text-[color:var(--tx3)]" id="create-team-organization-wide-hint">
              {t('teams.organizationWideHint')}
            </p>
          </div>
        ) : null}

        <p className="text-xs text-[color:var(--tx3)]">
          {scope === 'organization'
            ? t('teams.organizationExplanation')
            : t('teams.teamExplanation')}
        </p>

        <FormError>{formError}</FormError>

        <FormActions>
          <button
            className="admin-button admin-button-secondary"
            disabled={pending}
            onClick={handleClose}
            type="button"
          >
            {t('teams.cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={pending}
            type="submit"
          >
            {pending
              ? t('teams.creating')
              : scope === 'organization' ? t('teams.createOrganization') : t('teams.createTeam')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
