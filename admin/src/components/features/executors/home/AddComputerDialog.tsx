import { useState } from 'react'
import { CodeInput } from '../../../primitives/CodeInput'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { NessieComputerIcon } from './computer-glyphs'
import { OS_LABELS, type ComputerOs, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { CopyAddress } from './CopyAddress'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { InstallTerminal } from './InstallTerminal'

export type AddStep = 1 | 2 | 3 | 4 | 5
/** Step 4's states: the code is being checked, the computer has to confirm, and the three ways that ends. */
export type ConnectState = 'checking' | 'connected' | 'declined' | 'expired' | 'waiting'

const STEPS: ReadonlyArray<{ label: string; step: AddStep }> = [
  { label: 'Installed?', step: 1 },
  { label: 'Get a code', step: 2 },
  { label: 'Enter code', step: 3 },
  { label: 'Connect', step: 4 },
  { label: 'Share', step: 5 },
]

export type AddComputerDialogProps = {
  initialConnect?: ConnectState
  /** Step 1 opened with the downloads already shown. */
  initialShowInstall?: boolean
  initialStep?: AddStep
  manifest: DownloadsManifest
  nessieAddress: string
  onClose: () => void
  onFinished: (destination: 'agents' | 'computer') => void
  open: boolean
  /** The people who could be given access, for step 5. */
  people: string[]
  /** What the code lookup answers — the machine asking to join. */
  preview: { machineName: string; os: ComputerOs }
  shell: ComputersShell
  teamName: string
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
const CodeScreenPicture = () => (
  <figure className="mx-auto grid w-full max-w-sm gap-1.5">
    <div aria-hidden className="overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-sm">
      <div className="flex items-center gap-2 border-b border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-3 py-2">
        <img alt="" className="h-4 w-4 rounded" src="/nessie-computer-icon.png" />
        <span className="text-xs font-medium text-[color:var(--tx2)]">Nessie Computer</span>
      </div>
      <div className="grid gap-3 px-5 py-4 text-center">
        <span className="text-xs uppercase tracking-[0.16em] text-[color:var(--tx3)]">Add team · your code</span>
        <span className="font-mono text-3xl tracking-[0.25em] text-[color:var(--tx)]">•••• ••••</span>
        <span className="text-xs text-[color:var(--tx3)]">Enter it in Nessie › Computers</span>
      </div>
    </div>
    <figcaption className="text-center text-xs text-[color:var(--tx3)]">What the app shows. Your code will be different.</figcaption>
  </figure>
)

/** The app's Confirm prompt, so the person recognises it when it appears. */
const ConfirmScreenPicture = ({ machineName, teamName }: { machineName: string; teamName: string }) => (
  <figure className="mx-auto grid w-full max-w-sm gap-1.5">
    <div aria-hidden className="overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-sm">
      <div className="flex items-center gap-2 border-b border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-3 py-2">
        <img alt="" className="h-4 w-4 rounded" src="/nessie-computer-icon.png" />
        <span className="text-xs font-medium text-[color:var(--tx2)]">Nessie Computer · {machineName}</span>
      </div>
      <div className="grid gap-3 px-5 py-4 text-center">
        <span className="text-sm text-[color:var(--tx)]">Join the {teamName} team on Nessie?</span>
        <span className="flex justify-center gap-2">
          <span className="admin-button admin-button-secondary pointer-events-none">Decline</span>
          <span className="admin-button admin-button-primary pointer-events-none">Confirm</span>
        </span>
      </div>
    </div>
    <figcaption className="text-center text-xs text-[color:var(--tx3)]">What Nessie Computer shows on {machineName} now.</figcaption>
  </figure>
)

const Heading = ({ text, title }: { text: string; title: string }) => (
  <div className="grid gap-1">
    <h3 className="text-base font-semibold text-[color:var(--tx)]">{title}</h3>
    <p className="text-sm text-[color:var(--tx2)]">{text}</p>
  </div>
)

export const AddComputerDialog = (props: AddComputerDialogProps) => (props.open ? <AddComputerFlow {...props} /> : null)

const AddComputerFlow = ({
  initialConnect = 'checking', initialShowInstall = false, initialStep = 1, manifest, nessieAddress, onClose, onFinished, people, preview, shell,
  teamName,
}: AddComputerDialogProps) => {
  const [step, setStep] = useState<AddStep>(initialStep)
  const [showInstall, setShowInstall] = useState(initialShowInstall)
  const [code, setCode] = useState(initialStep > 3 ? '01234567' : '')
  const [connect, setConnect] = useState<ConnectState>(initialConnect)
  const [everyone, setEveryone] = useState(false)
  const [shared, setShared] = useState<string[]>([])
  const [person, setPerson] = useState('')
  const next = () => setStep((current) => (current < 5 ? (current + 1) as AddStep : current))
  const back = () => setStep((current) => (current > 1 ? (current - 1) as AddStep : current))
  const restart = () => { setStep(2); setCode(''); setConnect('checking') }
  const secondary = 'admin-button admin-button-secondary'
  const primary = 'admin-button admin-button-primary'
  const machine = preview.machineName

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
                <button className={primary} onClick={() => { setStep(4); setConnect('waiting') }} type="button">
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
                <span>It shows an eight-digit code. Keep that window open and come back here.</span></li>
            </ol>
            <CodeScreenPicture />
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} onClick={next} type="button">I can see the code</button>
            </FormActions>
          </div>
        ) : null}

        {step === 3 ? (
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (code.length === 8) { setConnect('checking'); next() } }}>
            <Heading text="Type all eight digits, even zeros at the start." title="Type the code shown on the computer" />
            <CodeInput groupSize={4} label="Eight-digit code from Nessie Computer" length={8} onChange={setCode} value={code} />
            <p className="text-xs text-[color:var(--tx3)]">
              Code gone or expired? Codes last ten minutes. Choose Add team again on the computer for a new one.
            </p>
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} disabled={code.length !== 8} type="submit">Connect</button>
            </FormActions>
          </form>
        ) : null}

        {step === 4 ? (
          <div className="grid gap-4">
            <Heading
              text={connect === 'checking' ? 'Looking for the computer…'
                : connect === 'waiting'
                  ? `${machine} is asking to join the ${teamName} team. Press Confirm in Nessie Computer there; this page updates by itself.`
                  : connect === 'connected' ? 'Next: choose who and which agents may use it.'
                    : connect === 'declined' ? `Someone pressed Decline in Nessie Computer on ${machine}. Nothing was connected.`
                      : `Codes last ten minutes. Choose Add team again on ${machine} for a new one, then start again here.`}
              title={connect === 'checking' ? 'Connecting…'
                : connect === 'waiting' ? `Now confirm on ${machine}`
                  : connect === 'connected' ? `${machine} is connected`
                    : connect === 'declined' ? `${machine} declined` : 'The code ran out'}
            />
            {connect === 'waiting' ? <ConfirmScreenPicture machineName={machine} teamName={teamName} /> : null}
            {connect === 'checking' || connect === 'waiting' ? (
              <div className="grid gap-2 rounded-lg border border-[color:var(--sep)] px-4 py-3 text-sm text-[color:var(--tx2)]">
                <span className="flex items-center gap-3">
                  <Icon className="animate-spin text-[color:var(--tx3)]" name="loader" size="md" />
                  {connect === 'checking' ? 'Connecting…' : `Waiting for ${machine}…`}
                </span>
                {connect === 'waiting' ? (
                  <span className="text-xs text-[color:var(--tx3)]">
                    You can close this. {machine} can still confirm within ten minutes, and it will appear in Computers.
                  </span>
                ) : null}
              </div>
            ) : null}
            {connect === 'connected' ? (
              <div className="flex items-center gap-3 rounded-lg border border-[color:var(--success-text)] bg-[color:var(--success-soft)]
                px-4 py-3 text-sm text-[color:var(--success-text)]">
                <Icon name="check" size="md" />
                {OS_LABELS[preview.os]} · online now
              </div>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Close</button>
              {connect === 'connected' ? <button className={primary} onClick={next} type="button">Continue</button> : null}
              {connect === 'declined' || connect === 'expired'
                ? <button className={primary} onClick={restart} type="button">Start again</button> : null}
            </FormActions>
          </div>
        ) : null}

        {step === 5 ? (
          <div className="grid gap-4">
            <Heading
              text="Only you can use it so far. Let the whole team use it, or name people. You can change this later on its page."
              title={`Share ${machine} with your team?`}
            />
            <div className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-4">
              <label className="flex items-center justify-between gap-3 text-sm text-[color:var(--tx)]">
                <span>Everyone in {teamName} can use it</span>
                <Switch checked={everyone} label={`Everyone in ${teamName} can use it`} onChange={setEveryone} />
              </label>
              <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3">
                <span className="text-sm font-medium text-[color:var(--tx)]">Or name people</span>
                {shared.length ? (
                  <ul className="flex flex-wrap gap-2">
                    {shared.map((name) => (
                      <li className="inline-flex items-center gap-1 rounded-full bg-[color:var(--overlay-weak)] py-1 pl-3 pr-1 text-sm" key={name}>
                        {name}
                        <button aria-label={`Remove ${name}`} className="rounded-full p-1 hover:bg-[color:var(--overlay)]"
                          onClick={() => setShared(shared.filter((entry) => entry !== name))} type="button">
                          <Icon name="x" size="xs" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
                  event.preventDefault()
                  if (person && !shared.includes(person)) setShared([...shared, person])
                  setPerson('')
                }}>
                  <select aria-label="Person" className="admin-input min-w-0 flex-1" onChange={(event) => setPerson(event.target.value)}
                    value={person}>
                    <option value="">Choose a person</option>
                    {people.filter((name) => !shared.includes(name)).map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                  <button className={secondary} disabled={!person} type="submit">Add</button>
                </form>
              </div>
            </div>
            <p className="text-sm text-[color:var(--tx2)]">
              Next: on its page, choose which agents may use it. The folders, programs and websites they may touch
              are set on {machine} itself, in Nessie Computer.
            </p>
            <FormActions>
              {everyone || shared.length ? null : (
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
