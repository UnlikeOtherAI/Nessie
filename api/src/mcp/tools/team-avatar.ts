import { sniffExecutorImageMimeType } from '@nessie/schemas'
import { z } from 'zod'

import { ALLOWED_AVATAR_UPLOAD_TYPES, MAX_AVATAR_UPLOAD_BYTES } from '../../services/uoa-avatar.js'
import type { McpToolDefinition } from '../tool-context.js'

export const teamAvatarUploadTool: McpToolDefinition = {
  name: 'nessie_team_avatar_upload',
  title: 'Replace the team avatar',
  description: 'Replace the selected team’s avatar. This program must have explicit permission for that team. Send PNG, JPEG or WebP bytes up to 1 MiB.',
  effect: 'write',
  openWorld: true,
  inputSchema: {
    contentBase64: z.string().min(4).max(Math.ceil(MAX_AVATAR_UPLOAD_BYTES / 3) * 4)
      .describe('Raw image bytes encoded as standard padded Base64 (RFC 4648).'),
  },
  run: async (context, { contentBase64 }) => {
    if (!context.replaceTeamAvatar) return { code: 'TEAM_AVATAR_CONSENT_REQUIRED',
      error: 'Reconnect this program and allow it to replace the avatar for this team.' }
    const encoded = contentBase64 as string
    const body = Buffer.from(encoded, 'base64')
    const contentType = sniffExecutorImageMimeType(body)
    if (!contentType || !ALLOWED_AVATAR_UPLOAD_TYPES.has(contentType) || body.byteLength > MAX_AVATAR_UPLOAD_BYTES
      || body.toString('base64') !== encoded) return { code: 'TEAM_AVATAR_IMAGE_INVALID',
      error: 'Send a PNG, JPEG or WebP image up to 1 MiB as standard Base64.' }
    return context.replaceTeamAvatar({ body, contentType, filename: 'avatar' })
  },
}
