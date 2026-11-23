import { NewsletterError, type NewsletterRefusalCode } from '@nessie/team-admin'

/*
 * A newsletter function's refusal, told to the model in words it can act on
 * (docs/standards/newsletter.md → "Who may do what"): the code decides the
 * sentence, and each names the read that gets it unstuck. A refusal that is
 * not a newsletter's own is thrown as it is.
 */

const SENTENCES: Partial<Record<NewsletterRefusalCode, string>> = {
  NEWSLETTER_AGENT_NOT_ALLOWED: 'That agent cannot follow up on this team\'s newsletters for the person you act '
    + 'for. newsletter_campaign_list names the agents that can.',
  NEWSLETTER_CAMPAIGN_NOT_FOUND: 'There is no such campaign in this team. newsletter_campaign_list lists them.',
  NEWSLETTER_LIST_NOT_FOUND: 'There is no such contact list in this team. newsletter_campaign_list names the '
    + 'lists.',
  NEWSLETTER_NOT_DRAFT: 'This campaign is no longer a draft: only its name and follow-up agent change now. A sent '
    + 'campaign is the record of what went out.',
  NEWSLETTER_SENDER_UNAVAILABLE: 'The person you act for may not send from that mailbox. newsletter_campaign_list '
    + 'names the mailboxes they may.',
  NEWSLETTER_TEMPLATE_LIMIT: 'This team keeps as many templates as it can. A person can delete one in Clients › '
    + 'Newsletter.',
  NEWSLETTER_TEMPLATE_NAME_TAKEN: 'Not saved: the team already has a template of that name, whatever its capitals '
    + 'or spacing. Save under another name; newsletter_template_list lists the names in use.',
  NEWSLETTER_TEMPLATE_NOT_FOUND: 'There is no such template in this team. newsletter_template_list lists them.',
}

/** Throws the refusal as a sentence for the model; never returns. */
export const refuseNewsletter = (error: unknown, facts: { baseRevision?: number } = {}): never => {
  if (!(error instanceof NewsletterError)) throw error
  if (error.code === 'NEWSLETTER_CONTENT_CONFLICT') {
    const now = error.details?.['contentRevision']
    throw new Error(`Not written: the email changed since revision ${facts.baseRevision ?? 'you read'} — it is at `
      + `${typeof now === 'number' ? now : 'a newer one'} now. Read it again with newsletter_campaign_read and write `
      + 'over the new revision, keeping what changed.')
  }
  if (error.code === 'VALIDATION_ERROR') throw new Error(`Not written: ${error.message}`)
  throw new Error(SENTENCES[error.code] ?? error.message)
}
