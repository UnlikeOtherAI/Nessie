/**
 * A conversation's Details: which sections it has and the address of each
 * (plan §6.6). Visible section names belong to the channels catalog.
 *
 * The three `/info` routes stay routes, for Back and deep links, and the rest
 * of the sections are `?section=` on the first of them:
 *
 *   `/channels/:id/info`                 General (or `?section=` below)
 *   `/channels/:id/info/members`         Members
 *   `/channels/:id/info/members/add`     adding people, a screen over Members
 *
 * so each section has a canonical address — Members is never
 * `?section=people` — and switching sections replaces the entry: the surface
 * registry folds `/info` and `/info/members` into one screen at one depth.
 * Pure, so the rule is pinned without rendering React.
 */

import type { ChannelRecord } from '../../../../lib/api-client'

export type DetailsSectionId =
  | 'general'
  | 'people'
  | 'agents'
  | 'notifications'
  | 'responses'
  | 'automations'
  | 'webhooks'

/** Members has a route. The old agents section still opens that roster with agents first. */
export const DETAILS_PARAM_SECTIONS = [
  'general',
  'agents',
  'notifications',
  'responses',
  'automations',
  'webhooks',
] as const satisfies readonly DetailsSectionId[]

type DetailsChannel = Pick<ChannelRecord, 'systemChannelType' | 'type'> & Partial<Pick<ChannelRecord, 'viewerCanManage'>>

/**
 * People and agents share Members in every room. A direct
 * message — one-to-one, a group, or an agent's own home — has General, Members
 * and Notifications. Agent placement is available only in rooms, a decision policy is
 * accepted only on a standard channel (docs/standards/channel-decision-policy.md),
 * and automations and incoming webhooks belong to rooms. Whole sections a conversation can
 * never have are absent rather than empty (plan R9).
 */
export const detailsSections = (channel: DetailsChannel): DetailsSectionId[] =>
  isRoom(channel)
    ? ['general', 'people', 'notifications', 'responses', 'automations',
      ...(channel.viewerCanManage === false ? [] : ['webhooks' as const])]
    : ['general', 'people', 'notifications']

export const isRoom = (channel: DetailsChannel): boolean =>
  channel.type === 'standard' && !channel.systemChannelType

/**
 * Whether General offers Leave channel: a room the reader is in, as in the
 * iPhone and Android apps. Leaving needs no authority over the room, so this is
 * never `viewerCanManage`. A dashboard's conversation is excluded because its
 * audience is the dashboard's, and the server refuses to change its members.
 */
export const canLeaveChannel = (
  channel: DetailsChannel & Pick<ChannelRecord, 'dashboardId' | 'viewerIsMember'>,
): boolean => isRoom(channel) && !channel.dashboardId && channel.viewerIsMember === true

/** The section an address shows: Members on its route, else `?section=`, else General. */
export const detailsSectionFromLocation = (pathname: string, search: string): DetailsSectionId => {
  if (/\/info\/members(?:\/add)?\/?$/.test(pathname)) return 'people'
  const named = new URLSearchParams(search).get('section')
  if (named === 'agents') return 'people'
  return DETAILS_PARAM_SECTIONS.find((section) => section === named) ?? 'general'
}

/**
 * The address of one section, carrying every other search param (the
 * conversation's own `?tab=` stays, so the room beneath a sheet does not jump
 * to Messages) and dropping only `section`, which the target restates.
 */
export const detailsPath = (
  channelId: string,
  section: DetailsSectionId,
  search = '',
  threadId?: string,
): string => {
  const params = new URLSearchParams(search)
  params.delete('section')
  if (section !== 'general' && section !== 'people') params.set('section', section)
  const query = params.toString()
  const conversation = `/channels/${channelId}${threadId ? `/threads/${encodeURIComponent(threadId)}` : ''}`
  const base = section === 'people' ? `${conversation}/info/members` : `${conversation}/info`
  return query ? `${base}?${query}` : base
}
