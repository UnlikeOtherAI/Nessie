#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const MAX_LINES = 1000;
// AGENTS.md is loaded into every agent session (Claude Code, Codex, Antigravity),
// so it stays under 200 lines / 16 KiB on branches (220 lines / 18 KiB on main).
// Route subsystem rules into docs/standards/ and .agents/skills/*/SKILL.md.
const BRANCH_LIMITS = new Map([['AGENTS.md', 200]]);
const MAIN_LIMITS = new Map([['AGENTS.md', 220]]);
const BRANCH_BYTE_LIMITS = new Map([['AGENTS.md', 16 * 1024]]);
const MAIN_BYTE_LIMITS = new Map([['AGENTS.md', 18 * 1024]]);
// Cap standards docs by bytes (not just lines) so unwrapped wall-of-text lines
// cannot bypass token budgets (~8.4k est. tokens at 32 KiB).
const STANDARDS_MAX_BYTES = 32 * 1024;
const ON_MAIN = process.env.GITHUB_REF_NAME === 'main';
const BASELINE_PATH = path.join(process.cwd(), '.markdown-doc-structure-baseline.json');

const LINK_CHECK_PREFIXES = [
  'docs/standards/',
  'docs/testing/focused-gates',
  'docs/design-system/',
  'docs/executor-protocol/',
  'docs/deployment/',
  'docs/navigation/',
  'docs/running-the-apps/',
  'docs/deployment-modes-and-auth-spec/',
  'docs/agent-tool-capabilities/',
  '.agents/skills/',
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function getTrackedMarkdownFiles() {
  const cached = execFileSync('git', ['ls-files', '--cached', '--', '*.md'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const deleted = new Set(
    execFileSync('git', ['ls-files', '--deleted', '--', '*.md'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  );
  return cached
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !deleted.has(line));
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    return [];
  }

  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

  if (Array.isArray(parsed)) {
    return parsed.filter((value) => typeof value === 'string');
  }

  const legacy = parsed.allowedOversizedMarkdown;
  if (Array.isArray(legacy)) {
    return legacy.filter((value) => typeof value === 'string');
  }

  return [];
}

function countLines(content) {
  if (content.length === 0) {
    return 0;
  }

  const lineBreaks = content.match(/\r?\n/g)?.length ?? 0;
  return content.endsWith('\n') ? lineBreaks : lineBreaks + 1;
}

function extractRelativeMarkdownLinks(filePath, content) {
  const stripped = content.replace(/```[\s\S]*?```/g, '');
  const links = [];
  for (const match of stripped.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const raw = match[1]?.trim();
    if (!raw || /^(https?:|mailto:|#|<)/i.test(raw)) {
      continue;
    }

    const target = raw.split('#')[0];
    if (!target || !target.toLowerCase().endsWith('.md')) {
      continue;
    }

    const absolute = path.resolve(path.dirname(filePath), target);
    const relative = path.relative(process.cwd(), absolute).replace(/\\/g, '/');
    if (!relative || relative.startsWith('..')) {
      continue;
    }

    links.push({ raw, absolute, relative });
  }
  return links;
}

function expectedOverviewPath(file) {
  const directory = path.dirname(file);
  const baseName = path.basename(file, '.md');
  return path.join(directory, baseName, 'overview.md').replace(/\\/g, '/');
}

function shouldCheckLinks(file) {
  return file === 'AGENTS.md' || LINK_CHECK_PREFIXES.some((prefix) => file.startsWith(prefix));
}

async function readFilesConcurrently(files, concurrency = 32) {
  const contents = new Map();
  let index = 0;
  async function worker() {
    while (index < files.length) {
      const file = files[index++];
      const content = await fsp.readFile(path.resolve(process.cwd(), file), 'utf8');
      contents.set(file, content);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  return contents;
}

async function main() {
  const markdownFiles = getTrackedMarkdownFiles();
  const markdownSet = new Set(markdownFiles);
  const baseline = new Set(loadBaseline());
  const contents = await readFilesConcurrently(markdownFiles);
  const violations = [];

  for (const file of markdownFiles) {
    const content = contents.get(file) ?? '';
    const lines = countLines(content);
    const bytes = Buffer.byteLength(content, 'utf8');
    const lineLimit = (ON_MAIN ? MAIN_LIMITS.get(file) : BRANCH_LIMITS.get(file)) ?? MAX_LINES;

    if (lines > lineLimit && !baseline.has(file)) {
      if (BRANCH_LIMITS.has(file) || MAIN_LIMITS.has(file)) {
        violations.push(
          `${file}: ${lines} lines (limit ${lineLimit}${ON_MAIN ? ' on main' : ' on a branch'}); route subsystem rules to docs/ and .agents/skills/*/SKILL.md`,
        );
      } else {
        const overviewPath = expectedOverviewPath(file);
        violations.push(
          `${file}: ${lines} lines (limit ${MAX_LINES}); split into ${overviewPath} plus chapter files`,
        );
      }
    }

    const byteLimit =
      (ON_MAIN ? MAIN_BYTE_LIMITS.get(file) : BRANCH_BYTE_LIMITS.get(file)) ??
      (file.startsWith('docs/standards/') ? STANDARDS_MAX_BYTES : null);

    if (byteLimit !== null && bytes > byteLimit && !baseline.has(file)) {
      violations.push(
        `${file}: ${bytes} bytes (limit ${byteLimit} bytes); tighten prose or split into ${expectedOverviewPath(file)} plus chapter files`,
      );
    }

    if (shouldCheckLinks(file)) {
      const filePath = path.resolve(process.cwd(), file);
      for (const link of extractRelativeMarkdownLinks(filePath, content)) {
        if (!markdownSet.has(link.relative) && !fs.existsSync(link.absolute)) {
          violations.push(`${file}: broken relative markdown link "${link.raw}" -> ${link.relative}`);
        }
      }
    }
  }

  const overviewFiles = markdownFiles.filter((file) => path.basename(file) === 'overview.md');

  for (const overviewFile of overviewFiles) {
    const overviewPath = path.resolve(process.cwd(), overviewFile);
    const content = contents.get(overviewFile) ?? '';
    const directory = path.dirname(overviewFile);
    const siblings = markdownFiles.filter(
      (file) => path.dirname(file) === directory && path.basename(file) !== 'overview.md',
    );

    const overviewLinks = new Set(
      extractRelativeMarkdownLinks(overviewPath, content).map((link) => link.relative),
    );

    if (!/table\s+of\s+contents/i.test(content)) {
      violations.push(`${overviewFile}: missing "Table of Contents" section`);
    }

    if (siblings.length === 0) {
      violations.push(`${overviewFile}: overview collection has no sibling chapter markdown files`);
    }

    for (const sibling of siblings) {
      const normalizedSibling = sibling.replace(/\\/g, '/');
      const sameDirectoryLink = [...overviewLinks].some(
        (link) =>
          link === normalizedSibling &&
          path.dirname(link) === path.dirname(overviewFile).replace(/\\/g, '/'),
      );

      if (!sameDirectoryLink) {
        violations.push(`${overviewFile}: missing chapter link for ${normalizedSibling}`);
      }
    }

    const conflict = `${directory}.md`.replace(/\\/g, '/');
    if (markdownSet.has(conflict)) {
      violations.push(`${overviewFile}: conflict with sibling collection file ${conflict}`);
    }
  }

  if (violations.length > 0) {
    const unique = [...new Set(violations)];
    console.error('Markdown structure lint failed:');
    for (const issue of unique) {
      console.error(` - ${issue}`);
    }
    fail(`\n${unique.length} markdown structure violation(s) detected.`);
  }

  console.log(`Markdown structure lint passed for ${markdownFiles.length} tracked markdown files.`);
}

await main();
