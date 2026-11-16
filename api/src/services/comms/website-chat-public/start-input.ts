import {
  websiteChatLocaleTexts, type WebsiteChatAppearance, type WebsiteChatIntake, type WebsiteChatStartInput,
} from '@nessie/schemas'
import type { CommsWebVisitorFacts } from '@nessie/team-admin'

/*
 * A first message's pre-chat answers, held to what the widget's page asks for
 * (api.md → "Public routes"). The same rules the widget applies before it
 * sends (`validateIntake` in @nessie/website-chat), asked again here because
 * nothing a browser sends is trusted: a field the page asks for is present, a
 * name it does not ask for is absent, agreement the page requires is given.
 * An email is required only where the page requires one, and accepted
 * whenever a visitor offers it: the widget also asks for one while nobody can
 * answer, and who could answer may change between the page loading and the
 * first message, so a visitor is never refused for the form they were shown.
 * Agreement is recorded with the sentence the page asks it for; a widget that
 * says it showed another sentence (the team rewrote it after the page loaded)
 * is refused, so it asks again and nobody is recorded agreeing to words they
 * never saw. The ids the widget chooses are random
 * url-safe strings, and the page a visitor wrote from is a page of the
 * website the request came from: that address is shown to the team, so a
 * `javascript:` or another site's address never reaches it.
 */

/** What the widget's own ids are (`randomId` in @nessie/website-chat): a visitor id, a message's client id. */
export const isWidgetChosenId = (value: string): boolean => /^[A-Za-z0-9_-]{8,64}$/.test(value)

export type StartInputRefusal = {
  status: 400 | 409
  code: 'INTAKE_FIELD_REQUIRED' | 'INTAKE_FIELD_NOT_ASKED' | 'VALIDATION_ERROR' | 'CONSENT_CHANGED'
  field: 'name' | 'email' | 'consentAcceptedAt' | 'consentText' | 'visitorId' | 'pageUrl'
  message: string
}

const refuse = (
  code: StartInputRefusal['code'],
  field: StartInputRefusal['field'],
  message: string,
  status: StartInputRefusal['status'] = 400,
): { refused: StartInputRefusal } => ({ refused: { status, code, field, message } })

const parsePage = (pageUrl: string): URL | null => {
  try {
    return new URL(pageUrl)
  } catch {
    return null
  }
}

export const visitorFactsFor = (
  input: WebsiteChatStartInput,
  widget: { intake: WebsiteChatIntake; origin: string; appearance?: WebsiteChatAppearance },
): { facts: CommsWebVisitorFacts } | { refused: StartInputRefusal } => {
  const { intake } = widget
  if (!isWidgetChosenId(input.visitorId)) {
    return refuse('VALIDATION_ERROR', 'visitorId', 'Not a visitor id this chat makes')
  }
  const page = parsePage(input.pageUrl)
  if (page?.origin !== widget.origin) {
    return refuse('VALIDATION_ERROR', 'pageUrl', 'The page is not on this website')
  }
  if (intake.name === 'off' && input.name !== undefined) {
    return refuse('INTAKE_FIELD_NOT_ASKED', 'name', 'This chat does not ask for a name')
  }
  if (intake.name === 'required' && input.name === undefined) {
    return refuse('INTAKE_FIELD_REQUIRED', 'name', 'A name is required')
  }
  if (intake.email === 'required' && input.email === undefined) {
    return refuse('INTAKE_FIELD_REQUIRED', 'email', 'An email is required')
  }
  if (intake.consent.required && input.consentAcceptedAt === undefined) {
    return refuse('INTAKE_FIELD_REQUIRED', 'consentAcceptedAt', 'Agreement to the terms is required')
  }
  const localization = widget.appearance?.localization
  const translatedConsent = websiteChatLocaleTexts(localization, input.language ?? 'en-GB').consentText
    ?? intake.consent.text
  // The website owner explicitly delegates these words to their catalogue. Retain the exact text seen,
  // but still bind it to the current source terms; Nessie-managed translations must match saved text.
  const websiteConsent = localization?.mode === 'website' && Boolean(localization.keys.consentText)
  const sourceMatches = input.consentSourceText === intake.consent.text
  const consentMatches = input.consentSourceText === undefined
    ? input.consentText === undefined || input.consentText === intake.consent.text
    : sourceMatches && Boolean(input.consentText) && (websiteConsent || input.consentText === translatedConsent)
  if (intake.consent.required && !consentMatches) {
    return refuse('CONSENT_CHANGED', 'consentText',
      'The terms changed since this page loaded; ask the visitor to agree again', 409)
  }
  return {
    facts: {
      visitorId: input.visitorId,
      name: input.name,
      email: input.email?.trim().toLowerCase(),
      // Recorded only where the page asked for it, with the sentence and the terms it showed then.
      consent: intake.consent.required
        ? { text: input.consentText ?? intake.consent.text, url: intake.consent.url } : undefined,
      // The page, never its query or fragment: a site's addresses often carry tokens or a person's details.
      pageUrl: `${page.origin}${page.pathname}`,
    },
  }
}
