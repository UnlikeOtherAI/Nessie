import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'
import { serveAdminCache } from './server.mjs'

// Loopback-only native fixture with stdin control. No production credentials.
const root = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const directory = resolve(root, 'server')
await mkdir(directory, { recursive: true })
await cp(resolve(process.env.NATIVE_ADMIN_CACHE_DIST), directory, { recursive: true })
const observer = `(() => {
  let sent = false;
  const check = () => {
    if (sent) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while (node = walker.nextNode()) {
      if (node.textContent !== 'CTO conversation 1' || !node.parentElement.getClientRects().length) continue;
      sent = true;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        fetch('/api/__native-cache-evidence', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
          usableAtMs:Date.now(),timeOrigin:performance.timeOrigin,usableMs:performance.now(),
          paints:performance.getEntriesByType('paint').map(e=>e.toJSON()),
          navigation:performance.getEntriesByType('navigation').map(e=>e.toJSON()),
          version:document.querySelector('meta[name="nessie-admin-release"]')?.content??null,
          controlled:Boolean(navigator.serviceWorker?.controller)
        })});
      }));
      break;
    }
  };
  addEventListener('DOMContentLoaded', () => {
    new MutationObserver(check).observe(document.body,{childList:true,subtree:true,attributes:true}); check();
  });
})();`
await writeFile(resolve(directory, 'native-cache-observer.js'), observer)
await writeFile(resolve(directory, 'index.html'), (await readFile(resolve(directory, 'index.html'), 'utf8'))
  .replace('</head>', '<script src="/native-cache-observer.js"></script></head>'))
const prepared = await writeNativeAdminBundle(directory)
const fixture = await serveAdminCache({ directory, port: Number(process.env.NESSIE_ADMIN_PORT ?? 5896),
  requireSignIn: true, evidence: async (sample) => {
    await writeFile(resolve(root, `native-${sample.usableAtMs}.json`), JSON.stringify({ sample,
      requests: fixture.requests.map((request) => ({ ...request })) }, null, 2))
    process.stdout.write(`${JSON.stringify({ event: 'usable', ...sample })}\n`)
  } })
process.stdout.write(`${JSON.stringify({ event: 'ready', origin: fixture.origin, ...prepared })}\n`)
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const command = JSON.parse(line)
    if (command.action === 'hold') { fixture.holdSession(); fixture.fixture().hold(true) }
    else if (command.action === 'release') { fixture.releaseSession(); fixture.fixture().release() }
    else if (command.action === 'offline') fixture.setOffline(command.value)
    else if (command.action === 'reset') fixture.resetRequests()
    else if (command.action === 'requests') process.stdout.write(`${JSON.stringify(fixture.requests)}\n`)
    else if (command.action === 'deploy') {
      await writeFile(resolve(directory, 'native-cache-release.txt'), String(command.version))
      process.stdout.write(`${JSON.stringify(await writeNativeAdminBundle(directory))}\n`)
    } else throw new Error('Unknown native fixture command')
    process.stdout.write(`${JSON.stringify({ action: command.action, ok: true })}\n`)
  } catch (error) { process.stdout.write(`${JSON.stringify({ error: String(error) })}\n`) }
}
await fixture.close()
