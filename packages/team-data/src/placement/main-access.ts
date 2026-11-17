import type { Client } from 'pg'

/**
 * Keeping team roles out of the main database without cutting anyone else off.
 *
 * Postgres lets every role connect to every database through `PUBLIC`, and has
 * no way to deny one role. So a team role is kept out by taking `CONNECT` away
 * from `PUBLIC`, and nobody else may lose access by it: before the revoke,
 * every role that exists and is not a team role is given `CONNECT` by name.
 * The reporting login, the backup login and the migration login an
 * installation may have keep connecting exactly as before.
 *
 * It runs once per database. When `PUBLIC` no longer has `CONNECT`, the
 * database is already closed to team roles, by an earlier run or by an
 * operator who locked it down themselves, and nothing is changed: granting
 * again then would hand access to a login somebody deliberately left without
 * it. A login created after the revoke needs `GRANT CONNECT`, as in any
 * database that is not open to `PUBLIC`.
 *
 * docs/plans/2026-11-17-team-databases/storage.md → "Automatic creation"
 */

/** Team roles are `ntd_` and a team id's 32 hex digits (`names.ts`). Postgres regular expression. */
const TEAM_ROLE_PATTERN = '^ntd_[0-9a-f]{32}$'

const lockName = (database: string): string => `nessie-team-data:main-access:${database}`

/** Whether the database's access list still lets every role connect. A database that is not here is not open. */
const PUBLIC_MAY_CONNECT = `
  SELECT EXISTS (
    SELECT 1
    FROM pg_database d,
      LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) AS acl
    WHERE d.datname = $1 AND acl.grantee = 0 AND acl.privilege_type = 'CONNECT'
  ) AS open`

/**
 * One `GRANT` per role that is not a team role, is not one of Postgres's own
 * `pg_` roles and holds no `CONNECT` of its own yet. The server quotes both
 * names, since neither comes from this package's physical-name grammar.
 */
const GRANTS_FOR_ORDINARY_ROLES = `
  SELECT format('GRANT CONNECT ON DATABASE %I TO %I', d.datname, r.rolname) AS sql
  FROM pg_database d, pg_roles r
  WHERE d.datname = $1
    AND r.rolname !~ $2
    AND r.rolname !~ '^pg_'
    AND NOT EXISTS (
      SELECT 1
      FROM aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) AS acl
      WHERE acl.grantee = r.oid AND acl.privilege_type = 'CONNECT'
    )
  ORDER BY r.rolname`

const REVOKE_FROM_PUBLIC = 'SELECT format(\'REVOKE CONNECT ON DATABASE %I FROM PUBLIC\', $1::text) AS sql'

const grantToOrdinaryRoles = async (admin: Client, database: string): Promise<void> => {
  const grants = await admin.query<{ sql: string }>(GRANTS_FOR_ORDINARY_ROLES, [database, TEAM_ROLE_PATTERN])
  for (const grant of grants.rows) await admin.query(grant.sql)
}

/**
 * Close one main database to team roles. Safe to repeat: the second run finds
 * `PUBLIC` without `CONNECT` and changes nothing. The grants and the revoke
 * commit together, under a lock, so two first-time requests cannot interleave
 * and a failure half-way leaves the database as it was.
 */
export const protectMainDatabase = async (admin: Client, database: string): Promise<void> => {
  await admin.query('BEGIN')
  try {
    await admin.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockName(database)])
    const open = await admin.query<{ open: boolean }>(PUBLIC_MAY_CONNECT, [database])
    if (open.rows[0]?.open) {
      await grantToOrdinaryRoles(admin, database)
      const revoke = await admin.query<{ sql: string }>(REVOKE_FROM_PUBLIC, [database])
      await admin.query(revoke.rows[0]!.sql)
      // Each statement sees what committed before it: a login created since the first pass is given its grant here.
      await grantToOrdinaryRoles(admin, database)
    }
    await admin.query('COMMIT')
  } catch (error) {
    await admin.query('ROLLBACK').catch(() => undefined)
    throw error
  }
}
