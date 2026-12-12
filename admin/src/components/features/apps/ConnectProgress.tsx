import { Notice } from '../../primitives/Notice'
import { connectErrorPresentation } from '../../../facades/apps/connect-error-copy'
import { appText } from '../../../i18n/apps'
import { isReactNativeWebView } from '../../../lib/native-shell'
import {
  connectShowsSlowProviderNote,
  connectSteps,
  type ConnectState,
  type ConnectStep,
} from '../../../facades/apps/connect-flow'

/**
 * What connecting looks like while it happens.
 *
 * Inline under the hero CTA — never a toast, never a modal — because the person
 * is deciding about *this* app and the page they are reading is the context. A
 * bare spinner is never shown: a connect can take a provider round trip, and a
 * step list is the difference between "it is working" and "it has hung".
 *
 * Nothing here can render a credential. The only server-authored strings it
 * shows are the normalized error code and its message, and those sit inside a
 * closed disclosure; the authorization URL appears solely as the `href` of a
 * user-gesture link. Browsers that return an already-closed popup handle still
 * need this link after the connection read cannot confirm authorization.
 */

type ConnectProgressProps = {
  appName: string
  /** Opens the app-owned key dialog for the connection the flow just created. */
  onAddSecret?: (connectionId: string) => void
  onDismiss?: () => void
  onFollowAuthorization: () => boolean
  onReopenAuthorization: () => void
  onRetry: () => void
  /** The sign-in provider's name where it differs from the app's. */
  providerName?: string | null
  state: ConnectState
}

const panelClass = [
  'rounded-[var(--radius-md)] border border-[color:var(--sep)]',
  'bg-[color:var(--panel-soft)] px-4 py-3',
].join(' ')

const StepRow = ({ step }: { step: ConnectStep }) => (
  <li className="flex items-center gap-2 text-sm">
    {step.status === 'done' ? (
      <span aria-hidden="true" className="text-[color:var(--success-text)]">✓</span>
    ) : step.status === 'active' ? (
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 animate-pulse rounded-full bg-[color:var(--executing)]"
      />
    ) : (
      <span aria-hidden="true" className="text-[color:var(--tx3)]">·</span>
    )}
    <span
      className={
        step.status === 'active'
          ? 'text-[color:var(--tx)]'
          : 'text-[color:var(--tx3)]'
      }
    >
      {step.label}
    </span>
  </li>
)

/** The raw code and server message, for an owner or for support — never open. */
const TechnicalDetails = ({ code, detail }: { code: string; detail: string | null }) => (
  <details className="mt-2">
    <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">
      {appText('connect.technicalDetails')}
    </summary>
    <p className="mt-1 text-xs break-words text-[color:var(--tx3)]">
      {detail ? `${code}: ${detail}` : code}
    </p>
  </details>
)

const AuthorizationLink = ({ onFollow, url }: { onFollow?: () => boolean; url: string }) => (
  <a
    className="admin-button admin-button-secondary admin-button-compact"
    href={url}
    onClick={onFollow ? (event) => { if (!onFollow()) event.preventDefault() } : undefined}
    rel="noopener noreferrer"
    target="_blank"
  >
    {appText('connect.openSignIn')}
  </a>
)

export const ConnectProgress = ({
  appName,
  onAddSecret,
  onDismiss,
  onFollowAuthorization,
  onReopenAuthorization,
  onRetry,
  providerName,
  state,
}: ConnectProgressProps) => {
  // Idle has nothing to say, and a finished connect is announced by the hero
  // flipping to its connected layout — repeating it here would be a second
  // claim about one fact.
  if (state.phase === 'idle' || state.phase === 'connected') return null

  const provider = providerName ?? appName
  const nativeAuthorization = isReactNativeWebView()

  if (state.phase === 'error' && state.error) {
    const presentation = connectErrorPresentation(state.error.code, {
      appName,
      providerName,
    })
    const recoveryUrl = state.error.code === 'AUTH_CANCELLED' && !nativeAuthorization
      ? state.authorizationUrl : null
    return (
      <Notice role="alert" tone={presentation.tone}>
        <p>{presentation.message}</p>
        {presentation.retryLabel || recoveryUrl ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {presentation.retryLabel ? (
              <button
                className="admin-button admin-button-primary admin-button-compact"
                onClick={onRetry}
                type="button"
              >
                {presentation.retryLabel}
              </button>
            ) : null}
            {recoveryUrl ? <AuthorizationLink onFollow={onFollowAuthorization} url={recoveryUrl} /> : null}
          </div>
        ) : null}
        <TechnicalDetails code={state.error.code} detail={state.error.detail} />
      </Notice>
    )
  }

  // The connect dialog renders the own-client form in this phase; there is no progress to show.
  if (state.phase === 'needs_client') return null

  if (state.phase === 'needs_secret') {
    return (
      <Notice tone="info">
        <p>
          {appText('connect.keyIntro', { name: appName })}
        </p>
        {state.connectionId && onAddSecret ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact mt-3"
            onClick={() => onAddSecret(state.connectionId as string)}
            type="button"
          >
            {appText('connect.addKey')}
          </button>
        ) : null}
      </Notice>
    )
  }

  const steps = connectSteps(state, provider)
  const waiting = state.phase === 'awaiting_authorization'

  return (
    // `role="status"` is already a polite live region, so the step list must not
    // declare a second one inside it — nested regions announce twice.
    <div className={panelClass} data-testid="app-connect-progress" role="status">
      <ul className="grid gap-1.5">
        {steps.map((step) => (
          <StepRow key={step.id} step={step} />
        ))}
      </ul>

      {waiting && !state.popupBlocked ? (
        <div className="mt-3 border-t border-[color:var(--sep)] pt-3">
          <p className="text-sm font-medium text-[color:var(--tx)]">
            {appText('connect.waiting', { provider })}
          </p>
          <p className="mt-1 text-sm text-[color:var(--tx2)]">
            {appText('connect.finishSignIn')}
          </p>
          {connectShowsSlowProviderNote(state) ? (
            <p className="mt-1 text-xs text-[color:var(--tx3)]">
              {appText('connect.stillWaiting', { provider })}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {nativeAuthorization ? <button
              className="text-xs font-semibold text-[color:var(--accent)] underline"
              onClick={onReopenAuthorization}
              type="button"
            >
              {appText('connect.reopenSignIn')}
            </button> : state.authorizationUrl ? <AuthorizationLink url={state.authorizationUrl} /> : null}
            {onDismiss ? (
              <button
                className="text-xs text-[color:var(--tx3)] underline"
                onClick={onDismiss}
                type="button"
              >
                {appText('connect.cancel')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {waiting && state.popupBlocked && state.authorizationUrl ? (
        <div
          className={[
            'mt-3 rounded-[var(--radius-md)] border border-[color:var(--warning-border)]',
            'bg-[color:var(--warning-soft)] px-3 py-2 text-sm text-[color:var(--warning-text)]',
          ].join(' ')}
          data-testid="app-connect-popup-blocked"
          role="alert"
        >
          <p>
            {appText('connect.popupBlocked')}
          </p>
          {/* A direct gesture keeps the provider's origin visible and leaves
              this page alive to read the same connection when it returns. */}
          <div className="mt-2"><AuthorizationLink url={state.authorizationUrl} /></div>
        </div>
      ) : null}
    </div>
  )
}
