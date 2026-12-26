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
import { Input, Select } from '../../shared/FormControls'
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

/** A repository a connected account can read, and its branches, default first. */
export type RepositoryChoice = { branches: readonly string[]; label: string }

export type NewSecurityProject = {
  branch: string
  decepticon?: ReviewLaunchConfig['decepticon']
  host: RepositoryHost
  name: string
  /** `owner/name` on a connected account, or the address of any other Git server. */
  repository: string
  scope?: ReviewLaunchConfig['scope']
  /** Only for another Git server: a token that can read the repository and nothing else. */
  token?: string
  tracks?: ReviewPartKind[]
  userIds: string[]
}

export type NewSecurityProjectDialogProps = {
  /** What each connected account can read; null where no account is connected yet. */
  connected: Record<'github' | 'gitlab', readonly RepositoryChoice[] | null>
  initialHost?: RepositoryHost
  initialStep?: NewProjectStep
  onClose: () => void
  /** Opens the place where a GitHub or GitLab account is connected. */
  onConnectAccount: (host: 'github' | 'gitlab') => void
  onCreate: (project: NewSecurityProject) => Promise<{ ok: true; projectId: string } | { ok: false }>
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
  connected, initialHost = 'github', initialStep = 'repository', onClose, onConnectAccount, onCreate, onOpenProject, open,
  organisation, users,
}: NewSecurityProjectDialogProps) => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const { t: shell } = useTranslation('shell')
  const words = useDeepTestWords()
  const [step, setStep] = useState<NewProjectStep>(initialStep)
  const [host, setHost] = useState<RepositoryHost>(initialHost)
  const first = (which: RepositoryHost) => (which === 'git' ? undefined : connected[which]?.[0])
  const [picked, setPicked] = useState<string>(first(initialHost)?.label ?? '')
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')
  const [branch, setBranch] = useState<string>(first(initialHost)?.branches[0] ?? 'main')
  const [allowed, setAllowed] = useState(initialStep !== 'repository' && initialStep !== 'permission')
  const [name, setName] = useState(nameFromRepository(first(initialHost)?.label ?? ''))
  const [people, setPeople] = useState<Recipient[]>([])
  const [trackPicker, setTrackPicker] = useState<TrackPickerValue>(() => defaultTrackPickerValue(['security']))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(initialStep === 'ready' ? 'new' : null)

  const account = host === 'git' ? null : connected[host]
  const repository = host === 'git' ? address.trim() : picked
  const branches = account?.find((choice) => choice.label === picked)?.branches ?? []
  const repositoryReady = host === 'git'
    ? /^(https?:\/\/|ssh:\/\/|git@)\S+/.test(repository) && token.trim().length > 0 && branch.trim().length > 0
    : Boolean(account && picked && branch)

  const chooseHost = (next: RepositoryHost) => {
    setHost(next)
    setAllowed(false)
    const choice = first(next)
    setPicked(choice?.label ?? '')
    setBranch(choice?.branches[0] ?? 'main')
    setName(nameFromRepository(next === 'git' ? address : choice?.label ?? ''))
  }
  const chooseRepository = (label: string) => {
    setPicked(label)
    setAllowed(false)
    setBranch(account?.find((choice) => choice.label === label)?.branches[0] ?? 'main')
    setName(nameFromRepository(label))
  }
  const create = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const launch = toReviewLaunchConfig(trackPicker)
      const result = await onCreate({
        branch: branch.trim(), host, name: name.trim(), repository,
        ...(host === 'git' ? { token: token.trim() } : {}),
        userIds: people.map((person) => person.id),
        tracks: launch.tracks,
        ...(launch.decepticon ? { decepticon: launch.decepticon } : {}),
        ...(launch.scope ? { scope: launch.scope } : {}),
      })
      if (result.ok) { setCreatedId(result.projectId); setStep('ready') } else setFailed(true)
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
            {host === 'git' ? (
              <div className="grid gap-4">
                <FormField help={t('new.repository.addressHelp')} label={t('new.repository.address')} required>
                  <Input autoComplete="off" mono onChange={(event) => setAddress(event.target.value)} spellCheck={false}
                    value={address} />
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
              </div>
            ) : account ? (
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
                <FormField label={t('new.repository.repository')} required>
                  <Select onChange={(event) => chooseRepository(event.target.value)} value={picked}>
                    {account.map((choice) => <option key={choice.label} value={choice.label}>{choice.label}</option>)}
                  </Select>
                </FormField>
                <FormField label={t('new.repository.branch')} required>
                  <Select onChange={(event) => setBranch(event.target.value)} value={branch}>
                    {branches.map((value) => <option key={value} value={value}>{value}</option>)}
                  </Select>
                </FormField>
              </div>
            ) : (
              <div className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-4" data-testid="deep-test-connect-account">
                <p className="text-sm text-[color:var(--tx2)]">
                  {t('new.repository.notConnected', { host: words.host(host), other: words.host('git') })}
                </p>
                <div>
                  <Button onClick={() => onConnectAccount(host)} wrap>
                    {common('setupDoorway.action', { place: [shell('navigation.admin'),
                      shell('adminNav.adminNavigation.groups.connections')].join(' › ') })}
                    <Icon name="arrowRight" size="sm" />
                  </Button>
                </div>
              </div>
            )}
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
              <StepHeading text={t('new.ready.text')} title={t('new.ready.title', { name: name || t('new.ready.fallbackName') })} />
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
