import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { UserRecord } from '../../../lib/api-client'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { Button } from '../../primitives/Button'
import { Checkbox } from '../../primitives/Checkbox'
import { Icon } from '../../primitives/icons'
import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { ProjectAvatar } from '../../shared/ProjectAvatar'
import { RecipientBar } from '../../shared/RecipientBar'
import { StepHeading } from '../../shared/StepHeading'
import { StepStrip } from '../../shared/StepStrip'
import type {
  InferenceId, InferenceOption, RepositoryHost, ReviewLaunchConfig, ReviewPartKind,
} from '../../../lib/deep-test-model'
import { DEFAULT_INFERENCE, InferenceChoice } from './InferenceChoice'
import { emptyRepository, repositoryReady, toRepositoryInput } from './repository-form'
import { RepositoryFields, RepositorySummary } from './RepositoryFields'
import { defaultTrackPickerValue, toReviewLaunchConfig, TrackPicker, trackPickerReady, type TrackPickerValue } from './TrackPicker'

export const NEW_PROJECT_STEPS = ['repository', 'permission', 'people', 'ready'] as const
export type NewProjectStep = (typeof NEW_PROJECT_STEPS)[number]

export type NewSecurityProject = {
  branch: string
  decepticon?: ReviewLaunchConfig['decepticon']
  host: RepositoryHost
  inference: InferenceId
  name: string
  /** The address the repository is cloned from. */
  repository: string
  scope?: ReviewLaunchConfig['scope']
  /** A token that can read the repository and nothing else. */
  token: string
  tracks?: ReviewPartKind[]
  userIds: string[]
}

export type NewSecurityProjectDialogProps = {
  inference?: readonly InferenceOption[]
  initialHost?: RepositoryHost
  initialStep?: NewProjectStep
  onClose: () => void
  /**
   * `reviewStarted` is false when the project exists but its first review did not start. An
   * `investigationId` then says the review is on the project page, waiting to be run again.
   */
  onCreate: (project: NewSecurityProject) =>
    Promise<{ ok: true; projectId: string; reviewStarted: boolean; investigationId: string | null } | { ok: false }>
  onOpenProject: (projectId: string) => void
  open: boolean
  organisation: string
  users: UserRecord[]
}

/** `https://git.example.com/team/payments.git` → `payments`; `northwind/payments` → `payments`. */
const nameFromRepository = (repository: string): string => {
  const last = repository.trim().replace(/\.git$/, '').split(/[/:]/).filter(Boolean).pop() ?? ''
  return last ? last.charAt(0).toUpperCase() + last.slice(1).replace(/[-_]+/g, ' ') : ''
}

/**
 * Starting a security project, as the four things a person decides: where the
 * code is, that the organisation may test it, what the project is called and
 * who may open it. The declaration has a step of its own because it is the
 * promise the agreement rests on, made again for each repository. The first
 * review starts by itself once the project exists.
 */
