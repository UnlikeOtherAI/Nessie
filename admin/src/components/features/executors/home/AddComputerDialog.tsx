import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { UserRecord } from '../../../../lib/api-client'
import { CodeInput } from '../../../primitives/CodeInput'
import { Icon } from '../../../primitives/icons'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import {
  ConnectedStep, Heading, ShareStep, TestingStep, type AddConnection, type ShareChoice,
} from './AddComputerConnectSteps'
import { NessieComputerIcon } from './computer-glyphs'
import { useComputerWords } from './computer-presentation'
import { publishedTerminalChannels, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { CopyAddress } from './CopyAddress'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { ExampleScreen } from './ExampleScreen'
import { InstallTerminal } from './InstallTerminal'

export type { AddConnection, ShareChoice } from './AddComputerConnectSteps'

export const ADD_STEPS = ['installed', 'code', 'enter', 'testing', 'connected', 'share'] as const
export type AddStep = (typeof ADD_STEPS)[number]

/** Why a code was refused, in the terms the person can act on. */
export type CodeRefusal = 'invalid' | 'noTeam' | 'tooMany' | 'unavailable'
export type CodeOutcome = { ok: true } | { ok: false; refusal: CodeRefusal }

export type AddComputerDialogProps = {
  /** The connection the accepted code started; null until a code is accepted. */
  connection: AddConnection | null
  /** Step "Enter it" opened with a refused code, for the picture of that state. */
  initialCodeRefusal?: CodeRefusal
  /** Step 1 opened with the downloads already shown. */
  initialShowInstall?: boolean
  initialStep?: AddStep
  manifest: DownloadsManifest
  nessieAddress: string
  onClose: () => void
  /** Inside Nessie Desktop: connect the computer it runs on, which then reports its own code. */
  onConnectThisComputer?: () => Promise<CodeOutcome>
  /** Done: open the new computer, on its Agents tab when the person asked to choose agents. */
  onFinished: (destination: 'agents' | 'computer') => void
  onKeepWaiting: () => void
  onShare: (choice: ShareChoice) => Promise<boolean>
  onSubmitCode: (code: string) => Promise<CodeOutcome>
  open: boolean
  shell: ComputersShell
  teamName: string
  /** The people it could be shared with, drawn by the same control that addresses a message. */
  users: UserRecord[]
}

const StepStrip = ({ current }: { current: AddStep }) => {
  const { t } = useTranslation('computersHome')
  const index = ADD_STEPS.indexOf(current)
  return (
    <ol aria-label={t('add.steps.label')} className="grid grid-cols-6 gap-1 text-xs">
      {ADD_STEPS.map((step, position) => {
        const state = position < index ? 'done' : position === index ? 'current' : 'later'
        const ring = state === 'current' ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
          : state === 'done' ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
            : 'bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]'
        return (
          <li aria-current={state === 'current' ? 'step' : undefined} className="grid justify-items-center gap-1.5 text-center"
            key={step}>
            <span className={`flex h-7 w-7 items-center justify-center rounded-full font-semibold ${ring}`}>
              {state === 'done' ? <Icon name="check" size="sm" /> : position + 1}
            </span>
            {/* On a phone only the current step is named; six names do not fit beside each other. */}
            <span className={state === 'current' ? 'font-medium text-[color:var(--tx)]' : 'hidden text-[color:var(--tx3)] sm:block'}>
              {t(`add.steps.${step}`)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** The app's code screen, as an unmistakable example: the code is dots, the Copy button is the point. */
const CodeExample = () => {
  const { t } = useTranslation('computersHome')
  return (
    <ExampleScreen caption={t('add.code.exampleCaption')}>
      <div className="overflow-hidden rounded-lg border border-[color:var(--info-text)] bg-[color:var(--panel)] shadow-md">
        <div className="flex items-center gap-2 bg-[color:var(--info)] px-3 py-1.5 text-xs font-semibold text-[color:var(--on-accent)]">
          <img alt="" className="h-4 w-4 rounded" src="/nessie-computer-icon.png" />
          {t('appName')}
        </div>
        <div className="grid gap-2 px-4 py-3 text-center">
          <span className="text-xs uppercase tracking-[0.16em] text-[color:var(--tx3)]">{t('add.code.exampleLabel')}</span>
          <span className="font-mono text-2xl tracking-[0.25em] text-[color:var(--tx)]">{'•••• ••••'}</span>
          <span className="admin-button admin-button-primary pointer-events-none mx-auto inline-flex items-center gap-1.5">
            <Icon name="copy" size="sm" />
            {t('add.code.exampleCopy')}
          </span>
        </div>
      </div>
    </ExampleScreen>
  )
}

const strong = <strong className="text-[color:var(--tx)]" />

export const AddComputerDialog = (props: AddComputerDialogProps) => (props.open ? <AddComputerFlow {...props} /> : null)

/**
 * Add a computer, as the steps a person would say out loud: is the app
 * installed, get a code from it, type it in, wait while Nessie hears from the
 * computer, see it connected, and share it if they want to. Nothing here asks
 * the person to compare a fingerprint; the code is the whole proof they give.
 */
const AddComputerFlow = ({
  connection, initialCodeRefusal, initialShowInstall = false, initialStep = 'installed', manifest, nessieAddress, onClose,
  onConnectThisComputer, onFinished, onKeepWaiting, onShare, onSubmitCode, shell, teamName, users,
}: AddComputerDialogProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const [step, setStep] = useState<AddStep>(initialStep)
  const [showInstall, setShowInstall] = useState(initialShowInstall)
  const [code, setCode] = useState(initialCodeRefusal ? '01234567' : '')
  const [refusal, setRefusal] = useState<CodeRefusal | null>(initialCodeRefusal ?? null)
  const [busy, setBusy] = useState(false)
  const secondary = 'admin-button admin-button-secondary'
  const primary = 'admin-button admin-button-primary'
  const hasTerminal = publishedTerminalChannels(manifest).length > 0

  // The computer answering is what moves the flow on; nobody presses anything for it.
  const online = connection?.state === 'online'
  useEffect(() => {
    if (online && step === 'testing') setStep('connected')
  }, [online, step])

  const accept = async (attempt: () => Promise<CodeOutcome>) => {
    setBusy(true)
    setRefusal(null)
    try {
      const outcome = await attempt()
      if (outcome.ok) setStep('testing')
      else setRefusal(outcome.refusal)
    } finally { setBusy(false) }
  }

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open size="lg" title={t('add.title')}>
      <div className="grid gap-6">
        <StepStrip current={step} />

        {step === 'installed' ? (
          <div className="grid gap-4">
            <div className="flex items-start gap-4">
              <span className="shrink-0"><NessieComputerIcon size={48} /></span>
              <Heading text={t('add.installed.text')} title={t('add.installed.title')} />
            </div>
            {shell.kind === 'desktop' && onConnectThisComputer ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
                bg-[color:var(--accent-soft)] px-4 py-3 text-sm">
                <span className="text-[color:var(--tx)]">{t('add.installed.desktop', { os: words.os(shell.os) })}</span>
                <button className={primary} disabled={busy} onClick={() => void accept(onConnectThisComputer)} type="button">
                  {busy ? t('add.installed.connecting') : t('connectThisComputer')}
                </button>
              </div>
            ) : null}
            {refusal ? <FormError>{t(`add.refusal.${refusal}`)}</FormError> : null}
            {showInstall ? (
              <div className="grid gap-4">
                <div className="grid grid-cols-2 gap-3 sm:gap-5">
                  <MacDownloadTile compact target={manifest.macos} />
                  <WindowsDownloadTile compact target={manifest.windows} />
                </div>
                {hasTerminal ? (
                  <details className="group grid gap-3">
                    <summary className="cursor-pointer list-none text-sm text-[color:var(--lnk)] hover:underline">
                      {t('add.installed.terminal')}
                    </summary>
                    <InstallTerminal manifest={manifest} />
                  </details>
                ) : null}
              </div>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">{t('cancel')}</button>
              {showInstall ? null : (
                <button className={secondary} onClick={() => setShowInstall(true)} type="button">{t('add.installed.notYet')}</button>
              )}
              <button className={primary} onClick={() => { setRefusal(null); setStep('code') }} type="button">
                {t('add.installed.yes')}
              </button>
            </FormActions>
          </div>
        ) : null}

        {step === 'code' ? (
          <div className="grid gap-4">
            <Heading text={t('add.code.text')} title={t('add.code.title')} />
            <ol className="grid gap-2 text-sm text-[color:var(--tx2)]">
              {(['open', 'addTeam', 'address', 'copy'] as const).map((key, index) => (
                <li className="flex gap-2" key={key}>
                  <span className="font-semibold text-[color:var(--tx)]">{index + 1}.</span>
                  <span>
                    <Trans components={{ addr: <CopyAddress address={nessieAddress} />, strong }}
                      i18nKey={`add.code.steps.${key}`} ns="computersHome" />
                  </span>
                </li>
              ))}
            </ol>
            <CodeExample />
            {hasTerminal ? (
              <p className="text-xs text-[color:var(--tx3)]">
                <Trans components={{ code: <code className="font-mono" /> }} i18nKey="add.code.cli" ns="computersHome" />
              </p>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={() => setStep('installed')} type="button">{t('back')}</button>
              <button className={primary} onClick={() => setStep('enter')} type="button">{t('add.code.next')}</button>
            </FormActions>
          </div>
        ) : null}

        {step === 'enter' ? (
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (code.length === 8 && !busy) void accept(() => onSubmitCode(code))
          }}>
            <Heading text={t('add.enter.text')} title={t('add.enter.title')} />
            <CodeInput groupSize={4} label={t('add.enter.label')} length={8}
              onChange={(value) => { setCode(value.replace(/\D/g, '')); setRefusal(null) }} value={code} />
            <FormError>{refusal ? t(`add.refusal.${refusal}`) : null}</FormError>
            <FormActions>
              <button className={secondary} disabled={busy} onClick={() => setStep('code')} type="button">{t('back')}</button>
              <button className={primary} disabled={busy || code.length !== 8} type="submit">
                {busy ? t('add.enter.checking') : t('add.enter.connect')}
              </button>
            </FormActions>
          </form>
        ) : null}

        {step === 'testing' && connection ? (
          <TestingStep connection={connection} onClose={onClose} onKeepWaiting={onKeepWaiting}
            onOpenComputer={() => onFinished('computer')}
            onStartAgain={() => { setCode(''); setStep('code') }} />
        ) : null}

        {step === 'connected' && connection ? (
          <ConnectedStep connection={connection} onClose={onClose} onContinue={() => setStep('share')} />
        ) : null}

        {step === 'share' && connection ? (
          <ShareStep machineName={connection.machineName} onFinished={onFinished} onShare={onShare} teamName={teamName}
            users={users} />
        ) : null}
      </div>
    </Dialog>
  )
}
