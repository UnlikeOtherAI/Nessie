import { SecretRevealVerificationDialog } from './SecretRevealVerificationDialog'
import { AdminRevealButton, type SecretRevealButton, type SecretRevealCopy } from './secret-reveal-copy'
import { useSecretValueReveal } from './useSecretValueReveal'

/**
 * A secret's value behind Show and Copy, for a person who may manage it
 * (docs/secret-management-spec.md → "Showing a secret"). One control for the
 * work interface's Access keys and the family Safe, each giving its words and
 * its button.
 *
 * The whole control is private DOM (`data-nessie-private`): the page
 * assistant's page text, its screenshots and its element references all skip
 * it, so it can neither read a shown value nor press Show. The value is only
 * ever text inside it — never an attribute, a title or a link — and it hides
 * itself after the time the server sets, when the window loses focus, and when
 * the row goes.
 */
export const SecretValueReveal = ({ button: Button = AdminRevealButton, className, copy, reference }: {
  button?: SecretRevealButton
  className?: string
  copy: SecretRevealCopy
  reference: string
}) => {
  const reveal = useSecretValueReveal(reference)
  const message = reveal.problem ? copy[reveal.problem] : reveal.copied ? copy.copied : ''
  return (
    <div className={['grid gap-1', className].filter(Boolean).join(' ')} data-nessie-private="secret-value">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {reveal.value === null ? (
          <span aria-label={copy.hiddenValue} className="font-mono tracking-widest" role="img">••••••••</span>
        ) : (
          // `translate="no"`: a browser's page translation never sends the value away to be translated.
          <code className="min-w-0 basis-full break-all font-mono text-sm notranslate" data-secret-shown=""
            translate="no">{reveal.value}</code>
        )}
        {reveal.value === null ? (
          <Button aria-label={copy.showLabel} disabled={reveal.busy !== null} onClick={() => void reveal.show()}
            tone="quiet">
            {copy.show}
          </Button>
        ) : (
          <Button aria-label={copy.hideLabel} onClick={reveal.hide} tone="quiet">{copy.hide}</Button>
        )}
        <Button aria-label={copy.copyLabel} disabled={reveal.busy !== null} onClick={() => void reveal.copy()}
          tone="quiet">
          {reveal.copied ? copy.copied : copy.copy}
        </Button>
      </div>
      {reveal.value !== null ? <p className="text-xs text-[color:var(--tx3)]">{copy.hidesItself}</p> : null}
      <p aria-live="polite" className={reveal.problem ? 'text-xs text-[color:var(--tx2)]' : 'sr-only'} role="status">
        {message}
      </p>
      {reveal.verification ? (
        <SecretRevealVerificationDialog
          button={Button}
          copy={copy.verify}
          method={reveal.verification.method}
          onClose={reveal.dismissVerification}
          onVerified={reveal.resume}
        />
      ) : null}
    </div>
  )
}
