import { useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { UserRecord } from '../../../../lib/api-client'
import { CodeInput } from '../../../primitives/CodeInput'
import { Icon } from '../../../primitives/icons'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { GuideLink } from '../../../shared/GuideLink'
import { StepStrip } from '../../../shared/StepStrip'
import {
  ConfirmStep, ConnectedStep, Heading, ShareStep, TestingStep, type AddConnection, type FoundComputer,
  type ShareChoice,
} from './AddComputerConnectSteps'
import { NessieComputerIcon } from './computer-glyphs'
import { COMPUTER_SETUP_GUIDE_URL } from './computer-downloads'
import { useComputerWords } from './computer-presentation'
import { publishedTerminalChannels, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { CopyAddress } from './CopyAddress'
import { AllDownloadsLink, MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { ExampleScreen } from './ExampleScreen'
import { OpenNessieComputer, usesCustomNessieServer } from './OpenNessieComputer'
import { InstallTerminal } from './InstallTerminal'

export type { AddConnection, FoundComputer, ShareChoice } from './AddComputerConnectSteps'

export const ADD_STEPS = ['installed', 'code', 'enter', 'testing', 'connected', 'share'] as const
export type AddStep = (typeof ADD_STEPS)[number]

/** Why a code was refused, in the terms the person can act on. */
export type CodeRefusal = 'invalid' | 'noTeam' | 'tooMany' | 'unavailable'
export type CodeOutcome = { ok: true } | { ok: false; refusal: CodeRefusal }

export type AddComputerDialogProps = {
  /** The connection the accepted code started; null until a code is accepted. */
  connection: AddConnection | null
  /** The computer the looked-up code names, waiting for Connect; null before a look-up. */
  found: FoundComputer | null
  /** A code a link brought (`?create=1&code=`): the dialog opens on "Enter it", filled, and looks it up. */
  initialCode?: string
  /** Step "Enter it" opened with a refused code, for the picture of that state. */
  initialCodeRefusal?: CodeRefusal
  /** Step 1 opened with the downloads already shown. */
  initialShowInstall?: boolean
  initialStep?: AddStep
  manifest: DownloadsManifest
  nessieAddress: string
  onClose: () => void
  /** Claim the found computer for this team. */
  onConnect: () => Promise<CodeOutcome>
  /** Inside Nessie Desktop: connect the computer it runs on, which then reports its own code. */
  onConnectThisComputer?: () => Promise<CodeOutcome>
  /** Done: open the new computer, on its Agents tab when the person asked to choose agents. */
  onFinished: (destination: 'agents' | 'computer') => void
  onKeepWaiting: () => void
  /** Look a code up: the dialog then shows the computer it names. Nothing is claimed yet. */
  onLookUpCode: (code: string) => Promise<CodeOutcome>
  /** Forget the found computer, to type another code. */
  onOtherCode: () => void
  onShare: (choice: ShareChoice) => Promise<boolean>
  open: boolean
  shell: ComputersShell
  teamName: string
  /** The people it could be shared with, drawn by the same control that addresses a message. */
  users: UserRecord[]
}

/**
 * What the strip shows for each step. Waiting for the computer and seeing it
 * connected are one moment to a person, so they share a mark.
 */
const STRIP = ['install', 'code', 'enter', 'connect', 'share'] as const
const STRIP_STEP: Record<AddStep, (typeof STRIP)[number]> = {
  code: 'code', connected: 'connect', enter: 'enter', installed: 'install', share: 'share', testing: 'connect',
}

const AddSteps = ({ current }: { current: AddStep }) => {
  const { t } = useTranslation('computersHome')
  return (
    <StepStrip current={STRIP_STEP[current]} label={t('add.steps.label')}
      steps={STRIP.map((id) => ({ id, label: t(`add.steps.${id}`) }))} />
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
 * installed, get a code from it, type it in, see which computer it names and
 * press Connect, wait while Nessie hears from the computer, see it
 * connected, and share it if they want to. Nothing here asks the person to
 * compare a fingerprint: the code and the computer's name are what they check.
 * A link from the computer itself brings its code and opens on "Enter it".
 */
export const useComputerPairing = ({
  connection, initialCode, initialCodeRefusal, initialShowInstall = false, initialStep = 'installed', onLookUpCode,
}: Pick<AddComputerDialogProps, 'connection' | 'initialCode' | 'initialCodeRefusal' | 'initialShowInstall'
  | 'initialStep' | 'onLookUpCode'>) => {
  const [step, setStep] = useState<AddStep>(initialCode ? 'enter' : initialStep)
  const [showInstall, setShowInstall] = useState(initialShowInstall)
  const [code, setCode] = useState(initialCode ?? (initialCodeRefusal ? '01234567' : ''))
  const [refusal, setRefusal] = useState<CodeRefusal | null>(initialCodeRefusal ?? null)
  const [busy, setBusy] = useState(false)
  // The computer answering is what moves the flow on; nobody presses anything for it.
  const online = connection?.state === 'online'
  useEffect(() => {
    if (online && step === 'testing') setStep('connected')
  }, [online, step])

  // `then` runs after an accepted outcome: a look-up stays on "Enter it" to show the computer.
  const accept = async (attempt: () => Promise<CodeOutcome>, then: AddStep = 'testing') => {
    setBusy(true)
    setRefusal(null)
    try {
      const outcome = await attempt()
      if (outcome.ok) setStep(then)
      else setRefusal(outcome.refusal)
    } finally { setBusy(false) }
  }

  // A code the computer's own link brought is looked up at once; the person still presses Connect.
  const linkedCode = useRef(initialCode)
  useEffect(() => {
    const linked = linkedCode.current
    linkedCode.current = undefined
    if (linked && /^\d{8}$/.test(linked)) void accept(() => onLookUpCode(linked), 'enter')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the code the dialog opened with
  }, [])

  return { step, setStep, code, setCode, busy, setBusy, refusal, setRefusal, showInstall, setShowInstall, accept }
}

const AddComputerFlow = ({
  connection, found, initialCode, initialCodeRefusal, initialShowInstall = false, initialStep = 'installed', manifest,
  nessieAddress, onClose, onConnect, onConnectThisComputer, onFinished, onKeepWaiting, onLookUpCode, onOtherCode,
  onShare, shell, teamName, users,
}: AddComputerDialogProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const { step, setStep, code, setCode, busy, setBusy, refusal, setRefusal, showInstall, setShowInstall, accept } =
    useComputerPairing({ connection, initialCode, initialCodeRefusal, initialShowInstall, initialStep, onLookUpCode })
  const secondary = 'admin-button admin-button-secondary'
  const primary = 'admin-button admin-button-primary'
  const hasTerminal = publishedTerminalChannels(manifest).length > 0

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open size="lg" title={t('add.title')}>
      <div className="grid gap-6">
        <AddSteps current={step} />

        {step === 'installed' ? (
          <div className="grid gap-4">
            <div className="flex items-start gap-4">
              <span className="shrink-0"><NessieComputerIcon size={48} /></span>
              <div className="grid gap-2">
                <Heading text={t('add.installed.text')} title={t('add.installed.title')} />
                <GuideLink href={COMPUTER_SETUP_GUIDE_URL} testId="add-computer-guide">{t('add.installed.guide')}</GuideLink>
              </div>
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
                <div className="grid gap-3 sm:grid-cols-2">
                  <MacDownloadTile compact target={manifest.macos} />
                  <WindowsDownloadTile compact target={manifest.windows} />
                </div>
                <AllDownloadsLink />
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
            <FormActions wrap>
              <button className={secondary} disabled={busy} onClick={onClose} type="button">{t('cancel')}</button>
              {showInstall ? null : (
                <button className={secondary} disabled={busy} onClick={() => setShowInstall(true)} type="button">
                  {t('add.installed.notYet')}
                </button>
              )}
              <button className={primary} disabled={busy} onClick={() => { setRefusal(null); setStep('code') }} type="button">
                {t('add.installed.yes')}
              </button>
            </FormActions>
          </div>
        ) : null}

        {step === 'code' ? (
          <div className="grid gap-4">
            <Heading text={t('add.code.text')} title={t('add.code.title')} />
            <ol className="grid gap-2 text-sm text-[color:var(--tx2)]">
              {/* Nessie Computer asks for Nessie's own server unless told otherwise; another is one step more. */}
              {(!usesCustomNessieServer(nessieAddress)
                ? ['open', 'addTeam', 'copy'] as const : ['open', 'addTeam', 'address', 'copy'] as const).map((key, index) => (
                <li className="flex gap-2" key={key}>
                  <span className="font-semibold text-[color:var(--tx)]">{index + 1}.</span>
                  <span className="min-w-0 flex-1">
                    <Trans components={{ addr: <CopyAddress address={nessieAddress} />, strong }}
                      i18nKey={`add.code.steps.${key}`} ns="computersHome" />
                  </span>
                </li>
              ))}
            </ol>
            {/* For somebody adding the machine this browser is on: the app is one press away. */}
            <OpenNessieComputer connect label={t('add.code.openHere')} />
            <CodeExample />
            {/* Every install carries the command, whichever way it arrived. */}
            <p className="text-xs text-[color:var(--tx3)]">
              <Trans components={{ code: <code className="font-mono" /> }} i18nKey="add.code.cli" ns="computersHome" />
            </p>
            <FormActions wrap>
              <button className={secondary} onClick={() => setStep('installed')} type="button">{t('back')}</button>
              <button className={primary} onClick={() => setStep('enter')} type="button">{t('add.code.next')}</button>
            </FormActions>
          </div>
        ) : null}

        {step === 'enter' && found ? (
          <ConfirmStep busy={busy} machine={found.machineName} onConnect={() => void accept(onConnect)}
            onOtherCode={() => { onOtherCode(); setCode(''); setRefusal(null) }} os={found.os} teamName={teamName} />
        ) : null}
        {step === 'enter' && found && refusal ? <FormError>{t(`add.refusal.${refusal}`)}</FormError> : null}

        {step === 'enter' && !found ? (
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (/^\d{8}$/.test(code) && !busy) void accept(() => onLookUpCode(code), 'enter')
          }}>
            <Heading text={t('add.enter.text')} title={t('add.enter.title')} />
            <CodeInput disabled={busy} groupSize={4} label={t('add.enter.label')} length={8} numeric
              onChange={(value) => { setCode(value); setRefusal(null) }} value={code} />
            <FormError>{refusal ? t(`add.refusal.${refusal}`) : null}</FormError>
            <FormActions wrap>
              <button className={secondary} disabled={busy} onClick={() => setStep('code')} type="button">{t('back')}</button>
              <button className={primary} disabled={busy || !/^\d{8}$/.test(code)} type="submit">
                {busy ? t('add.enter.checking') : t('add.enter.next')}
              </button>
            </FormActions>
          </form>
        ) : null}

        {step === 'testing' && connection ? (
          <TestingStep connection={connection} onClose={onClose} onKeepWaiting={onKeepWaiting}
            onOpenComputer={() => onFinished('computer')}
            onStartAgain={() => { onOtherCode(); setCode(''); setStep('code') }} />
        ) : null}

        {step === 'connected' && connection ? (
          <ConnectedStep connection={connection} onClose={onClose} onContinue={() => setStep('share')} />
        ) : null}

        {step === 'share' && connection ? (
          <ShareStep busy={busy} machineName={connection.machineName} onBusyChange={setBusy}
            onFinished={onFinished} onShare={onShare} teamName={teamName} users={users} />
        ) : null}
      </div>
    </Dialog>
  )
}
