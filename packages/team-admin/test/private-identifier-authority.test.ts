import assert from 'node:assert/strict'
import test from 'node:test'
import {buildPrivateIdentifierInventory} from '../src/agent-store/checks/identifiers.js'

const forbidden = async () => {throw new Error('Copied UOA identity read')}
const prisma = {organization:{findUnique:async()=>({externalOrgId:'upstream-org',name:'STALE ORGANISATION'})},
  organizationMember:{findMany:forbidden},team:{findMany:forbidden},project:{findMany:async()=>[]},
  channel:{findMany:async()=>[]},agent:{findMany:async()=>[]},agentMailbox:{findMany:async()=>[]},
  mailboxConnection:{findMany:async()=>[]},commsEndpoint:{findMany:async()=>[]}}
const input = {organizationId:'local-org',sourceAgentId:'source-agent'}

test('a bound private-identifier scan requires original live publisher identity',async()=>{
  await assert.rejects(buildPrivateIdentifierInventory(prisma as never,input,{
    readOrganizationHostLabel:forbidden}),/UOA_PRIVATE_IDENTIFIER_IDENTITY_REQUIRED/)
})

test('a bound scan uses only canonical identity returned for its exact source scope',async()=>{
  const inventory=await buildPrivateIdentifierInventory(prisma as never,input,{
    readOrganizationHostLabel:forbidden,readCanonicalIdentity:async scope=>{
      assert.deepEqual(scope,{...input,externalOrgId:'upstream-org'})
      return {organizationName:'Canonical Organisation',teamNames:['Canonical Team'],organizationHostLabel:'canonical',
        members:[{displayName:'Canonical Person',email:'canonical@example.test'}]}
    }})
  const text=inventory.entries.map(entry=>entry.text).join(' ')
  assert.match(text,/Canonical Person/)
  assert.match(text,/canonical@example.test/)
  assert.doesNotMatch(text,/STALE/)
})

test('authority transport failure refuses the scan rather than substituting local identifiers',async()=>{
  await assert.rejects(buildPrivateIdentifierInventory(prisma as never,input,{
    readOrganizationHostLabel:forbidden,readCanonicalIdentity:async()=>{throw new Error('authority unavailable')},
  }),/authority unavailable/)
})
