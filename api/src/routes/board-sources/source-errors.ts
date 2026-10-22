import { sendApiError } from '../../lib/api.js'

export const sourceError = (
    reply: Parameters<typeof sendApiError>[0],
    result: { error: string; detail?: string },
  ): void => {
    switch (result.error) {
      case 'SOURCE_NOT_FOUND':
        sendApiError(reply, 404, 'SOURCE_NOT_FOUND', 'Source not found')
        return
      case 'SOURCE_MANAGED_COLUMN_REQUIRED':
        sendApiError(reply, 409, 'SOURCE_MANAGED_COLUMN_REQUIRED',
          'Linear manages these workflow states automatically. Refresh the source settings before saving.')
        return
      case 'CONNECTION_NOT_FOUND':
        sendApiError(reply, 404, 'CONNECTION_NOT_FOUND', 'Connection not found')
        return
      case 'CONNECTION_NOT_OWNED':
        sendApiError(
          reply,
          403,
          'CONNECTION_NOT_OWNED',
          'A source runs under its connection owner’s account, so only they can point it at a project. Connect your own account first.',
        )
        return
      case 'IDENTITY_MAPPING_FORBIDDEN':
        sendApiError(
          reply,
          403,
          'IDENTITY_MAPPING_FORBIDDEN',
          'People mappings apply to every project that reads this workspace, so only somebody in all of those projects, or an organisation owner or admin, can change them.',
        )
        return
      case 'IDENTITY_TARGET_INVALID':
        sendApiError(
          reply,
          400,
          'IDENTITY_TARGET_INVALID',
          'A person can only be mapped to an active member or an agent of this organisation.',
        )
        return
      case 'CONTAINER_ALREADY_ATTACHED':
        sendApiError(
          reply,
          409,
          'CONTAINER_ALREADY_ATTACHED',
          'That container already feeds this project.',
        )
        return
      default:
        sendApiError(reply, 400, 'SOURCE_INVALID', result.detail ?? 'Source request refused')
    }
  }

