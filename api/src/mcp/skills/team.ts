import type { SectionSkill } from './skill.js'

export const teamSkill: SectionSkill = {
  id: 'team',
  section: 'team',
  title: 'Team',
  when: 'Replace the selected team’s avatar, with the permission the person gave this program for that team.',
  scopes: { read: [], change: [] },
  things: [],
  rules: [
    'nessie_team_avatar_upload needs the avatar permission the person granted this connection for the selected '
      + 'team, not a scope. A connection to all teams has none; without it, the answer asks the person to reconnect.',
    'Send `contentBase64`: a PNG, JPEG or WebP image of at most 1 MiB in standard padded Base64.',
  ],
  elsewhere: [],
  toolSetHash: '3e323742232fb6b6',
}
