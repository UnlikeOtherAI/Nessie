import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { UserRecord } from '../../../lib/api-client'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { Button } from '../../primitives/Button'
import { Checkbox } from '../../primitives/Checkbox'
import { Icon } from '../../primitives/icons'
import { Notice } from '../../primitives/Notice'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { ProjectAvatar } from '../../shared/ProjectAvatar'
import { RecipientBar } from '../../shared/RecipientBar'
import { StepHeading } from '../../shared/StepHeading'
import { StepStrip } from '../../shared/StepStrip'
import type { RepositoryHost, ReviewLaunchConfig, ReviewPartKind } from '../../../lib/deep-test-model'
import { useDeepTestWords } from './deep-test-words'
import { defaultTrackPickerValue, toReviewLaunchConfig, TrackPicker, type TrackPickerValue } from './TrackPicker'

export const NEW_PROJECT_STEPS = ['repository', 'permission', 'people', 'ready'] as const
export type NewProjectStep = (typeof NEW_PROJECT_STEPS)[number]

export type NewSecurityProject = {
  branch: string
  decepticon?: ReviewLaunchConfig['decepticon']
  host: RepositoryHost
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
 * review starts by itself once the project exists. DeepTest reads every host
 * the same way, with an address and a token that can read that one repository:
 * a team's GitHub connection never hands its own access to another service.
 */
export const NewSecurityProjectDialog = ({
  initialHost = 'github', initialStep = 'repository', onClose, onCreate, onOpenProject, open, organisation, users,
}: NewSecurityProjectDialogProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const [step, setStep] = useState<NewProjectStep>(initialStep)
  const [host, setHost] = useState<RepositoryHost>(initialHost)
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')
  const [branch, setBranch] = useState('main')
  const [allowed, setAllowed] = useState(initialStep !== 'repository' && initialStep !== 'permission')
  const [name, setName] = useState('')
  const [people, setPeople] = useState<Recipient[]>([])
  const [trackPicker, setTrackPicker] = useState<TrackPickerValue>(() => defaultTrackPickerValue(['security']))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(initialStep === 'ready' ? 'new' : null)
  const [readyText, setReadyText] = useState<'text' | 'notStarted' | 'notStartedAgain'>('text')

  const repository = address.trim()
  const repositoryReady = /^(https?:\/\/|ssh:\/\/|git@)\S+/.test(repository) && token.trim().length > 0
    && branch.trim().length > 0

  const chooseHost = (next: RepositoryHost) => {
    setHost(next)
    setAllowed(false)
  }
  const create = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const launch = toReviewLaunchConfig(trackPicker)
      const result = await onCreate({
        branch: branch.trim(), host, name: name.trim(), repository,
        token: token.trim(), userIds: people.map((person) => person.id),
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
  const summary = (
    <div className="flex items-center gap-3 rounded-lg border border-[color:var(--sep)] px-3 py-2.5">
      <Icon className="text-[color:var(--tx3)]" name="code" />
      <div className="grid min-w-0 gap-0.5">
        <span className="truncate font-mono text-sm text-[color:var(--tx)]">{repository}</span>
        <span className="text-xs text-[color:var(--tx3)]">{words.host(host)} · {branch}</span>
      </div>
    </div>
  )

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open={open} size="lg" title={t('newProject')}>
      <div className="grid gap-6" data-testid="deep-test-new-project-dialog">
        <StepStrip current={step} label={t('new.steps.label')}
          steps={NEW_PROJECT_STEPS.map((id) => ({ id, label: t(`new.steps.${id}`) }))} />

        {step === 'repository' ? (
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (repositoryReady) { if (!name) setName(nameFromRepository(repository)); setStep('permission') }
          }}>
            <StepHeading text={t('new.repository.text')} title={t('new.repository.title')} />
            <ChoiceGroup label={t('new.repository.host')} labelHidden onChange={chooseHost} options={[
              { description: t('new.repository.githubText'), label: words.host('github'), value: 'github' },
              { description: t('new.repository.gitlabText'), label: words.host('gitlab'), value: 'gitlab' },
              { description: t('new.repository.gitText'), label: words.host('git'), value: 'git' },
            ]} value={host} variant="card" />
            <FormField help={t('new.repository.addressHelp')} label={t('new.repository.address')} required>
              <Input autoComplete="off" mono onChange={(event) => { setAddress(event.target.value); setAllowed(false) }}
                spellCheck={false} value={address} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField label={t('new.repository.token')} required>
                <Input autoComplete="off" mono onChange={(event) => setToken(event.target.value)} type="password" value={token} />
              </FormField>
              <FormField label={t('new.repository.branch')} required>
                <Input autoComplete="off" mono onChange={(event) => setBranch(event.target.value)} spellCheck={false}
                  value={branch} />
              </FormField>
            </div>
            <p className="text-xs text-[color:var(--tx3)]">{t('new.repository.tokenHelp')}</p>
            <FormActions wrap>
              <Button onClick={onClose}>{t('cancel')}</Button>
              <Button disabled={!repositoryReady} type="submit" variant="primary">{t('continue')}</Button>
            </FormActions>
          </form>
        ) : null}

        {step === 'permission' ? (
          <div className="grid gap-4">
            <StepHeading text={t('new.permission.text', { organisation })} title={t('new.permission.title', { organisation })} />
            {summary}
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
            if (name.trim() && trackPicker.tracks.length > 0 && !busy) void create()
          }}>
            <StepHeading text={t('new.people.text')} title={t('new.people.title')} />
            <FormField label={t('new.people.name')} required>
              <Input disabled={busy} onChange={(event) => setName(event.target.value)} value={name} />
            </FormField>
            <TrackPicker disabled={busy} onChange={setTrackPicker} value={trackPicker} />
            <div className="grid gap-1.5">
              <RecipientBar agents={[]} closeAfterSelection disabled={busy} label={t('new.people.people')} onChange={setPeople}
                placeholder={t('new.people.search')} recipients={people} token={null} users={users} />
            </div>
            <Notice tone="neutral">{t('new.people.note')}</Notice>
            <p className="text-sm text-[color:var(--tx2)]">{t('new.people.starts')}</p>
            <FormError>{failed ? t('new.people.failed') : null}</FormError>
            <FormActions wrap>
              <Button disabled={busy} onClick={() => setStep('permission')}>{t('back')}</Button>
              <Button data-testid="deep-test-new-create" disabled={!name.trim() || trackPicker.tracks.length === 0} loading={busy} type="submit" variant="primary">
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
