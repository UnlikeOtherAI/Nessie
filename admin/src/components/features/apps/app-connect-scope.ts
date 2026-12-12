import type { AppAuthMethod } from '@nessie/schemas'

import type { AppConnectScope } from '../../../facades/apps/connect-hooks'
import { appText } from '../../../i18n/apps'

/** The deliberate audiences the Apps connect dialog offers. */
export type AppConnectScopeChoice = 'user' | 'channel' | 'project' | 'team' | 'custom'

/** A shared default is a deliberate API-key choice on a shared connection. */
export const canShareAppConnectionKey = (
  authMethod: AppAuthMethod,
  scopeChoice: AppConnectScopeChoice,
): boolean => authMethod === 'api_key' && scopeChoice !== 'user'

/**
 * Keeps the review dialog's selected audience and its request body in one
 * place. A channel connection is never inferred from a page or session
 * context: choosing Channel without naming one cannot start a connection.
 */
export const buildAppConnectScope = (
  choice: AppConnectScopeChoice,
  scopeId: string,
): AppConnectScope | null => {
  if (choice === 'user' || choice === 'team') return { scopeType: choice }
  return scopeId ? { scopeId, scopeType: choice } : null
}

/** Copy paired with the audience choice, so the review and its consequences agree. */
export const appConnectScopeCopy = (
  choice: AppConnectScopeChoice,
  scopeLabel?: string,
): string => {
  if (choice === 'user') {
    return appText('connect.userScope')
  }

  if (choice === 'custom') return appText('audience.help')
  if (choice === 'team') return appText('connect.teamScope')
  if (choice === 'project') {
    if (scopeLabel) {
      return appText('connect.scopeNamedProject', { scope: scopeLabel })
    }
    return appText('connect.selectProject')
  }

  if (scopeLabel) {
    return appText('connect.scopeNamedChannel', { scope: scopeLabel })
  }
  return appText('connect.selectChannel')
}
