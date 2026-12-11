import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { LearningTokenTypes, verifyLearningToken } from '@remember-ninja/learning'
import { MEMORY_PAIRING_PROBE } from '../src/remember/client.js'
import { loadRememberConnection } from '../src/remember/connection.js'
import { rememberRequestHash } from '../src/remember/hash.js'
import { checkRememberPairing } from '../src/remember/pairing-check.js'

const settings = {
  NESSIE_API_PUBLIC_URL: 'https://nessie.test', NESSIE_REMEMBER_URL: 'https://127.0.0.1',
  NESSIE_REMEMBER_SECRET: 'fixture-secret-for-signed-local-learning-requests', NESSIE_REMEMBER_LOCAL_PIPE: 'transport',
}

test('local pipe settings fail closed outside explicit Windows development pairing', () => {
  assert.equal(loadRememberConnection({ NESSIE_REMEMBER_LOCAL_PIPE: 'transport' }), null)
  for (const NODE_ENV of [undefined, 'test', 'production']) {
    assert.throws(() => loadRememberConnection({ ...settings, NODE_ENV }), /NESSIE_REMEMBER_LOCAL_PIPE/)
  }
  for (const override of [{ NESSIE_REMEMBER_LOCAL_PIPE: '../other' }, { NESSIE_API_PUBLIC_URL: 'http://localhost' },
    { NESSIE_REMEMBER_URL: 'http://127.0.0.1' }]) {
    assert.throws(() => loadRememberConnection({ ...settings, ...override, NODE_ENV: 'development' }), /NESSIE_REMEMBER_LOCAL_PIPE/)
  }
  assert.throws(() => loadRememberConnection({ ...settings, NODE_ENV: 'development' }), /NESSIE_REMEMBER_LOCAL_(CA_FILE|PIPE)/)
})

const relay = fileURLToPath(new URL('../../../scripts/remember-local-pipe.ps1', import.meta.url))
const cli = fileURLToPath(new URL('../src/remember/pairing-check-cli.ts', import.meta.url))
// A fresh server certificate and private key for this invocation. No system trust-store changes.
const certScript = `
$ErrorActionPreference = 'Stop'
$rsa = [Security.Cryptography.RSA]::Create(2048)
$cert = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Remember fixture', $rsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
$san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddIpAddress([Net.IPAddress]::Loopback)
$cert.CertificateExtensions.Add($san.Build())
$signed = $cert.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1), [DateTimeOffset]::UtcNow.AddDays(1))
[IO.File]::WriteAllText((Join-Path $env:REMEMBER_FIXTURE_DIR 'ca.pem'), $signed.ExportCertificatePem())
[IO.File]::WriteAllBytes((Join-Path $env:REMEMBER_FIXTURE_DIR 'server.pfx'), $signed.Export('Pfx'))
`

