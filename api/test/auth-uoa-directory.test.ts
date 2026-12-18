import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test, { before, after } from 'node:test'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import type { PrismaClient, User } from '@prisma/client'
import { MeResponseSchema } from '@nessie/schemas'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import type { SessionTokenClaims } from '../src/auth/session.js'
import { buildMeResponse } from '../src/services/auth.js'

const userId = '00000000-0000-4000-8000-00000000000a'
const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
let identity = {organizationId:'upstream-org',teamId:'upstream-team',subject:'canonical-person',tokenVersion:2}
const claims = {sub:userId,org:organizationId,proj:projectId,team:teamId,iat:1700000000,exp:1700086400,
  providerId:'uoa',providerType:'uoa',roles:['owner'],sid:'session',uoaIdentity:identity} as SessionTokenClaims
const user = {id:userId,uoaSub:identity.subject,email:'stale@example.com',displayName:'Copied name',avatarUrl:'https://stale.test/avatar',
  pronouns:'copied',avatarAttachmentId:null,preferences:null,superAdmin:false} as User
const forbidden = () => {throw new Error('Local mirrored identity must not be read')}
const prisma = {organizationMember:{findMany:forbidden},projectMember:{findMany:forbidden},
  teamMember:{findMany:forbidden},team:{findMany:forbidden},
  // The team interface is Nessie's own setting, not identity: it may be read.
  guestSetup: { count: async () => 0 },
  teamSectionRule: { findMany: async () => [] },
  scopedSetting:{findMany:async () => []}} as unknown as PrismaClient
const config = {auth:{autoRedirectToSso:true},automaticMembership:{enabled:false},teamData:{enabled:false},
  mode:'hosted'} as
  Parameters<typeof buildMeResponse>[3]
const privateKeyPem = generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({
  format:'pem',type:'pkcs8'}).toString()
const settings = {authBaseUrl:'https://uoa.test',clientSecret:'test-secret',sourceDomain:'nessie.test',
  configUrl:'https://nessie.test/config',kid:'test',privateKeyPem}
const payload = {ok:true,self_identity:{subject:identity.subject,display_name:'Current person',
  email:'current@example.com',avatar_image_url:'https://uoa.test/avatar'},org:{org_id:identity.organizationId,
  org_role:'member',teams:[identity.teamId],team_roles:{[identity.teamId]:'member'},team_directory:[{orgId:identity.organizationId,
    teamId:identity.teamId,name:'Current team',orgName:'Current org',role:'admin'}],pending_invites:[]}}
let authority: Awaited<ReturnType<typeof createUoaAssuranceFixture>>
before(async () => {
  if (!process.env.DATABASE_URL) return
  authority = await createUoaAssuranceFixture(identity, settings)
  identity = authority.identity
  claims.uoaIdentity = authority.identity
})
after(async () => { await authority?.close() })
const depsFor = (value: unknown, status = 200) => authority.depsFor(value, status)
const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('signed-in profile and hierarchy come from current UOA, without reading local identity rows',async () => {
  const me = MeResponseSchema.parse(await buildMeResponse(prisma,user,claims,config,depsFor(payload)))
  assert.equal(me.user.email,'current@example.com')
  assert.equal(me.auth.uoaSubject, identity.subject)
  assert.notEqual(me.auth.uoaSubject, me.user.id)
  assert.equal(me.user.displayName,'Current person')
  assert.equal(me.user.avatarUrl,'https://uoa.test/avatar')
  assert.equal(me.user.avatarAttachmentId,undefined)
  assert.equal(me.user.pronouns,undefined)
  assert.equal(me.uoaTeams?.[0]?.role, 'admin')
  assert.equal(me.uoaTeams?.[0]?.label,'Current team')
  assert.deepEqual(me.memberships,[])
  assert.deepEqual(me.user.roleIds,['member'])
  assert.doesNotMatch(JSON.stringify(me),/Copied|stale|copied/)
})

databaseTest('a canonical unknown profile stays null and never borrows copied identity',async () => {
  const me = MeResponseSchema.parse(await buildMeResponse(prisma,user,claims,config,depsFor({...payload,
    self_identity:{subject:identity.subject,display_name:null,email:null,avatar_image_url:null}})))
  assert.equal(me.user.email,null)
  assert.equal(me.user.displayName,null)
  assert.equal(me.user.avatarUrl,undefined)
})

databaseTest('wrong self subject, missing profile and later authority outage fail closed',async () => {
  await assert.rejects(buildMeResponse(prisma,user,claims,config,depsFor({...payload,
    self_identity:{...payload.self_identity,subject:'different'}})),UoaOrgRequestRejectedError)
  await assert.rejects(buildMeResponse(prisma,user,claims,config,depsFor({...payload,self_identity:null})),
    UoaOrgRequestUnavailableError)
  await buildMeResponse(prisma,user,claims,config,depsFor(payload))
  await assert.rejects(buildMeResponse(prisma,user,claims,config,depsFor({},503)),UoaOrgRequestUnavailableError)
})

databaseTest('a UOA team mirrored by a family team lists as family; another organisation\'s namesake does not',async () => {
  const queries: unknown[] = []
  const familyPrisma = {...prisma, scopedSetting:{findMany:async (query: unknown) => {
    queries.push(query)
    return [{value:'family',team:{externalOrgId:identity.organizationId,externalTeamId:identity.teamId}},
      {value:'family',team:{externalOrgId:'another-org',externalTeamId:'other-team'}}]
  }}} as unknown as PrismaClient
  const me = MeResponseSchema.parse(await buildMeResponse(familyPrisma,user,claims,config,depsFor({...payload,
    org:{...payload.org,team_directory:[...payload.org.team_directory,
      {orgId:'third-org',teamId:identity.teamId,name:'Namesake',orgName:'Third org'}]}})))
  assert.deepEqual(me.uoaTeams?.map((team) => [team.organizationId,team.interface]),
    [[identity.organizationId,'family'],['third-org','work']])
  assert.ok(queries.some((query) => JSON.stringify(query).includes('"externalTeamId"')))
})
