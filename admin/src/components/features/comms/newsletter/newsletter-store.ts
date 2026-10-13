import { useSyncExternalStore } from 'react'

import { cloneDocument, emptyDocument, type EmailDocument } from './email-blocks'
import { AGENTS, CAMPAIGNS, FOLDERS, LISTS, PICTURES, SETTINGS, freshStats, recipientsFor, type Picture } from './newsletter-mock-data'
import {
  resendAudience,
  resendCount,
  type Campaign,
  type ContactList,
  type EmailTemplate,
  type FollowUpAgent,
  type NewsletterSettings,
  type PicturesFolder,
  type RecipientActivity,
} from './newsletter-model'

/**
 * The Newsletter section's state while it is a mock: one in-memory store the
 * routed pages and the fixture both read, so a change on one screen shows on
 * the next. Every action here is the function its button calls, and the one
 * an agent's tool will call too (docs/plans/2026-10-13-newsletter-campaigns-ui.md
 * → "Agents and tools"). The API replaces this file and nothing else.
 */

export type NewsletterState = {
  agents: readonly FollowUpAgent[]
  campaigns: readonly Campaign[]
  folders: ReadonlyArray<PicturesFolder>
  lists: readonly ContactList[]
  pictures: readonly Picture[]
  settings: NewsletterSettings
  templates: readonly EmailTemplate[]
}

type Listener = () => void

