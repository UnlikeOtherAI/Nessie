import { useState } from 'react'
import { CodeInput } from '../../../primitives/CodeInput'
import { Icon } from '../../../primitives/icons'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { OS_LABELS, type ComputerOs, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { CopyAddress } from './GetTheApp'
import { InstallTerminal } from './InstallTerminal'

export type AddStep = 1 | 2 | 3 | 4 | 5
export type ConfirmState = 'confirmed' | 'declined' | 'expired' | 'form' | 'waiting'

const STEPS: ReadonlyArray<{ label: string; step: AddStep }> = [
  { label: 'Install', step: 1 },
  { label: 'Get a code', step: 2 },
  { label: 'Enter code', step: 3 },
  { label: 'Confirm', step: 4 },
  { label: 'Done', step: 5 },
]

export type AddComputerDialogProps = {
  initialConfirm?: ConfirmState
  initialStep?: AddStep
  manifest: DownloadsManifest
  nessieAddress: string
  onClose: () => void
  onFinished: (destination: 'agents' | 'computer' | 'sharing') => void
  open: boolean
  /** What the code lookup answers — the machine asking to join. */
  preview: { fingerprint: string; machineName: string; os: ComputerOs }
  shell: ComputersShell
  teamName: string
}

/** The first sixteen hex digits of the fingerprint, grouped the way a person compares them. */
const checkCode = (fingerprint: string): string => {
  const hex = fingerprint.replace(/^[a-z0-9]+:/i, '').toUpperCase().slice(0, 16)
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex
}

const StepStrip = ({ current }: { current: AddStep }) => (
  <ol aria-label="Steps" className="grid grid-cols-5 gap-1 text-xs">
    {STEPS.map(({ label, step }) => {
      const state = step < current ? 'done' : step === current ? 'current' : 'later'
      const ring = state === 'current' ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
        : state === 'done' ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
          : 'bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]'
      return (
        <li aria-current={state === 'current' ? 'step' : undefined} className="grid justify-items-center gap-1.5 text-center"
          key={step}>
          <span className={`flex h-7 w-7 items-center justify-center rounded-full font-semibold ${ring}`}>
            {state === 'done' ? <Icon name="check" size="sm" /> : step}
          </span>
          <span className={state === 'current' ? 'font-medium text-[color:var(--tx)]' : 'text-[color:var(--tx3)]'}>{label}</span>
        </li>
      )
    })}
  </ol>
)

/** The app's own Add team screen, so the person knows what they are looking for. */
const CodeScreenPicture = ({ machineName }: { machineName: string }) => (
  <figure className="mx-auto grid w-full max-w-sm gap-1.5">
    <div aria-hidden className="overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-sm">
      <div className="flex items-center gap-2 border-b border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-3 py-2">
        <img alt="" className="h-4 w-4 rounded" src="/icon-512.png" />
        <span className="text-xs font-medium text-[color:var(--tx2)]">Nessie Computer · {machineName}</span>
      </div>
      <div className="grid gap-3 px-5 py-4 text-center">
        <span className="text-xs uppercase tracking-[0.16em] text-[color:var(--tx3)]">Add team · your code</span>
        <span className="font-mono text-3xl tracking-[0.25em] text-[color:var(--tx)]">•••• ••••</span>
        <span className="text-xs text-[color:var(--tx3)]">Enter it in Nessie › Computers</span>
      </div>
    </div>
    <figcaption className="text-center text-xs text-[color:var(--tx3)]">Example of what the app shows. Your code is different.</figcaption>
  </figure>
)

export const AddComputerDialog = (props: AddComputerDialogProps) => (props.open ? <AddComputerFlow {...props} /> : null)

const AddComputerFlow = ({
  initialConfirm = 'form', initialStep = 1, manifest, nessieAddress, onClose, onFinished, preview, shell, teamName,
}: AddComputerDialogProps) => {
  const [step, setStep] = useState<AddStep>(initialStep)
  const [code, setCode] = useState(initialStep > 3 ? '01234567' : '')
  const [name, setName] = useState(preview.machineName)
  const [matches, setMatches] = useState(initialStep > 4)
  const [confirm, setConfirm] = useState<ConfirmState>(initialStep === 4 ? initialConfirm : 'form')
  const back = () => setStep((current) => (current > 1 ? (current - 1) as AddStep : current))
  const next = () => setStep((current) => (current < 5 ? (current + 1) as AddStep : current))
  const restart = () => { setStep(2); setCode(''); setConfirm('form') }
  const secondary = 'admin-button admin-button-secondary'
  const primary = 'admin-button admin-button-primary'
  const os = OS_LABELS[preview.os]
  const machine = preview.machineName

  return (
    <Dialog onClose={onClose} open size="lg" title="Add a computer">
      <div className="grid gap-6">
        <StepStrip current={step} />

        {step === 1 ? (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <h3 className="text-base font-semibold text-[color:var(--tx)]">Install Nessie Computer on the computer</h3>
              <p className="text-sm text-[color:var(--tx2)]">
                On the Mac, PC or Linux machine the agent should use — not this browser. Skip this if it is already
                installed there.
              </p>
            </div>
            {shell.kind === 'desktop' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
                bg-[color:var(--accent-soft)] px-4 py-3 text-sm">
                <span className="text-[color:var(--tx)]">
                  You are in Nessie Desktop on this {OS_LABELS[shell.os]} ({shell.machineName}).
                  It already includes Nessie Computer.
                </span>
                <button className={primary} onClick={() => { setStep(4); setConfirm('waiting') }} type="button">
                  Connect this computer
                </button>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3 sm:gap-5">
              <MacDownloadTile compact target={manifest.macos} />
              <WindowsDownloadTile compact target={manifest.windows} />
            </div>
            <details className="group grid gap-3">
              <summary className="cursor-pointer list-none text-sm text-[color:var(--lnk)] hover:underline">
                Linux, or prefer the command line?
              </summary>
              <InstallTerminal manifest={manifest} />
            </details>
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Cancel</button>
              <button className={primary} onClick={next} type="button">It is installed</button>
            </FormActions>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <h3 className="text-base font-semibold text-[color:var(--tx)]">Open Nessie Computer there and choose Add team</h3>
              <p className="text-sm text-[color:var(--tx2)]">
                When it asks for your Nessie address, enter <CopyAddress address={nessieAddress} />. It then shows an
                eight-digit code. Keep that window open.
              </p>
            </div>
            <CodeScreenPicture machineName={machine} />
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} onClick={next} type="button">I can see the code</button>
            </FormActions>
          </div>
        ) : null}

        {step === 3 ? (
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (code.length === 8) next() }}>
            <div className="grid gap-1">
              <h3 className="text-base font-semibold text-[color:var(--tx)]">Type the code shown on the computer</h3>
              <p className="text-sm text-[color:var(--tx2)]">Type all eight digits, even zeros at the start.</p>
            </div>
            <CodeInput groupSize={4} label="Eight-digit code from Nessie Computer" length={8} onChange={setCode} value={code} />
            <p className="text-xs text-[color:var(--tx3)]">
              Code gone or expired? Codes last ten minutes. Choose Add team again on the computer for a new one.
            </p>
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} disabled={code.length !== 8} type="submit">Continue</button>
            </FormActions>
          </form>
        ) : null}

        {step === 4 && confirm === 'form' ? (
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (matches) setConfirm('waiting') }}>
            <div className="grid gap-1">
              <h3 className="text-base font-semibold text-[color:var(--tx)]">{machine} wants to join your {teamName} team</h3>
              <p className="text-sm text-[color:var(--tx2)]">
                A {os}. You confirm once here, then once more on the computer itself.
              </p>
            </div>
            <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
              Name for this computer
              <input className="admin-input" maxLength={120} onChange={(event) => setName(event.target.value)} required
                value={name} />
            </label>
            <div className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-4">
              <p className="text-sm text-[color:var(--tx2)]">Does Nessie Computer on {machine} show this check code?</p>
              <p className="font-mono text-2xl tracking-[0.2em] text-[color:var(--tx)]">{checkCode(preview.fingerprint)}</p>
              <label className="flex items-start gap-2 text-sm text-[color:var(--tx2)]">
                <input checked={matches} className="mt-0.5" onChange={(event) => setMatches(event.target.checked)} type="checkbox" />
                <span>Yes, it matches</span>
              </label>
              <details className="text-xs text-[color:var(--tx3)]">
                <summary className="cursor-pointer list-none hover:underline">Full fingerprint</summary>
                <code className="mt-1 block break-all">{preview.fingerprint}</code>
              </details>
            </div>
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} disabled={!matches || !name.trim()} type="submit">Connect {name.trim() || os}</button>
            </FormActions>
          </form>
        ) : null}

        {step === 4 && confirm !== 'form' ? (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <h3 className="text-base font-semibold text-[color:var(--tx)]">
                {confirm === 'waiting' ? `Now confirm on ${machine}`
                  : confirm === 'confirmed' ? `${name} is connected`
                    : confirm === 'declined' ? `${machine} declined` : 'The code ran out'}
              </h3>
              <p className="text-sm text-[color:var(--tx2)]" role="status">
                {confirm === 'waiting'
                  ? `Nessie Computer on ${machine} now shows your ${teamName} team. Press Confirm there. This page updates by itself.`
                  : confirm === 'confirmed' ? 'Nessie Computer confirmed the team on the computer.'
                    : confirm === 'declined' ? `Someone pressed Decline in Nessie Computer on ${machine}. Nothing was connected.`
                      : `Codes last ten minutes. Choose Add team again on ${machine} for a new one, then start again here.`}
              </p>
            </div>
            {confirm === 'waiting' ? (
              <div className="grid gap-2 rounded-lg border border-[color:var(--sep)] px-4 py-3 text-sm text-[color:var(--tx2)]">
                <span className="flex items-center gap-3">
                  <Icon className="animate-spin text-[color:var(--tx3)]" name="loader" size="md" />
                  Waiting for {machine}…
                </span>
                <span className="text-xs text-[color:var(--tx3)]">
                  You can close this. {machine} can still confirm within ten minutes, and it will appear under
                  Your computers.
                </span>
              </div>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Close</button>
              {confirm === 'confirmed' ? <button className={primary} onClick={next} type="button">Continue</button> : null}
              {confirm === 'declined' || confirm === 'expired'
                ? <button className={primary} onClick={restart} type="button">Start again</button> : null}
            </FormActions>
          </div>
        ) : null}

        {step === 5 ? (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <h3 className="text-base font-semibold text-[color:var(--tx)]">{name} is connected</h3>
              <p className="text-sm text-[color:var(--tx2)]">
                Only you can see it, and no agent may use it yet. Two things remain:
              </p>
            </div>
            <ol className="grid gap-2 text-sm text-[color:var(--tx2)]">
              <li className="flex gap-2">
                <span className="font-semibold text-[color:var(--tx)]">1.</span>
                <span>
                  <strong className="text-[color:var(--tx)]">On {name} itself</strong>, in Nessie Computer: choose the folders, programs
                  and websites agents may use. Nessie never changes these for you.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="font-semibold text-[color:var(--tx)]">2.</span>
                <span><strong className="text-[color:var(--tx)]">Here</strong>: choose which agents may use it.</span>
              </li>
            </ol>
            <div className="grid gap-2">
              <button className="flex items-center justify-between gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3
                text-left hover:bg-[color:var(--overlay-weak)]" onClick={() => onFinished('sharing')} type="button">
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium text-[color:var(--tx)]">Share it with people or the team</span>
                  <span className="text-xs text-[color:var(--tx3)]">For a build machine everyone should reach. Optional.</span>
                </span>
                <Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />
              </button>
              <button className="flex items-center justify-between gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3
                text-left hover:bg-[color:var(--overlay-weak)]" onClick={() => onFinished('computer')} type="button">
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium text-[color:var(--tx)]">Go to {name}’s page</span>
                  <span className="text-xs text-[color:var(--tx3)]">What it offers and what it is doing.</span>
                </span>
                <Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />
              </button>
            </div>
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Done</button>
              <button className={primary} onClick={() => onFinished('agents')} type="button">Choose which agents may use it</button>
            </FormActions>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
