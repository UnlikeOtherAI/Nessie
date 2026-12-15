/**
 * Whether a direct message's key marks it as a group conversation. The one
 * reading of that marker every package shares (`isGroupDm` in team-admin, the
 * browser's conversation-with-oneself check): a group keeps it however many
 * of its members remain, so a group that has shrunk to one person is still
 * not that person's conversation with themselves.
 */
export const isGroupDmKey = (dmKey: string | null | undefined): boolean =>
  dmKey?.split(':')[2] === 'group'
