#!/usr/bin/env node
// Owner-run fleet administration; no provider sessions, installs, or server restarts.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { hostname } from 'node:os';

const machines = {
  Maxis: {
    id: '1de35965-79cc-425f-af08-0e7b70d7b0b7',
    url: 'https://prod-13fc6795847f0577.t3coderelay.com',
    windows: true,
    base: 'C:\\Users\\ondre\\.t3',
  },
  Minis: {
    id: 'eb999823-c6c5-421a-9f37-1f940b56989a',
    url: 'https://prod-032b3f39364eb385.t3coderelay.com',
    windows: true,
    base: 'C:\\Users\\ondre\\.t3',
    ssh: 'ondre@Minis.local',
  },
  Mac: {
    id: '7a17a427-2e71-4c52-871f-57b8dcaf2f4b',
    url: 'https://prod-a7f90f4b502a9e78.t3coderelay.com',
    base: '/Users/dictator/.t3',
    ssh: 'dictator@dictator.local',
  },
};
const psQuote = (value) => `'${String(value).replaceAll("'", "''")}'`;
function run(machine, script, python = false) {
  const options = { encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024,
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] };
  try {
    if (python) {
      return execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5',
        machine.ssh, 'python3 -'], { ...options, input: script }).trim();
    }
    const encoded = Buffer.from("$ProgressPreference='SilentlyContinue'; " + script, 'utf16le').toString('base64');
    const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded];
    return machine.ssh
      ? execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5',
        machine.ssh, 'powershell', ...args], options).trim()
      : execFileSync('powershell', args, options).trim();
  } catch (error) {
    // Child error objects include arguments and captured credentials. Never print them.
    throw new Error(`Operation failed on ${machine.ssh ?? 'Maxis'} (exit ${error.status ?? 'timeout'}).`);
  }
}
function cli(machine, args) {
  const executable = `${machine.base}/runtime/versions/0.1.7/${machine.windows ? 't3.exe' : 't3'}`;
  if (machine.windows) {
    return run(machine, `& ${psQuote(executable)} ${args.map(psQuote).join(' ')}; if ($LASTEXITCODE) { exit $LASTEXITCODE }`);
  }
  return run(machine, `import subprocess\np = subprocess.run(${JSON.stringify([executable, ...args])}, capture_output=True, text=True, timeout=45)\nif p.returncode: raise SystemExit(p.returncode)\nprint(p.stdout, end='')\n`, true);
}
function inspect(name) {
  const machine = machines[name];
  const links = JSON.parse(cli(machine, ['environment', 'list', '--base-dir', machine.base, '--json']));
  const gate = machine.windows
    ? run(machine, `(Get-Content -LiteralPath ${psQuote(machine.base + '/userdata/settings.json')} -Raw | ConvertFrom-Json).linkedEnvironmentsEnabled | ConvertTo-Json`)
    : run(machine, `import json,pathlib\nprint(json.dumps(json.loads(pathlib.Path(${JSON.stringify(machine.base + '/userdata/settings.json')}).read_text()).get('linkedEnvironmentsEnabled',False)))`, true);
  return { machine: name, environmentId: machine.id, url: machine.url,
    linkedEnvironmentsEnabled: JSON.parse(gate), links };
}
function link(source, target, preserveTunnel) {
  const from = machines[source];
  const to = machines[target];
  const existing = inspect(source).links.find((entry) => entry.environmentId === to.id);
  if (existing?.urls.includes(to.url)) return { source, target, result: 'already configured' };
  if (existing && !preserveTunnel) return { source, target, result: 'existing link preserved; explicit migration required' };
  const pair = JSON.parse(cli(to, ['auth', 'pairing', 'create', '--base-dir', to.base,
    '--scope', 'orchestration:read', '--scope', 'orchestration:operate', '--ttl', '5m',
    '--label', `Fleet link ${source} to ${target}`, '--json']));
  const args = ['environment', 'link', to.url, '--base-dir', from.base,
    '--pairing-code', pair.credential, '--access', existing?.access ?? 'approval-required'];
  for (const url of existing?.urls ?? []) args.push('--url', url);
  cli(from, args);
  return { source, target, result: 'linked', access: existing?.access ?? 'approval-required' };
}

