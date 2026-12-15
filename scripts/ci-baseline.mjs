// Trusted main-branch baseline discovery for GitHub Actions and Forgejo Actions (Build1).
//
// GitHub Actions exposes `/repos/{owner}/{repo}/actions/workflows/{workflow}/runs` via `gh`.
// Forgejo 15 does not implement that route (returns 404); instead it exposes
// `GET ${GITHUB_API_URL}/repos/{owner}/{repo}/actions/runs` filtered by `ref`,
// `workflow_id`, `event`, and `status`, using `Authorization: token <GITHUB_TOKEN>`.
import { execFileSync } from 'node:child_process';

const COMMIT = /^[a-f0-9]{40}$/;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const GITHUB_HOSTS = new Set(['github.com', 'api.github.com']);
const FORGEJO_PAGE_LIMIT = 50;
const FORGEJO_MAX_PAGES = 2;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

// Forgejo keeps artifacts for `retention-days - 1` days (docs/standards/forgejo.md).
// publish-images.yml sets `retention-days: 3`, leaving a 48-hour unexpired window.
export const DEFAULT_FORGEJO_IMAGE_MAX_AGE_HOURS = 48;

function hostnameOf(url) {
  if (!url) return '';
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function resolveActionsHost(env = process.env) {
  const apiUrl = String(env.GITHUB_API_URL ?? '').trim().replace(/\/+$/, '');
  const serverUrl = String(env.GITHUB_SERVER_URL ?? '').trim().replace(/\/+$/, '');
  const apiHost = hostnameOf(apiUrl);
  const serverHost = hostnameOf(serverUrl);
  const token = String(env.GH_TOKEN || env.GITHUB_TOKEN || env.FORGEJO_TOKEN || '').trim();

  const githubByApi = !apiUrl || GITHUB_HOSTS.has(apiHost);
  const githubByServer = !serverUrl || GITHUB_HOSTS.has(serverHost);
  if (githubByApi && githubByServer) {
    return {
      provider: 'github',
      apiBase: apiUrl || 'https://api.github.com',
      token,
    };
  }

  const apiBase = apiHost ? apiUrl : (serverHost ? `${serverUrl}/api/v1` : '');
  return {
    provider: 'forgejo',
    apiBase,
    token,
  };
}

export function verifiedBase(runs, { workflow, repository, head, isAncestor }) {
  return (Array.isArray(runs) ? runs : []).filter((run) => run?.conclusion === 'success'
    && run.event === 'push'
    && run.head_branch === 'main'
    && run.path === `.github/workflows/${workflow}`
    && run.head_repository?.full_name?.toLowerCase() === repository.toLowerCase()
    && COMMIT.test(run.head_sha ?? '') && run.head_sha !== head)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find((run) => isAncestor(run.head_sha));
}

export function isTrustedForgejoMainRun(run, { workflow, repository, head } = {}) {
  if (!run || typeof run !== 'object') return false;
  const id = Number(run.id);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  if (run.status !== 'success') return false;
  if (run.event !== 'push') return false;
  if (run.trigger_event && run.trigger_event !== 'push') return false;
  if (run.prettyref !== 'main') return false;
  if (run.ref && run.ref !== 'refs/heads/main') return false;
  if (run.workflow_id !== workflow) return false;
  if (run.repository?.full_name?.toLowerCase() !== String(repository ?? '').toLowerCase()) return false;
  if (run.is_fork_pull_request || run.need_approval) return false;
  if (run.workflow_source_commit && run.workflow_source_commit !== run.commit_sha) return false;
  if (!COMMIT.test(run.commit_sha ?? '')) return false;
  if (head && run.commit_sha === head) return false;
  return true;
}

export function forgejoRunTimestampMs(run) {
  const value = run?.stopped || run?.updated || run?.created || '';
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function verifiedForgejoBase(runs, { workflow, repository, head, isAncestor }) {
  return (Array.isArray(runs) ? runs : [])
    .filter((run) => isTrustedForgejoMainRun(run, { workflow, repository, head }))
    .sort((a, b) => {
      const timeDiff = (forgejoRunTimestampMs(b) || 0) - (forgejoRunTimestampMs(a) || 0);
      if (timeDiff !== 0) return timeDiff;
      return Number(b.id) - Number(a.id);
    })
    .find((run) => isAncestor(run.commit_sha));
}

export async function fetchForgejoJson(apiBase, path, token, {
  fetchImpl = fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
} = {}) {
  if (!apiBase || !token) {
    throw new Error('Forgejo API base URL and token are required');
  }
  const response = await fetchImpl(`${apiBase.replace(/\/+$/, '')}${path}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `token ${token}`,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const error = new Error(`Forgejo API ${path} returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export async function resolveForgejoMainBase({
  apiBase,
  token,
  repository,
  workflow,
  head,
  isAncestor,
  fetchImpl = fetch,
  maxPages = FORGEJO_MAX_PAGES,
}) {
  if (!apiBase || !token || !REPOSITORY.test(repository ?? '') || !workflow || !COMMIT.test(head ?? '')) {
    return { base: null, ref: null };
  }
  for (let page = 1; page <= maxPages; page += 1) {
    const query = new URLSearchParams({
      ref: 'refs/heads/main',
      workflow_id: workflow,
      event: 'push',
      status: 'success',
      limit: String(FORGEJO_PAGE_LIMIT),
      page: String(page),
    });
    const body = await fetchForgejoJson(
      apiBase,
      `/repos/${repository}/actions/runs?${query.toString()}`,
      token,
      { fetchImpl },
    );
    const entries = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
    const run = verifiedForgejoBase(entries, { workflow, repository, head, isAncestor });
    if (run) {
      return {
        base: run.commit_sha,
        ref: `verified main run ${run.id}`,
        runId: run.id,
        run,
      };
    }
    if (entries.length < FORGEJO_PAGE_LIMIT) break;
  }
  return { base: null, ref: null };
}

export async function verifyForgejoBaselineRun({
  apiBase,
  token,
  repository,
  workflow,
  runId,
  base,
  maxAgeMs = DEFAULT_FORGEJO_IMAGE_MAX_AGE_HOURS * 3_600_000,
  now = Date.now(),
  fetchImpl = fetch,
}) {
  if (!apiBase || !token) {
    return { ok: false, reason: 'unavailable', message: 'Forgejo API credentials unavailable' };
  }
  let run;
  try {
    run = await fetchForgejoJson(apiBase, `/repos/${repository}/actions/runs/${runId}`, token, { fetchImpl });
  } catch (error) {
    if (error?.status === 404) {
      return { ok: false, reason: 'missing', message: `Baseline run ${runId} not found on Forgejo` };
    }
    return { ok: false, reason: 'unavailable', message: error instanceof Error ? error.message : String(error) };
  }
  if (!isTrustedForgejoMainRun(run, { workflow, repository })
    || String(run.id) !== String(runId)
    || run.commit_sha !== base) {
    return {
      ok: false,
      reason: 'untrusted',
      message: `Baseline run ${runId} does not match trusted main workflow ${workflow} at ${base}`,
    };
  }
  const completedMs = forgejoRunTimestampMs(run);
  if (!Number.isFinite(completedMs) || (now - completedMs) > maxAgeMs) {
    return {
      ok: false,
      reason: 'expired',
      message: `Baseline run ${runId} is outside the ${Math.round(maxAgeMs / 3_600_000)}h unexpired window`,
    };
  }
  return { ok: true, run };
}

export async function resolveMainBase({
  env = process.env,
  head,
  isAncestor,
  gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }),
  fetchImpl = fetch,
  onError = (message) => process.stderr.write(`${message}\n`),
}) {
  const repository = env.GITHUB_REPOSITORY;
  const workflow = env.CI_SCOPE_WORKFLOW || 'ci.yml';
  const host = resolveActionsHost(env);
  if (!repository || !host.token) return { base: null, ref: null };

  if (host.provider === 'forgejo') {
    if (!host.apiBase) return { base: null, ref: null };
    try {
      return await resolveForgejoMainBase({
        apiBase: host.apiBase,
        token: host.token,
        repository,
        workflow,
        head,
        isAncestor,
        fetchImpl,
      });
    } catch (error) {
      onError(`CI scope: Forgejo main baseline lookup failed (${error instanceof Error ? error.message : String(error)})`);
      return { base: null, ref: null };
    }
  }

  try {
    const response = gh(['api',
      `repos/${repository}/actions/workflows/${workflow}/runs?branch=main&event=push&status=success&per_page=100`,
    ]);
    const run = verifiedBase(JSON.parse(response).workflow_runs, {
      workflow,
      repository,
      head,
      isAncestor,
    });
    return run
      ? { base: run.head_sha, ref: `verified main run ${run.id}`, runId: run.id }
      : { base: null, ref: null };
  } catch (error) {
    onError(`CI scope: GitHub main baseline lookup failed (${error instanceof Error ? error.message : String(error)})`);
    return { base: null, ref: null };
  }
}
