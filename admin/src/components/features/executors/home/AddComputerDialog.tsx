import { useState, type ReactNode } from 'react'
import type { Recipient } from '../../../../lib/channel-compose-recipients'
import type { UserRecord } from '../../../../lib/api-client'
import { CodeInput } from '../../../primitives/CodeInput'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { RecipientBar } from '../../../shared/RecipientBar'
import { NessieComputerIcon } from './computer-glyphs'
import type { ComputerDetail } from './computer-page-model'
import { OS_LABELS, type ComputerOs, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { CopyAddress } from './CopyAddress'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { ExampleScreen } from './ExampleScreen'
import { InstallTerminal } from './InstallTerminal'

export type AddStep = 1 | 2 | 3 | 4 | 5
/** Step 4: the code is being checked, or the computer answered and is verified. */
export type ConnectState = 'checking' | 'connected'

const STEPS: ReadonlyArray<{ label: string; step: AddStep }> = [
  { label: 'Installed?', step: 1 },
  { label: 'Get a code', step: 2 },
  { label: 'Paste it', step: 3 },
  { label: 'Connected', step: 4 },
  { label: 'Share', step: 5 },
]

export type AddComputerDialogProps = {
  /** Step 3 opened with a refused code, for the picture of that state. */
  initialCodeFailed?: boolean
  initialConnect?: ConnectState
  /** Step 1 opened with the downloads already shown. */
  initialShowInstall?: boolean
  initialStep?: AddStep
  manifest: DownloadsManifest
  nessieAddress: string
  onClose: () => void
  onFinished: (destination: 'agents' | 'computer') => void
  open: boolean
  shell: ComputersShell
  teamName: string
  /** The people who could be given access, drawn by the same control that addresses a message. */
  users: UserRecord[]
  /** What the computer reported once the code was accepted: its name and what it shares. */
  verified: { allowed: ComputerDetail['allowed']; machineName: string; os: ComputerOs }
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

/** The app's code screen, as an unmistakable example: the code is dots, the Copy button is the point. */
const CodeExample = () => (
  <ExampleScreen caption="Example of what Nessie Computer shows. Your code will be different.">
    <div className="overflow-hidden rounded-lg border border-[color:var(--info-text)] bg-[color:var(--panel)] shadow-md">
      <div className="flex items-center gap-2 bg-[color:var(--info)] px-3 py-1.5 text-xs font-semibold text-[color:var(--on-accent)]">
        <img alt="" className="h-4 w-4 rounded" src="/nessie-computer-icon.png" />
        Nessie Computer
      </div>
      <div className="grid gap-2 px-4 py-3 text-center">
        <span className="text-xs uppercase tracking-[0.16em] text-[color:var(--tx3)]">Your code</span>
        <span className="font-mono text-2xl tracking-[0.25em] text-[color:var(--tx)]">•••• ••••</span>
        <span className="admin-button admin-button-primary pointer-events-none mx-auto inline-flex items-center gap-1.5">
          <Icon name="copy" size="sm" />
          Copy code
        </span>
      </div>
    </div>
  </ExampleScreen>
)

const Heading = ({ text, title }: { text: ReactNode; title: string }) => (
  <div className="grid gap-1">
    <h3 className="text-base font-semibold text-[color:var(--tx)]">{title}</h3>
    <p className="text-sm text-[color:var(--tx2)]">{text}</p>
  </div>
)

const AllowedLine = ({ items, label }: { items: string[]; label: string }) => (
  <li className="grid gap-0.5">
    <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
    <span className="font-mono text-xs text-[color:var(--tx2)]">{items.length ? items.join('  ·  ') : 'none yet'}</span>
  </li>
)

export const AddComputerDialog = (props: AddComputerDialogProps) => (props.open ? <AddComputerFlow {...props} /> : null)

const AddComputerFlow = ({
  initialCodeFailed = false, initialConnect = 'checking', initialShowInstall = false, initialStep = 1, manifest,
  nessieAddress, onClose, onFinished, shell, teamName, users, verified,
}: AddComputerDialogProps) => {
  const [step, setStep] = useState<AddStep>(initialStep)
  const [showInstall, setShowInstall] = useState(initialShowInstall)
  const [code, setCode] = useState(initialStep > 3 || initialCodeFailed ? '01234567' : '')
  const [codeFailed, setCodeFailed] = useState(initialCodeFailed)
  const [connect, setConnect] = useState<ConnectState>(initialConnect)
  const [everyone, setEveryone] = useState(false)
  const [people, setPeople] = useState<Recipient[]>([])
  const next = () => setStep((current) => (current < 5 ? (current + 1) as AddStep : current))
  const back = () => setStep((current) => (current > 1 ? (current - 1) as AddStep : current))
  const secondary = 'admin-button admin-button-secondary'
  const primary = 'admin-button admin-button-primary'
  const machine = verified.machineName

  return (
    <Dialog onClose={onClose} open size="lg" title="Add a computer">
      <div className="grid gap-6">
        <StepStrip current={step} />

        {step === 1 ? (
          <div className="grid gap-4">
            <div className="flex items-start gap-4">
              <span className="shrink-0"><NessieComputerIcon size={48} /></span>
              <Heading
                text="Nessie Computer is a separate app from Nessie itself — the one with the plus. It has to be on the Mac, PC or Linux machine the agent should use, not in this browser."
                title="Have you installed Nessie Computer on the computer you want to add?"
              />
            </div>
            {shell.kind === 'desktop' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
                bg-[color:var(--accent-soft)] px-4 py-3 text-sm">
                <span className="text-[color:var(--tx)]">
                  You are in Nessie Desktop on this {OS_LABELS[shell.os]} ({shell.machineName}).
                  It already includes Nessie Computer.
                </span>
                <button className={primary} onClick={() => { setStep(4); setConnect('checking') }} type="button">
                  Connect this computer
                </button>
              </div>
            ) : null}
            {showInstall ? (
              <div className="grid gap-4">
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
              </div>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Cancel</button>
              {showInstall ? null : (
                <button className={secondary} onClick={() => setShowInstall(true)} type="button">Not yet — show me how</button>
              )}
              <button className={primary} onClick={next} type="button">Yes, it is installed</button>
            </FormActions>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="grid gap-4">
            <Heading text="On that computer, not here:" title="Get a code from Nessie Computer" />
            <ol className="grid gap-2 text-sm text-[color:var(--tx2)]">
              <li className="flex gap-2"><span className="font-semibold text-[color:var(--tx)]">1.</span>
                <span>Open <strong className="text-[color:var(--tx)]">Nessie Computer</strong> — the icon with the plus.</span></li>
              <li className="flex gap-2"><span className="font-semibold text-[color:var(--tx)]">2.</span>
                <span>Choose <strong className="text-[color:var(--tx)]">Add team</strong> — that is how the app joins your Nessie team.</span></li>
              <li className="flex gap-2"><span className="font-semibold text-[color:var(--tx)]">3.</span>
                <span>
                  When it asks for Nessie’s web address, enter <CopyAddress address={nessieAddress} />.
                </span></li>
              <li className="flex gap-2"><span className="font-semibold text-[color:var(--tx)]">4.</span>
                <span>It shows an eight-digit code with a <strong className="text-[color:var(--tx)]">Copy</strong> button. Press it.</span></li>
            </ol>
            <CodeExample />
            <p className="text-xs text-[color:var(--tx3)]">
              On the command line, <code className="font-mono">nessie-computer login</code> prints the same code.
            </p>
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} onClick={next} type="button">I have the code</button>
            </FormActions>
          </div>
        ) : null}

        {step === 3 ? (
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (code.length === 8) { setConnect('checking'); next() } }}>
            <Heading text="Paste the code you copied, or type its eight digits." title="Paste the code here" />
            <CodeInput groupSize={4} label="Eight-digit code from Nessie Computer" length={8}
              onChange={(value) => { setCode(value); setCodeFailed(false) }} value={code} />
            <FormError>
              {codeFailed ? 'That code did not work. Codes last ten minutes: choose Add team again on the computer for a new one.' : null}
            </FormError>
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} disabled={code.length !== 8} type="submit">Connect</button>
            </FormActions>
          </form>
        ) : null}

        {step === 4 ? (
          <div className="grid gap-4">
            {connect === 'checking' ? (
              <>
                <Heading text="Nothing to do on the computer. This takes a few seconds." title={`Connecting to ${machine}…`} />
                <div className="flex items-center gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3 text-sm text-[color:var(--tx2)]">
                  <Icon className="animate-spin text-[color:var(--tx3)]" name="loader" size="md" />
                  Waiting for {machine} to answer…
                </div>
              </>
            ) : (
              <>
                <Heading
                  text={`${OS_LABELS[verified.os]} · online now. Here is what it shares with agents, as set in Nessie Computer on it.`}
                  title={`${machine} is connected`}
                />
                <div className="flex items-center gap-2 rounded-lg border border-[color:var(--success-text)] bg-[color:var(--success-soft)]
                  px-4 py-2.5 text-sm font-medium text-[color:var(--success-text)]">
                  <Icon name="shieldCheck" size="md" />
                  Verified: it is the computer the code came from.
                </div>
                <ul className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-4">
                  <AllowedLine items={verified.allowed.folders} label="Folders agents may read" />
                  <AllowedLine items={verified.allowed.programs} label="Programs agents may run" />
                  <AllowedLine items={verified.allowed.websites} label="Websites agents may use" />
                </ul>
                <p className="text-xs text-[color:var(--tx3)]">Change these any time in Nessie Computer on {machine}; this page follows.</p>
              </>
            )}
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Close</button>
              {connect === 'connected' ? <button className={primary} onClick={next} type="button">Continue</button> : null}
            </FormActions>
          </div>
        ) : null}

        {step === 5 ? (
          <div className="grid gap-4">
            <Heading
              text="Only you can use it so far. Let the whole team use it, or name people. You can change this later on its page."
              title={`Share ${machine} with your team?`}
            />
            <div className="grid gap-4 rounded-lg border border-[color:var(--sep)] p-4">
              <label className="flex items-center justify-between gap-3 text-sm text-[color:var(--tx)]">
                <span>Everyone in {teamName} can use it</span>
                <Switch checked={everyone} label={`Everyone in ${teamName} can use it`} onChange={setEveryone} />
              </label>
              <div className="border-t border-[color:var(--sep)] pt-4">
                <RecipientBar agents={[]} label="Or name people" onChange={setPeople} placeholder="Search people"
                  recipients={people} token={null} users={users} />
              </div>
            </div>
            <p className="text-sm text-[color:var(--tx2)]">
              Next: on its page, choose which agents may use it.
            </p>
            <FormActions>
              {everyone || people.length ? null : (
                <button className={secondary} onClick={() => onFinished('computer')} type="button">Only me for now</button>
              )}
              <button className={primary} onClick={() => onFinished('agents')} type="button">Save and choose agents</button>
            </FormActions>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