// Enter each SOURCE's live MCP endpoint, which forwards through its managed link.
// OAuth pairing is supported by T3; only this proof's exact session is revoked.
async function proof(name) {
  const machine = machines[name];
  const label = 'Fleet read proof ' + crypto.randomUUID();
  const pair = JSON.parse(cli(machine, ['auth', 'pairing', 'create', '--base-dir',
    machine.base, '--scope', 'orchestration:read', '--ttl', '5m', '--label', label, '--json']));
  const redirectUri = 'http://127.0.0.1/t3-fleet-proof';
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomUUID();
  let session;
  let authToken;
  async function request(path, body, form = false, extraHeaders = {}, method = 'POST') {
    const response = await fetch(machine.url + path, {
      method, signal: AbortSignal.timeout(25000),
      headers: { Accept: 'application/json, text/event-stream',
        ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}),
        ...(authToken ? { Authorization: 'Bearer ' + authToken } : {}), ...extraHeaders },
      ...(body ? { body: form ? new URLSearchParams(body) : JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(name + ' ' + path + ': HTTP ' + response.status);
    const text = await response.text();
    const json = response.headers.get('content-type')?.includes('text/event-stream')
      ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('')
      : text;
    return { response, data: json ? JSON.parse(json) : null };
  }
  async function open() {
    const result = await request('/mcp', { jsonrpc: '2.0', id: 0, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {},
        clientInfo: { name: 'fleet-proof', version: '1' } } });
    session = result.response.headers.get('mcp-session-id');
    if (!session) throw new Error(name + ': no MCP session');
    await request('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' },
      false, { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' });
  }
  async function call(tool, args) {
    const { data } = await request('/mcp', { jsonrpc: '2.0', id: 2,
      method: 'tools/call', params: { name: tool, arguments: args } },
      false, { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' });
    if (data.error || data.result?.isError) {
      const message = data.error?.message ?? data.result?.content?.find((item) => item.type === 'text')?.text;
      throw new Error(name + ' ' + tool + ': ' + message);
    }
    return data.result.structuredContent;
  }
  try {
    const { data: registered } = await request('/oauth/mcp/register',
      { client_name: label, redirect_uris: [redirectUri] });
    const { data: decision } = await request('/oauth/mcp/decision', {
      authorization: { response_type: 'code', client_id: registered.client_id,
        redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256',
        state, resource: machine.url + '/mcp' },
      decision: { _tag: 'pairing-code', access: 'read-only', code: pair.credential },
    });
    const redirect = new URL(decision.redirectTo);
    if (redirect.searchParams.get('state') !== state || !redirect.searchParams.has('code')) {
      throw new Error(name + ': pairing not approved');
    }
    const { data: issued } = await request('/oauth/mcp/token', {
      grant_type: 'authorization_code', code: redirect.searchParams.get('code'),
      redirect_uri: redirectUri, client_id: registered.client_id, code_verifier: verifier,
      resource: machine.url + '/mcp',
    }, true);
    authToken = issued.access_token;
    await open();
    const results = [];
    for (const [target, to] of Object.entries(machines)) {
      if (target === name) continue;
      const descriptorResponse = await fetch(to.url + '/.well-known/t3/environment',
        { signal: AbortSignal.timeout(15000) });
      if (!descriptorResponse.ok) throw new Error(target + ': descriptor unavailable');
      const descriptor = await descriptorResponse.json();
      const environment = await call('t3_environment_read', { environmentId: to.id });
      const projects = await call('t3_project_list', { environmentId: to.id, limit: 100 });
      if (descriptor.environmentId !== to.id || environment.environmentId !== to.id) {
        throw new Error(name + ' to ' + target + ': identity mismatch');
      }
      results.push({ source: name, target, descriptorId: descriptor.environmentId,
        readId: environment.environmentId, serverVersion: environment.serverVersion,
        projectCount: projects.projects.length,
        nessieProjectId: projects.projects.find((p) => p.title.toLowerCase() === 'nessie')?.id,
        nextCursor: projects.nextCursor, verified: true });
    }
    // Close only this proof's client transport, then authenticate again and repeat
    // both reads for each edge. Existing server/relay/peer transports stay running.
    await request('/mcp', null, false,
      { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' }, 'DELETE');
    session = undefined;
    await open();
    for (const result of results) {
      const to = machines[result.target];
      const environment = await call('t3_environment_read', { environmentId: to.id });
      const projects = await call('t3_project_list', { environmentId: to.id, limit: 100 });
      result.verifiedAfterClientReconnect = environment.environmentId === to.id && Array.isArray(projects.projects);
      if (!result.verifiedAfterClientReconnect) throw new Error('Reconnect proof failed');
    }
    return results;
  } finally {
    try {
      if (session && authToken) await request('/mcp', null, false,
        { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' }, 'DELETE');
    } finally {
      const listArgs = ['auth', 'session', 'list', '--base-dir', machine.base, '--json'];
      const sessions = JSON.parse(cli(machine, listArgs));
      for (const own of sessions.filter((item) => item.client?.label === label)) {
        cli(machine, ['auth', 'session', 'revoke', own.sessionId, '--base-dir', machine.base]);
      }
      if (JSON.parse(cli(machine, listArgs)).some((item) => item.client?.label === label)) {
        throw new Error(name + ': proof session revocation failed');
      }
    }
  }
}

const [operation = 'inspect', source, target, migration] = process.argv.slice(2);
try {
  if (hostname().split('.')[0].toLowerCase() !== 'maxis') {
    throw new Error('Run this owner-operated helper on Maxis.');
  }
  if (source && !Object.hasOwn(machines, source)) throw new Error('Unknown source machine.');
  let result;
  if (operation === 'inspect') result = Object.keys(machines).map(inspect);
  else if (operation === 'link' && machines[source] && machines[target] && source !== target) {
    result = link(source, target, migration === '--preserve-existing-urls');
  } else if (operation === 'proof') {
    result = [];
    for (const name of source ? [source] : Object.keys(machines)) result.push(...await proof(name));
  }
  else throw new Error('Usage: inspect | proof [Maxis|Minis|Mac] | link <source> <target> [--preserve-existing-urls]');
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
