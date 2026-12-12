import type { FastifyReply } from 'fastify'
import { sendApiError } from '../lib/api.js'

const errors: Record<string, { status: number; message: string }> = {
  ADMIN_REQUIRED: { status: 403, message: 'Only organisation admins can manage members.' },
  OWNER_REQUIRED: { status: 403, message: 'Only the current owner can hand over ownership.' },
  OWNER_PROTECTED: { status: 400, message: 'Owners cannot be removed, deactivated or demoted. Use ownership handover.' },
  OWNER_ROLE_RESERVED: { status: 400, message: 'Ownership changes only through handover.' },
  CANNOT_TRANSFER_TO_SELF: { status: 400, message: 'Choose another active member.' },
  CANNOT_CHANGE_OWN_ROLE: { status: 400, message: 'You cannot change your own role.' },
  CANNOT_DEACTIVATE_SELF: { status: 400, message: 'You cannot deactivate yourself.' },
  MEMBER_INACTIVE: { status: 400, message: 'Ownership must pass to an active member.' },
  MEMBER_NOT_FOUND: { status: 404, message: 'No such member in this organisation.' },
  SSO_MEMBERSHIP_MANAGED: { status: 403, message: 'Membership is managed by the sign-in provider.' },
}

export const sendLocalMembershipError = (reply: FastifyReply, error: unknown): boolean => {
  const code = error instanceof Error ? error.message : ''
  const detail = errors[code]
  if (!detail) return false
  sendApiError(reply, detail.status, code, detail.message)
  return true
}
