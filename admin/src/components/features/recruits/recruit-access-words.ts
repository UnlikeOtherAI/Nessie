import type { NessieRecruitAccess } from '@nessie/schemas'
import type { TFunction } from 'i18next'

/**
 * The work interface's words for the access a recruit's job needs
 * (docs/standards/nessie-recruits.md → "Access"): what it lets the agent do,
 * as the shelf lists it before a hire, and the three states of its setup row.
 * One case per access, so every key is a literal the translation lint checks.
 */
export type RecruitAccessWords = { ask: string; done: string; offer: string; todo: string }

export const recruitAccessWords = (access: NessieRecruitAccess, t: TFunction<'recruits'>): RecruitAccessWords => {
  switch (access) {
    case 'lists': return {
      ask: t('access.lists.ask'), done: t('access.lists.done'), offer: t('access.lists.offer'), todo: t('access.lists.todo'),
    }
    case 'calendar_read': return {
      ask: t('access.calendarRead.ask'), done: t('access.calendarRead.done'),
      offer: t('access.calendarRead.offer'), todo: t('access.calendarRead.todo'),
    }
    case 'calendar_write': return {
      ask: t('access.calendarWrite.ask'), done: t('access.calendarWrite.done'),
      offer: t('access.calendarWrite.offer'), todo: t('access.calendarWrite.todo'),
    }
    case 'browser': return {
      ask: t('access.browser.ask'), done: t('access.browser.done'),
      offer: t('access.browser.offer'), todo: t('access.browser.todo'),
    }
    case 'email_read': return {
      ask: t('access.emailRead.ask'), done: t('access.emailRead.done'),
      offer: t('access.emailRead.offer'), todo: t('access.emailRead.todo'),
    }
    case 'email_subscribers': return {
      ask: t('access.emailSubscribers.ask'), done: t('access.emailSubscribers.done'),
      offer: t('access.emailSubscribers.offer'), todo: t('access.emailSubscribers.todo'),
    }
  }
}
