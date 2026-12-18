import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import { listSelectedTeamPeople } from '../src/services/selected-team-people.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

const identity = {organizationId:'canonical-org',teamId:'canonical-team',subject:'actor',tokenVersion:2}
const prisma = ({organization:{findUnique:async ()=>({externalOrgId:identity.organizationId})},
  team:{findFirst:async ()=>({externalTeamId:identity.teamId})},
  user:{findFirst:async ()=>null,findMany:async ()=>[]},
  organizationMember:{findMany:()=>{throw new Error('Copied membership read')}},
} as unknown as PrismaClient)

test('target snapshots use a fresh exact-team roster, never a cached display list',async ()=>{
  let reads = 0
  const directory:UoaIdentityDirectory = {invalidateOrganization:()=>undefined,
    list:async ()=>{throw new Error('Display cache cannot authorize recipients')},
    listCurrent:async input=>{
      reads += 1
      assert.equal(input.externalOrgId,identity.organizationId)
      assert.equal(input.externalTeamId,identity.teamId)
      assert.equal(input.identity,identity)
      return []
    }}
  assert.deepEqual(await listSelectedTeamPeople(prisma,{organizationId:'local-org',teamId:'local-team',identity},
    directory),[])
  assert.equal(reads,1)
})

test('a sibling-team acting proof is refused before loading recipients',async ()=>{
  let reads = 0
  const directory = {listCurrent:async ()=>{reads += 1;return []}} as unknown as UoaIdentityDirectory
  await assert.rejects(listSelectedTeamPeople(prisma,{organizationId:'local-org',teamId:'local-team',
    identity:{...identity,teamId:'sibling'}},directory),UoaRosterIdentityError)
  assert.equal(reads,0)
})
