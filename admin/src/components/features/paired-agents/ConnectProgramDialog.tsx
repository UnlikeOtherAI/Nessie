import { ApiClientError } from '@nessie/client-core'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDecideAgentAuthorization,
  usePendingAgentAuthorization,
  type AgentAccessScope,
} from '../../../facades/agent-access/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { CodeInput } from '../../primitives/CodeInput'
import { Icon } from '../../primitives/icons'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { GuideLink } from '../../shared/GuideLink'
import { StepHeading } from '../../shared/StepHeading'
import { StepStrip } from '../../shared/StepStrip'
import { CONNECT_PROGRAM_GUIDE_URL } from './ConnectProgramGuide'
import { DecisionHeading, PairingDecision, useGrantedScopes, usePairingTenantReady } from './PairingDecision'
import { describeScopes } from './paired-agent-presentation'

type ConnectProgramDialogProps = {
  /** From `?code=`, the program's own `verification_uri_complete`. */
  initialCode?: string
  onClose: () => void
  open: boolean
}

const STEPS = ['code', 'decide', 'done'] as const
type Step = (typeof STEPS)[number]

const CODE_SHAPE = /^[A-Z0-9]{8}$/

/** The code Nessie is looking up, and whether the program's own link brought it. */
type Lookup = { code: string; linked: boolean }

/** How the decision ended, kept for the last step once the request itself is gone. */
type Decided = { granted: AgentAccessScope[]; name: string; outcome: 'allowed' | 'refused' }

const secondary = 'admin-button admin-button-secondary'
const primary = 'admin-button admin-button-primary'

/** A link's code as the input holds it; the server normalises either shape. */
const linkedLookup = (initialCode: string | undefined): Lookup | null => {
  const code = initialCode?.toUpperCase().replace(/[^A-Z0-9]/g, '') ?? ''
  return code ? { code, linked: true } : null
}

/**
 * Mounted only while open, so every opening starts from its own code: a
 * link's, or none.
 */
export const ConnectProgramDialog = (props: ConnectProgramDialogProps) =>
  (props.open ? <ConnectProgramFlow {...props} /> : null)

/**
 * Connect a program that shows a code, as the steps a person would say out
 * loud: type the code the program shows, choose what it may do, and see that
 * it is connected (docs/standards/setup-flows.md).
 *
 * The code is looked up only when it is whole and the person presses
 * Continue, so a mistyped one is corrected where it was typed. The program's
 * own link carries its code, so arriving from it opens on the decision with
 * the first step already behind: the code is taken when the flow mounts, never
 * in an effect, or the first step would be drawn and focused for a frame.
 */
