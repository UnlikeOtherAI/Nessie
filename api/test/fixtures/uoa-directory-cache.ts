import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaTeamDirectory, rememberUoaTeamDirectory } from '../../src/services/uoa-directory-cache.js'
import type { UoaTeamDirectory } from '../../src/services/uoa-team-directory.js'

/** Seed/read only the original proof the surrounding fixture actually holds. */
export const uoaDirectoryCacheFixture = (identity: () => UoaSessionIdentity) => ({
  read: (userId: string, now: number = Date.now()) => readUoaTeamDirectory(userId, now, identity()),
  remember: (userId: string, directory: UoaTeamDirectory | undefined, now: number = Date.now()) =>
    rememberUoaTeamDirectory(userId, directory, now, identity()),
})