const createStore = (initial: NewsletterState) => {
  let state = initial
  const listeners = new Set<Listener>()
  const set = (next: NewsletterState) => {
    state = next
    for (const listener of listeners) listener()
  }
  return {
    get: () => state,
    set,
    subscribe: (listener: Listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update: (change: (current: NewsletterState) => NewsletterState) => set(change(state)),
  }
}

export const initialNewsletterState = (overrides: Partial<NewsletterState> = {}): NewsletterState => ({
  agents: AGENTS,
  campaigns: CAMPAIGNS,
  folders: FOLDERS,
  lists: LISTS,
  pictures: PICTURES,
  settings: SETTINGS,
  templates: [],
  ...overrides,
})

const store = createStore(initialNewsletterState())

/** The fixture pins a state; the app starts from the mock dataset. */
export const resetNewsletterStore = (next: NewsletterState): void => store.set(next)

export const useNewsletterState = (): NewsletterState => useSyncExternalStore(store.subscribe, store.get, store.get)

const now = () => new Date().toISOString()

const counter = { next: 1 }
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${counter.next++}`

const patchCampaign = (id: string, change: (campaign: Campaign) => Campaign) =>
  store.update((current) => ({
    ...current,
    campaigns: current.campaigns.map((campaign) => (campaign.id === id ? change(campaign) : campaign)),
  }))

export const newsletterActions = {
  /** A fresh draft from a template, a past campaign's email, or nothing, named and aimed at a list. */
  createCampaign: (input: {
    fromCampaignId?: string | null; listId: string | null; name: string; templateId: string | null
  }): Campaign => {
    const state = store.get()
    const template = input.templateId ? state.templates.find((row) => row.id === input.templateId) ?? null : null
    const past = input.fromCampaignId ? state.campaigns.find((row) => row.id === input.fromCampaignId) ?? null : null
    const sender = state.settings.senders[0]
    const campaign: Campaign = {
      agentId: null,
      content: template ? cloneDocument(template.content) : past ? cloneDocument(past.content) : emptyDocument(),
      createdAt: now(),
      fromEmail: sender?.email ?? '',
      fromName: sender?.name ?? '',
      id: newId('c'),
      listId: input.listId,
      name: input.name.trim(),
      previewText: '',
      resend: null,
      scheduledFor: null,
      sentAt: null,
      stats: null,
      status: 'draft',
      subject: '',
      updatedAt: now(),
    }
    store.update((current) => ({ ...current, campaigns: [campaign, ...current.campaigns] }))
    return campaign
  },

  deleteCampaign: (id: string): void =>
    store.update((current) => ({ ...current, campaigns: current.campaigns.filter((campaign) => campaign.id !== id) })),

  /** The same email again as a new draft, so a monthly letter starts from last month's. */
  duplicateCampaign: (id: string, name: string): Campaign | null => {
    const source = store.get().campaigns.find((campaign) => campaign.id === id)
    if (!source) return null
    const copy: Campaign = {
      ...source,
      content: cloneDocument(source.content),
      createdAt: now(),
      id: newId('c'),
      name,
      resend: null,
      scheduledFor: null,
      sentAt: null,
      stats: null,
      status: 'draft',
      updatedAt: now(),
    }
    store.update((current) => ({ ...current, campaigns: [copy, ...current.campaigns] }))
    return copy
  },

  /** A new campaign to the people a sent one missed: those who joined since, those who did not open. */
  resendCampaign: (id: string, choice: { newPeople: boolean; unopened: boolean }, subject: string): Campaign | null => {
    const state = store.get()
    const source = state.campaigns.find((campaign) => campaign.id === id)
    if (!source) return null
    const list = state.lists.find((row) => row.id === source.listId) ?? null
    const recipients = resendCount(resendAudience(source, list), choice)
    const sentAt = now()
    const resend: Campaign = {
      ...source,
      content: cloneDocument(source.content),
      createdAt: sentAt,
      id: newId('c'),
      name: `${source.name} (resend)`,
      resend: { ...choice, of: id },
      scheduledFor: null,
      sentAt,
      stats: freshStats(recipients),
      status: 'sending',
      subject,
      updatedAt: sentAt,
    }
    store.update((current) => ({ ...current, campaigns: [resend, ...current.campaigns] }))
    return resend
  },

  saveTemplate: (name: string, content: EmailDocument): EmailTemplate => {
    const template: EmailTemplate = {
      content: cloneDocument(content), id: newId('t'), name: name.trim(), origin: 'saved', savedAt: now(),
    }
    store.update((current) => ({ ...current, templates: [...current.templates, template] }))
    return template
  },

  deleteTemplate: (id: string): void =>
    store.update((current) => ({ ...current, templates: current.templates.filter((row) => row.id !== id) })),

  schedule: (id: string, at: string): void =>
    patchCampaign(id, (campaign) => ({ ...campaign, scheduledFor: at, status: 'scheduled', updatedAt: now() })),

  /** Sends now: the campaign is going out, and its report fills over the next day. The mock stays at that moment. */
  send: (id: string): void => {
    const state = store.get()
    const campaign = state.campaigns.find((row) => row.id === id)
    const list = campaign ? state.lists.find((row) => row.id === campaign.listId) ?? null : null
    if (!campaign || !list) return
    const sentAt = now()
    patchCampaign(id, (current) => ({
      ...current, scheduledFor: null, sentAt, stats: freshStats(list.count), status: 'sending', updatedAt: sentAt,
    }))
  },

  /** The templates the gallery offers: Nessie's presets, handed in translated, and the team's own. */
  setPresets: (presets: readonly EmailTemplate[]): void =>
    store.update((current) => ({
      ...current,
      templates: [...presets, ...current.templates.filter((row) => row.origin === 'saved')],
    })),

  setPicturesFolder: (folder: PicturesFolder | null): void =>
    store.update((current) => ({ ...current, settings: { ...current.settings, picturesFolder: folder } })),

  setPostalAddress: (postalAddress: string): void =>
    store.update((current) => ({ ...current, settings: { ...current.settings, postalAddress } })),

  /** Who follows up by default, or for one list; `null` clears the choice. */
  setFollowUp: (scope: { listId: string | null }, agentId: string | null): void =>
    store.update((current) => {
      const followUp = current.settings.followUp
      if (scope.listId === null) {
        return { ...current, settings: { ...current.settings, followUp: { ...followUp, defaultAgentId: agentId } } }
      }
      const byList = { ...followUp.byList }
      if (agentId) byList[scope.listId] = agentId
      else delete byList[scope.listId]
      return { ...current, settings: { ...current.settings, followUp: { ...followUp, byList } } }
    }),

  unschedule: (id: string): void =>
    patchCampaign(id, (campaign) => ({ ...campaign, scheduledFor: null, status: 'draft', updatedAt: now() })),

  updateCampaign: (id: string, patch: Partial<Pick<Campaign,
    'agentId' | 'content' | 'fromEmail' | 'fromName' | 'listId' | 'name' | 'previewText' | 'subject'>>): void =>
    patchCampaign(id, (campaign) => ({ ...campaign, ...patch, updatedAt: now() })),

  /** A file a person uploads lands in the pictures folder, so it is there for the next email too. */
  uploadPicture: (name: string): Picture => {
    const picture: Picture = { addedAt: now(), hue: (name.length * 47) % 360, id: newId('p'), name }
    store.update((current) => ({ ...current, pictures: [picture, ...current.pictures] }))
    return picture
  },
}

/** The report's recipients: generated once per campaign and kept, so a page does not reshuffle. */
const recipientCache = new Map<string, RecipientActivity[]>()

export const recipientsOf = (campaign: Campaign): RecipientActivity[] => {
  const held = recipientCache.get(campaign.id)
  if (held) return held
  const rows = recipientsFor(campaign)
  recipientCache.set(campaign.id, rows)
  return rows
}