test('Windows operator relay carries signed health POSTs and preserves peer and redirect checks',
  { skip: process.platform !== 'win32', timeout: 45_000 }, async (t) => {
    const parent = resolve('.artifacts')
    await mkdir(parent, { recursive: true })
    const dir = await mkdtemp(join(parent, 'remember-pipe-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const childEnv = { ...process.env, REMEMBER_FIXTURE_DIR: dir }
    execFileSync('pwsh', ['-NoProfile', '-Command', certScript], { env: childEnv, windowsHide: true })
    const ca = join(dir, 'ca.pem')
    let status = 200
    let validPosts = 0
    const server = createServer({ pfx: await readFile(join(dir, 'server.pfx')) }, async (req, res) => {
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/v1/learning/health')
      assert.equal(req.headers.host, new URL(env.NESSIE_REMEMBER_URL).host)
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const claims = verifyLearningToken(connection.key, req.headers['x-nessie-memory-context'], {
        audience: connection.origin, issuer: connection.nessieIssuer,
        maxLifetimeSeconds: 60, type: LearningTokenTypes.context,
      })
      assert.equal(claims.sub, MEMORY_PAIRING_PROBE)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      assert.equal((claims.binding as { bodyHash: string }).bodyHash, rememberRequestHash({ body, endpoint: 'health' }))
      validPosts++
      res.writeHead(status, { 'content-type': 'application/json', ...(status === 307 ? { location: '/elsewhere' } : {}) })
      res.end(JSON.stringify(status === 403 ? { error: { code: 'learning_source_denied' } }
        : { data: { acknowledged: true }, status: 'success' }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise<void>((done) => server.close(() => done())))
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const env = { ...settings, NODE_ENV: 'development', NESSIE_REMEMBER_URL: `https://127.0.0.1:${address.port}`,
      NESSIE_REMEMBER_LOCAL_CA_FILE: ca, NESSIE_REMEMBER_LOCAL_PIPE: randomUUID() }
    const connection = loadRememberConnection(env)!
    const child = spawn('pwsh', ['-NoProfile', '-File', relay], { env: { ...process.env, ...env }, windowsHide: true })
    const exited = once(child, 'exit')
    t.after(async () => { child.kill(); await exited })
    await Promise.race([once(child.stdout, 'data').then(([output]) => assert.match(String(output), /Remember pipe ready/)),
      exited.then(() => { throw new Error('Local pipe relay stopped before readiness') })])
    const relayEnv = { ...process.env, ...env }
    const acl = execFileSync('pwsh', ['-NoProfile', '-Command', `
$ErrorActionPreference = 'Stop'
$pipe = [IO.Pipes.NamedPipeClientStream]::new('.', "nessie-remember-$env:NESSIE_REMEMBER_LOCAL_PIPE",
    [IO.Pipes.PipeAccessRights]'ReadWrite,ReadPermissions', 'None', 'Anonymous', 'None')
try {
    $pipe.Connect(1000)
    $acl = [IO.Pipes.PipesAclExtensions]::GetAccessControl($pipe)
    $sid = [Security.Principal.SecurityIdentifier]
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $rules = $acl.GetAccessRules($true, $true, $sid)
    if (!$acl.AreAccessRulesProtected -or $acl.GetOwner($sid) -ne $owner -or $rules.Count -ne 2 -or
        !($rules | Where-Object { $_.IdentityReference -eq $owner -and $_.AccessControlType -eq 'Allow' }) -or
        !($rules | Where-Object { $_.IdentityReference.Value -eq 'S-1-5-2' -and $_.AccessControlType -eq 'Deny' })) {
        throw 'Unexpected pipe permissions.'
    }
    'owner-only'
} finally { $pipe.Dispose() }
`], { env: relayEnv, windowsHide: true, encoding: 'utf8' })
    assert.equal(acl.trim(), 'owner-only')
    await assert.rejects(promisify(execFile)('pwsh', ['-NoProfile', '-File', relay],
      { env: relayEnv, windowsHide: true, timeout: 5000 }), (error: { code?: unknown }) => error.code === 1)
    const result = await promisify(execFile)(process.execPath, ['--import', 'tsx', cli], { env: relayEnv, windowsHide: true })
    assert.equal(result.stdout.trim(), `memory service: paired with ${connection.origin}`)
    status = 403
    assert.equal((await checkRememberPairing(env)).state, 'refused')
    status = 307
    assert.equal((await checkRememberPairing(env)).state, 'unavailable')
    assert.equal(validPosts, 3)
    status = 200
    for (const override of [
      { NESSIE_REMEMBER_URL: `https://wrong-peer.test:${address.port}` },
      { NESSIE_REMEMBER_LOCAL_PIPE: randomUUID() },
      { NESSIE_REMEMBER_LOCAL_PIPE: undefined, NESSIE_REMEMBER_LOCAL_CA_FILE: undefined },
    ]) {
      assert.equal((await checkRememberPairing({ ...env, ...override })).state, 'unavailable')
    }
    // Replace only the client's configured trust anchor. The listening server still has its original certificate.
    execFileSync('pwsh', ['-NoProfile', '-Command', certScript], { env: childEnv, windowsHide: true })
    assert.equal((await checkRememberPairing(env)).state, 'unavailable')
    assert.equal(validPosts, 3, 'failed TLS, absent pipe and public loopback policy send no delegation')
  })
