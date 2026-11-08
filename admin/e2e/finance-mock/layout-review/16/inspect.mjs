import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107';
const revision = '28ae7f94a73a8b2800e1033e348d0b7837ee99d8';
const out = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/layout-review/16-payments-credits-refunds';
fs.mkdirSync(out, { recursive: true });
const read = file => execFileSync('git', ['-C', root, 'show', `${revision}:${file}`], { encoding: 'utf8', maxBuffer: 40e6 });
const assignments = JSON.parse(read('docs/testing/finance-mock/completeness-20261107/layout/assignments.json'));
const ids = assignments.groups.find(group => group.id === '16').ids;
const summary = [];
for (const device of ['desktop', 'mobile']) {
  const data = JSON.parse(read(`admin/src/components/features/finance/data/${device}.json`));
  for (const id of ids) {
    summary.push(`\n## ${device} ${id}`);
    const walk = (nodes, depth = 0) => {
      for (const node of nodes) {
        if (node.pane?.side === 'right') continue;
        const p = node.props ?? {};
        const props = Object.fromEntries(Object.entries(p).filter(([key]) => !['src', 'gap', 'wrap', 'align', 'size', 'steps'].includes(key)));
        summary.push(`${' '.repeat(depth)}${node.id} ${node.component} ${JSON.stringify(props)}${node.visibility ? ' VISIBLE ' + JSON.stringify(node.visibility) : ''}${node.interaction ? ' -> ' + JSON.stringify(node.interaction) : ''}`);
        walk(node.children ?? [], depth + 1);
      }
    };
    const screen = data[`${device === 'mobile' ? 'm_' : ''}${id}`];
    walk(screen.context);
    walk(screen.content);
  }
}
fs.writeFileSync(path.join(out, 'authored-nodes.txt'), summary.join('\n'));
const evidence = {};
for (const mode of ['before', 'after']) {
  const dir = `D:/BuildArtifacts/nessie/finance-completeness-20261107/layout/${mode}`;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  evidence[mode] = Object.fromEntries(ids.map(id => [id, files.filter(file => file.startsWith(`${id}-`))]));
  for (const name of ['results.json', 'results.partial.json']) {
    const f = path.join(dir, name);
    if (fs.existsSync(f)) {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      console.log(mode, name, JSON.stringify(d).slice(0, 1000));
    }
  }
}
fs.writeFileSync(path.join(out, 'available-evidence.json'), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
if (process.argv.includes('--sheets')) {
  const require = createRequire(`${root}/api/package.json`);
  const sharp = require('sharp');
  for (const width of [1280, 390]) {
    const perSheet = width === 1280 ? 2 : 4;
    for (let i = 0; i < ids.length; i += perSheet) {
      const group = ids.slice(i, i + perSheet);
      const imgs = [];
      let top = 0;
      let left = 0;
      let height = 0;
      for (const id of group) {
        const f = `D:/BuildArtifacts/nessie/finance-shared-help-20261107/after/${id}-${width}.png`;
        const meta = await sharp(f).metadata();
        const label = Buffer.from(`<svg width="${width}" height="30"><rect width="100%" height="100%" fill="white"/><text x="8" y="21" fill="black" font-size="18">${id} · ${width} · 27f06782</text></svg>`);
        imgs.push({ input: label, top, left });
        imgs.push({ input: f, top: top + 30, left });
        if (width === 1280) top += meta.height + 30;
        else { left += width; height = Math.max(height, meta.height + 30); }
      }
      const f = path.join(out, `prior-${width}-${String(i / perSheet + 1).padStart(2, '0')}.png`);
      await sharp({ create: { width: width === 1280 ? width : width * group.length, height: width === 1280 ? top : height, channels: 3, background: 'white' } }).composite(imgs).png().toFile(f);
    }
  }
}