const ConnectProgramFlow = ({ initialCode, onClose }: ConnectProgramDialogProps) => {
  const { t } = useTranslation('settings')
  const { t: common } = useTranslation('common')
  const formId = useId()
  // Held compact (no dash): the input renders the grouping, and the server
  // normalises either shape.
  const [code, setCode] = useState(() => linkedLookup(initialCode)?.code ?? '')
  // A link's code is looked up at once when it is whole; a broken one is left on the first step to correct.
  const [lookup, setLookup] = useState<Lookup | null>(() => {
    const linked = linkedLookup(initialCode)
    return linked && CODE_SHAPE.test(linked.code) ? linked : null
  })
  const [decided, setDecided] = useState<Decided | null>(null)
  // A failed decision has to be visible: silently leaving a program able to
  // work as somebody is the one outcome a person must never be left guessing at.
  const [actionError, setActionError] = useState<string | null>(null)
  const firstInput = useRef<HTMLInputElement | null>(null)
  const complete = CODE_SHAPE.test(code)

  const pending = usePendingAgentAuthorization(lookup && !decided ? lookup.code : '')
  const decide = useDecideAgentAuthorization()
  const found = lookup && !pending.isError ? pending.data : undefined
  const checking = Boolean(lookup) && pending.isFetching

  const requested = useMemo(() => found?.requestedScopes ?? [], [found?.requestedScopes])
  const [granted, setGranted] = useGrantedScopes(requested)

  const tenantReady = usePairingTenantReady()
  // A link's code is checked on the second step; a refused one comes back to
  // the first, where it can be replaced.
  const step: Step = decided ? 'done' : found || (lookup?.linked && checking) ? 'decide' : 'code'

  // A code that is unknown, used or expired is one answer; anything else is
  // Nessie failing to check, which a new code would not fix.
  const refusal = (error: unknown, fallback: string): string =>
    error instanceof ApiClientError && (error.status === 404 || error.status === 409)
      ? t('pairedAgents.invalidCode')
      : formErrorMessage(error, fallback)

  const lookUp = () => {
    if (!complete || checking) return
    // The same code again is a second try at a failed check.
    if (lookup?.code === code) void pending.refetch()
    else setLookup({ code, linked: false })
  }

  const submit = (approve: boolean) => {
    if (!found || !lookup || decide.isPending || (approve && (!tenantReady || granted.length === 0))) return
    setActionError(null)
    decide.mutate(
      { approve, scopes: approve ? granted : [], userCode: lookup.code },
      {
        onError: (error) => setActionError(refusal(error, t('pairedAgents.decisionFailed'))),
        onSuccess: () => setDecided({
          granted: approve ? granted : [], name: found.clientName, outcome: approve ? 'allowed' : 'refused',
        }),
      },
    )
  }

  return (
    <Dialog
      dismissDisabled={decide.isPending}
      initialFocusRef={firstInput}
      footer={(
        <FormActions>
          {step === 'done' ? (
            <button className={primary} onClick={onClose} type="button">{t('pairedAgents.done')}</button>
          ) : step === 'decide' && found ? (
            <>
              <button className={secondary} disabled={decide.isPending} onClick={() => submit(false)} type="button">
                {t('pairedAgents.dontAllow')}
              </button>
              <button className={primary} disabled={decide.isPending || granted.length === 0 || !tenantReady}
                onClick={() => submit(true)} type="button">
                {decide.isPending ? t('pairedAgents.connecting') : t('pairedAgents.allow')}
              </button>
            </>
          ) : (
            <>
              <button className={secondary} onClick={onClose} type="button">{common('cancel')}</button>
              {step === 'code' ? (
                <button className={primary} disabled={!complete || checking} form={formId} type="submit">
                  {checking ? t('pairedAgents.codeStep.checking') : t('pairedAgents.codeStep.continue')}
                </button>
              ) : null}
            </>
          )}
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('pairedAgents.connectTitle')}
    >
      <div className="grid gap-6">
        <StepStrip current={step} label={t('pairedAgents.steps.label')}
          steps={STEPS.map((id) => ({ id, label: t(`pairedAgents.steps.${id}`) }))} />

        {step === 'code' ? (
          <form className="grid gap-4" data-connect-program-step="code" id={formId} onSubmit={(event) => {
            event.preventDefault()
            lookUp()
          }}>
            <StepHeading text={t('pairedAgents.codeStep.text')} title={t('pairedAgents.codeStep.title')} />
            <CodeInput
              initialFocusRef={firstInput}
              label={t('pairedAgents.code')}
              onChange={(next) => {
                setLookup(null)
                setCode(next)
              }}
              size="large"
              value={code}
            />
            <FormError>
              {lookup && pending.isError && !checking ? refusal(pending.error, t('pairedAgents.checkFailed')) : undefined}
            </FormError>
            {/* Most programs never show a code, and a person holding none is told so here. */}
            <div className="grid justify-items-start gap-1.5">
              <p className="text-sm text-[color:var(--tx3)]">{t('pairedAgents.codeStep.noCode')}</p>
              <GuideLink href={CONNECT_PROGRAM_GUIDE_URL} testId="connect-program-dialog-guide">
                {t('pairedAgents.codeStep.guide')}
              </GuideLink>
            </div>
          </form>
        ) : null}

        {step === 'decide' && !found ? (
          <div className="flex items-center gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3 text-sm
            text-[color:var(--tx2)]" data-connect-program-step="checking" role="status">
            <Icon className="animate-spin text-[color:var(--tx3)]" name="loader" size="md" />
            {t('pairedAgents.checkingLink')}
          </div>
        ) : null}

        {step === 'decide' && found ? (
          <div className="grid gap-4" data-connect-program-step="decide">
            <DecisionHeading />
            {!tenantReady ? (
              <p className="text-sm text-[color:var(--tx3)]">{t('pairedAgents.chooseContext')}</p>
            ) : null}
            <FormError>{actionError}</FormError>
            {/* The code this decision is for, so it can be read against the one the program shows:
                somebody who arrived from the program's link never typed it. */}
            {lookup ? (
              <p className="text-sm text-[color:var(--tx2)]" data-connect-program-code>
                {t('pairedAgents.code')}:{' '}
                <span className="font-mono font-semibold tracking-[0.12em] text-[color:var(--tx)]">
                  {`${lookup.code.slice(0, 4)}-${lookup.code.slice(4)}`}
                </span>
              </p>
            ) : null}
            <PairingDecision
              clientName={found.clientName}
              credentialExpiresAt={found.credentialExpiresAt}
              granted={granted}
              // What the person can check that the program's name cannot tell
              // them: the name is whatever the program calls itself.
              note={t('pairedAgents.verifyClient')}
              onGrantedChange={setGranted}
              requested={requested}
            />
          </div>
        ) : null}

        {step === 'done' && decided ? (
          <div className="grid gap-3" data-connect-program-step={decided.outcome} role="status">
            <StepHeading
              text={t(`pairedAgents.finished.${decided.outcome}.text`, { name: decided.name })}
              title={t(`pairedAgents.finished.${decided.outcome}.title`, { name: decided.name })}
            />
            {decided.outcome === 'allowed' ? (
              <p className="rounded-lg border border-[color:var(--sep)] px-4 py-3 text-sm text-[color:var(--tx2)]">
                {t('pairedAgents.finished.allowed.may', { permissions: describeScopes(decided.granted, t) })}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