export const NewSecurityProjectDialog = ({
  inference = DEFAULT_INFERENCE, initialHost = 'github', initialStep = 'repository', onClose, onCreate, onOpenProject, open,
  organisation, users,
}: NewSecurityProjectDialogProps) => {
  const { t } = useTranslation('deepTest')
  const [step, setStep] = useState<NewProjectStep>(initialStep)
  const [source, setSource] = useState(() => emptyRepository(initialHost))
  const [allowed, setAllowed] = useState(initialStep !== 'repository' && initialStep !== 'permission')
  const [name, setName] = useState('')
  const [people, setPeople] = useState<Recipient[]>([])
  const [trackPicker, setTrackPicker] = useState<TrackPickerValue>(() => defaultTrackPickerValue(['security']))
  const [runsOn, setRunsOn] = useState<InferenceId>('external')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(initialStep === 'ready' ? 'new' : null)
  const [readyText, setReadyText] = useState<'text' | 'notStarted' | 'notStartedAgain'>('text')

  const repository = source.address.trim()
  const sourceReady = repositoryReady(source, true)
  const peopleReady = name.trim().length > 0 && trackPickerReady(trackPicker)

  const create = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const launch = toReviewLaunchConfig(trackPicker)
      const result = await onCreate({
        ...toRepositoryInput(source), inference: runsOn, name: name.trim(),
        token: source.token.trim(), userIds: people.map((person) => person.id),
        tracks: launch.tracks,
        ...(launch.decepticon ? { decepticon: launch.decepticon } : {}),
        ...(launch.scope ? { scope: launch.scope } : {}),
      })
      if (result.ok) {
        setCreatedId(result.projectId)
        setReadyText(result.reviewStarted ? 'text' : result.investigationId ? 'notStartedAgain' : 'notStarted')
        setStep('ready')
      } else setFailed(true)
    } finally { setBusy(false) }
  }
  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open={open} size="lg" title={t('newProject')}>
      <div className="grid gap-6" data-testid="deep-test-new-project-dialog">
        <StepStrip current={step} label={t('new.steps.label')}
          steps={NEW_PROJECT_STEPS.map((id) => ({ id, label: t(`new.steps.${id}`) }))} />

        {step === 'repository' ? (
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (sourceReady) { if (!name) setName(nameFromRepository(repository)); setStep('permission') }
          }}>
            <StepHeading text={t('new.repository.text')} title={t('new.repository.title')} />
            <RepositoryFields onChange={(next) => {
              if (next.address !== source.address || next.host !== source.host) setAllowed(false)
              setSource(next)
            }} tokenNeeded value={source} />
            <FormActions wrap>
              <Button onClick={onClose}>{t('cancel')}</Button>
              <Button disabled={!sourceReady} type="submit" variant="primary">{t('continue')}</Button>
            </FormActions>
          </form>
        ) : null}

        {step === 'permission' ? (
          <div className="grid gap-4">
            <StepHeading text={t('new.permission.text', { organisation })} title={t('new.permission.title', { organisation })} />
            <RepositorySummary branch={source.branch.trim()} host={source.host} label={repository} />
            <Checkbox checked={allowed} label={t('new.permission.declare', { organisation, repository })} onChange={setAllowed}
              target="touch" />
            <p className="text-xs text-[color:var(--tx3)]">{t('new.permission.records')}</p>
            <FormActions wrap>
              <Button onClick={() => setStep('repository')}>{t('back')}</Button>
              <Button data-testid="deep-test-new-permission-next" disabled={!allowed} onClick={() => setStep('people')}
                variant="primary">{t('continue')}</Button>
            </FormActions>
          </div>
        ) : null}

        {step === 'people' ? (
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (peopleReady && !busy) void create()
          }}>
            <StepHeading text={t('new.people.text')} title={t('new.people.title')} />
            <FormField label={t('new.people.name')} required>
              <Input disabled={busy} onChange={(event) => setName(event.target.value)} value={name} />
            </FormField>
            <TrackPicker disabled={busy} onChange={setTrackPicker} value={trackPicker} />
            <InferenceChoice disabled={busy} onChange={setRunsOn} options={inference} value={runsOn} />
            <div className="grid gap-1.5">
              <RecipientBar agents={[]} closeAfterSelection disabled={busy} label={t('new.people.people')} onChange={setPeople}
                placeholder={t('new.people.search')} recipients={people} token={null} users={users} />
            </div>
            <Notice tone="neutral">{t('new.people.note')}</Notice>
            <p className="text-sm text-[color:var(--tx2)]">{t('new.people.starts')}</p>
            <FormError>{failed ? t('new.people.failed') : null}</FormError>
            <FormActions wrap>
              <Button disabled={busy} onClick={() => setStep('permission')}>{t('back')}</Button>
              <Button data-testid="deep-test-new-create" disabled={!peopleReady} loading={busy} type="submit" variant="primary">
                {t(busy ? 'new.people.creating' : 'new.people.create')}
              </Button>
            </FormActions>
          </form>
        ) : null}

        {step === 'ready' ? (
          <div className="grid gap-4" data-testid="deep-test-new-ready">
            <div className="flex items-start gap-4">
              <ProjectAvatar security size={48} token={null} />
              <StepHeading text={t(`new.ready.${readyText}`)} title={t('new.ready.title', { name: name || t('new.ready.fallbackName') })} />
            </div>
            <p className="text-sm text-[color:var(--tx2)]">
              {people.length === 0 ? t('new.ready.onlyYou') : t('new.ready.people', { count: people.length })}
            </p>
            <FormActions wrap>
              <Button onClick={onClose}>{t('new.ready.close')}</Button>
              <Button onClick={() => { if (createdId) onOpenProject(createdId) }} variant="primary">
                {t('new.ready.open')}
                <Icon name="arrowRight" size="sm" />
              </Button>
            </FormActions>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
