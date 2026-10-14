import { reviewUrlForMailPresentation, type MailPresentToolInput } from '@nessie/schemas'
export { reviewUrlForMailPresentation } from '@nessie/schemas'

/**
 * The model-facing, content-free reference for the Mail surface.
 *
 * Mail tool results contain provider content for the model, but a person opens
 * that content through the live, entitlement-gated Mail API. Keeping the
 * pointer structurally separate means an agent can pass it unchanged to
 * `mail_present` rather than reconstructing a URL or guessing an account.
 */
export type MailPresentationReference = MailPresentToolInput & {
  reviewUrl: string
}

export const mailPresentationReference = (
  input: MailPresentToolInput,
): MailPresentationReference => ({
  ...input,
  reviewUrl: reviewUrlForMailPresentation(input),
})

/** Add a machine-readable pointer without copying provider content into it. */
export const appendMailPresentationReferences = (
  output: string,
  references: readonly MailPresentationReference[],
): string => [
  output,
  JSON.stringify({ mailPresentation: references }),
].join('\n\n')
