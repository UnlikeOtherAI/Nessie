// Scans packages/mobile-ui and the Nessie mobile codebase to produce deterministic component
// metadata, content fingerprints, real production usages, complex-flow documentation, and git
// change history for the always-up-to-date HTML screenshot catalogue.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const FAMILIES = [
  { id: 'foundations', label: 'Foundations', summary: 'Theme scopes, typography, spacing, radius, elevation, icons' },
  { id: 'actions', label: 'Actions', summary: 'Buttons, button rows, links, icon buttons, FAB, menus' },
  { id: 'marks', label: 'Marks', summary: 'Status pills, badges, dots, chips, avatars, dividers' },
  { id: 'inputs', label: 'Inputs', summary: 'Form fields, text/rich editors, search, selects, tabs, dates' },
  { id: 'lists', label: 'Lists', summary: 'Sections, rows, choices, switches, data rows, calendar, trend chart' },
  { id: 'containers', label: 'Containers', summary: 'Cards, notices, disclosures, stats, progress, steps, timelines' },
  { id: 'states', label: 'States & paging', summary: 'Empty, error, spinner, skeleton, load more, pager, toast' },
  { id: 'screens', label: 'Screens & bars', summary: 'Screen frame, headers, top/tab/bottom bars, sheets, dialogs' },
  { id: 'conversation', label: 'Conversation', summary: 'Conversation rows, messages, reactions, dividers, composer' },
];

export const COMPLEX_FLOW_DOCS = {
  'example-chat-actions': {
    category: 'Chat & messaging',
    headline: 'Chat actions, threads, reactions and delivery states',
    usage:
      'Demonstrates the complete complex chat surface: selectable conversation rows with unread, running and ' +
      'failed badges; message rows combining rich text links, file attachments, reactions, reply thread summaries ' +
      'and message overflow actions; in-flight sending and offline failed-retry states; and a pinned composer with ' +
      'a staged attachment pill.',
    interactions: [
      'Select a conversation row to switch threads while preserving unread and running/failed status.',
      'Open message actions via NessieMoreButton or NessieMenu (Reply in thread, Copy, Pin, destructive Delete last).',
      'Toggle NessieReactionChip counts and open reply threads via NessieReplySummary with unread badges.',
      'Retry failed deliveries inline on NessieMessageRow and remove staged files on NessieComposer.',
    ],
    responsive:
      'Full-width transcript on phone (390 pt/dp); on tablet (820 pt/dp) bars and rows expand cleanly while ' +
      'the pinned composer keeps its readable measure centered in NessieBottomBar.',
  },
  'example-conversation': {
    category: 'Chat & messaging',
    headline: 'Live channel and direct-message transcript',
    usage:
      'Reference template for Channels, DMs, ticket comments and customer chat: bottom-anchored scroll region, ' +
      'explicit Earlier messages paging at the top, day and unread transcript dividers, agent-badged rows and ' +
      'a pinned composer that stays read-only while sending.',
    interactions: [
      'Press Earlier messages (NessieLoadMore) to load older history without infinite-scroll jumps.',
      'Inline NessieRichText links open in place inside message content slots.',
      'NessieComposer switches trailing Dictate to filled Send as soon as text is present and locks while busy.',
    ],
    responsive:
      'Uses NessieScreen(width: full, scrolls: false) so the transcript owns scrolling and keyboard dismissal ' +
      'across both phone and tablet.',
  },
  'example-overlay-states': {
    category: 'Overlays & previews',
    headline: 'Open sheets, searchable pickers, attachment previews and toasts',
    usage:
      'Documents the actual open visual states of Nessie overlays so reviewers can inspect every modal layout ' +
      'without tapping through triggers: form sheet with Save/Cancel, searchable owner picker, paginated PDF/image ' +
      'attachment preview and passing confirmation toast with Undo.',
    interactions: [
      'Form sheets confirm via one primary header action and dismiss cleanly with Cancel.',
      'Select sheets add search automatically once options exceed eight items.',
      'Attachment previews expose Previous/Next page controls and loading/retry states.',
      'Toasts auto-dismiss and carry at most one reversible Undo action.',
    ],
    responsive:
      'Sheet scaffolds constrain inner forms to readableWidth on tablet while remaining edge-to-edge on phone.',
  },
  'example-overlays': {
    category: 'Overlays & previews',
    headline: 'Overlay trigger taxonomy (sheets, dialogs, actions, toast)',
    usage:
      'Catalogues every sanctioned overlay entry point so screens never invent a custom modal: large preview ' +
      'sheet, form sheet, select sheet, action sheet, destructive confirmation dialog and toast.',
    interactions: [
      'Destructive confirmations name the act (“Delete client”) rather than generic “OK”.',
      'Action sheets group non-destructive choices and leave Cancel distinct.',
    ],
    responsive:
      'Grouped list centers at readableWidth on tablet and spans full phone width with 44 pt/dp row targets.',
  },
  'example-list': {
    category: 'Lists & paging',
    headline: 'Searchable, filterable list with swipe actions and Load more',
    usage:
      'Canonical pattern for Tickets, Projects and other browsable lists: lazy NessieList inside NessieLoadState, ' +
      'search field and filter chip strip at top, swipe actions mirrored by in-row/menu entry points, explicit ' +
      'NessieLoadMore footer and one bottom-trailing NessieFAB.',
    interactions: [
      'Filter live via NessieSearchField and horizontally scrolling NessieChipStrip.',
      'Swipe rows for quick Read/Archive with Undo toast; pull to refresh reloads page one.',
    ],
    responsive:
      'Full-width list rows keep consistent 16 pt/dp margins on phone and tablet; FAB stays pinned bottom-trailing.',
  },
  'example-table': {
    category: 'Lists & paging',
    headline: 'Structured records with segmented filter and explicit pager',
    usage:
      'Mobile counterpart of web DataTable pages: segmented status filter, NessieDataRow cards showing title, ' +
      'reference, right-aligned amount and tone pill, and NessiePager showing “Page X of Y”.',
    interactions: [
      'Switch views with NessieSegmentedControl and step deterministically via Previous / Next.',
    ],
    responsive:
      'Data rows keep tabular numbers aligned on narrow phones and widen cleanly on tablets without horizontal scroll.',
  },
  'example-detail': {
    category: 'Entity detail',
    headline: 'Entity detail with HTML preview, facts, timeline and bottom actions',
    usage:
      'Reference layout for Invoice, Ticket, Client and Computer detail screens: page header with status pills, ' +
      'actionable warning notice, bounded NessieHTMLPreview, grouped key-value facts, history timeline and ' +
      'pinned NessieBottomBar finishing actions.',
    interactions: [
      'Primary action sits first in NessieBottomBar; destructive Void lives in top-bar overflow behind confirm.',
    ],
    responsive:
      'Readable-width grouped screen centers comfortably on tablets so long prose and facts stay scannable.',
  },
  'example-form': {
    category: 'Forms & editing',
    headline: 'Create form with validation, rich text editor, selects and date picker',
    usage:
      'Standard create flow: NessieFormField wrappers carry required markers, helper text and inline errors; ' +
      'includes NessieRichTextEditor, NessieSelect, conditional NessieDateField and one primary bottom button.',
    interactions: [
      'Errors render directly below the offending control on submit; submit enters busy state until complete.',
    ],
    responsive:
      'Centers form fields at readableWidth on tablet while filling phone width with full touch targets.',
  },
  'example-settings': {
    category: 'Forms & editing',
    headline: 'Instant-save grouped settings with locked controls',
    usage:
      'Reference for Preferences and Team Settings: grouped NessieSections where switches, choices and selects ' +
      'save immediately and announce state via NessieSaveStatus, with locked organisation policies explained inline.',
    interactions: [
      'No Save button; NessieSaveStatus transitions Saving -> Saved. Destructive Leave sits alone at bottom.',
    ],
    responsive:
      'Grouped cards center on tablet and stack cleanly edge-to-edge on phone.',
  },
  'example-dashboard': {
    category: 'Overview & analytics',
    headline: 'Section home with stat grid, progress card, calendar grid and trend chart',
    usage:
      'Overview surface showing actionable counts in NessieStatGrid, in-flight job progress, shared ' +
      'NessieCalendarGrid availability lanes, NessieTrendChart with readable value rows and urgent links out.',
    interactions: [
      'Pull to refresh reloads metrics; calendar events are selectable; section header links to full lists.',
    ],
    responsive:
      'Two-column stat grid and charts scale smoothly between phone and tablet within readableWidth.',
  },
  'example-setup': {
    category: 'Onboarding & setup',
    headline: 'Guided multi-step setup flow',
    usage:
      'One decision per screen with NessieProgressBar, selectable NessieChoiceRows, NessieStepList status ' +
      'tracker and Continue/Back buttons pinned in NessieBottomBar.',
    interactions: [
      'Close icon in top bar always permits exiting; primary Continue advances the active step.',
    ],
    responsive:
      'Readable-width centered flow prevents stretched radio rows on tablet screens.',
  },
};

const readText = (absPath) => readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');

function walkFiles(baseDir, relDir = '') {
  const full = relDir ? join(baseDir, relDir) : baseDir;
  if (!existsSync(full)) return [];
  const results = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    const nextRel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) results.push(...walkFiles(baseDir, nextRel));
    else results.push(nextRel);
  }
  return results.sort();
}

function sha256(parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update('\0');
  return hash.digest('hex').slice(0, 16);
}

function findDeclaringFiles(files, testFn) {
  return files.filter(({ content }) => testFn(content)).map(({ rel }) => rel);
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWord(text, word) {
  if (!text.includes(word)) return false;
  return new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(word)}(?![A-Za-z0-9_])`).test(text);
}

function loadGalleryPages(pkgRoot) {
  const galleryPath = join(pkgRoot, 'ios/Sources/NessieUIGallery/Gallery.swift');
  const source = readText(galleryPath);
  const pages = [];
  const pattern = /NessieGalleryPage\(\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"([^)]*)\)\s*\{\s*(\w+)\(\)\s*\}/g;
  for (const match of source.matchAll(pattern)) {
    const [, id, title, summary, rest, viewName] = match;
    const kind = rest.includes('kind: .example') ? 'example' : 'components';
    pages.push({
      id,
      title,
      summary,
      kind,
      viewName,
      docs: COMPLEX_FLOW_DOCS[id] ?? null,
    });
  }
  return pages;
}

function scanProductionUsages(repoRoot, components) {
  const roots = [
    { platform: 'swift', dir: 'mobile/modules/nessie-chat/ios', ext: /\.swift$/ },
    { platform: 'compose', dir: 'mobile/modules/nessie-chat/android/src/main', ext: /\.kt$/ },
    { platform: 'reactNative', dir: 'mobile/modules/nessie-chat/android-ui', ext: /\.tsx?$/ },
  ];
  const corpora = roots.map(({ platform, dir, ext }) => {
    const files = walkFiles(repoRoot, dir)
      .filter((rel) => ext.test(rel))
      .map((rel) => ({ rel, content: readText(join(repoRoot, rel)) }));
    return { platform, files };
  });

  const usageMap = new Map();
  for (const comp of components) {
    const usedIn = { swift: [], compose: [], reactNative: [] };
    for (const { platform, files } of corpora) {
      const symbol = comp[platform];
      if (!symbol) continue;
      for (const file of files) {
        if (hasWord(file.content, symbol)) usedIn[platform].push(file.rel);
      }
    }
    usageMap.set(comp.swift, usedIn);
  }
  return usageMap;
}

function loadGitCommitsByFile(repoRoot) {
  const commitMap = new Map();
  try {
    // Bounded walk: inspects at most the last 400 commits (never the full repo history) and filters
    // paths in memory so it stays sub-second even on young directories.
    const output = execFileSync(
      'git',
      [
        'log',
        '-n',
        '400',
        '--name-only',
        '--date=short',
        '--format=COMMIT%x09%h%x09%ad%x09%an%x09%s',
      ],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
    let current = null;
    for (const line of output.split(/\r?\n/)) {
      if (line.startsWith('COMMIT\t')) {
        const [, hash, date, author, subject] = line.split('\t');
        current = { hash, date, author, subject };
      } else if (current && line.startsWith('packages/mobile-ui/')) {
        const file = line.trim().replace(/\\/g, '/');
        if (!commitMap.has(file)) commitMap.set(file, []);
        const list = commitMap.get(file);
        if (list.length < 12) list.push(current);
      }
    }
  } catch {
    // Running outside a git repository (standalone copy): commit history stays empty.
  }
  return commitMap;
}

export function scanCatalogue(
  repoRoot,
  pkgRoot,
  { includeGitHistory = true, includeProductionUsages = true } = {},
) {
  const rawCatalogue = JSON.parse(readText(join(pkgRoot, 'catalogue/components.json')));
  const tokensRaw = readText(join(pkgRoot, 'tokens/tokens.json'));
  const iconsRaw = readText(join(pkgRoot, 'tokens/icons.json'));
  const tokensHash = sha256([tokensRaw, iconsRaw]);

  const swiftSources = walkFiles(pkgRoot, 'ios/Sources/NessieUI')
    .filter((rel) => rel.endsWith('.swift'))
    .map((rel) => ({ rel: `packages/mobile-ui/${rel}`, content: readText(join(pkgRoot, rel)) }));
  const composeSources = walkFiles(pkgRoot, 'android/nessie-ui/src/main/kotlin')
    .filter((rel) => rel.endsWith('.kt'))
    .map((rel) => ({ rel: `packages/mobile-ui/${rel}`, content: readText(join(pkgRoot, rel)) }));
  const rnSources = walkFiles(pkgRoot, 'src')
    .filter((rel) => /\.(ts|tsx)$/.test(rel) && !rel.startsWith('src/gallery/'))
    .map((rel) => ({ rel: `packages/mobile-ui/${rel}`, content: readText(join(pkgRoot, rel)) }));

  const pages = loadGalleryPages(pkgRoot);
  const usageMap = includeProductionUsages ? scanProductionUsages(repoRoot, rawCatalogue.components) : new Map();
  const commitsByFile = includeGitHistory ? loadGitCommitsByFile(repoRoot) : new Map();

  const forPlatform = (value, key) =>
    value !== null && typeof value === 'object' && !Array.isArray(value) ? value[key] : value;

  const components = rawCatalogue.components.map((entry) => {
    const swiftFiles = findDeclaringFiles(swiftSources, (src) =>
      src.includes(entry.swift) &&
      new RegExp(`(struct|enum|func|static var|static let) ${escapeRegExp(entry.swift)}(?![A-Za-z0-9_])`).test(src),
    );
    const composeFiles = findDeclaringFiles(composeSources, (src) =>
      src.includes(entry.compose) &&
      new RegExp(`(fun|class|object|interface) (?:<[^>]+> )?(?:\\w+\\.)?${escapeRegExp(entry.compose)}(?![A-Za-z0-9_])`).test(
        src,
      ),
    );
    const rnFiles = findDeclaringFiles(rnSources, (src) =>
      src.includes(entry.reactNative) &&
      new RegExp(`export (?:async )?(?:function|const) ${escapeRegExp(entry.reactNative)}(?![A-Za-z0-9_])`).test(src),
    );

    const hashInputs = [JSON.stringify(entry), tokensHash];
    for (const file of [...swiftFiles, ...composeFiles, ...rnFiles]) {
      hashInputs.push(file, readText(join(repoRoot, file)));
    }
    const sourceHash = sha256(hashInputs);

    const commitSeen = new Map();
    const touchedFiles = [
      ...swiftFiles.map((f) => ({ file: f, platform: 'iOS' })),
      ...composeFiles.map((f) => ({ file: f, platform: 'Compose' })),
      ...rnFiles.map((f) => ({ file: f, platform: 'RN' })),
    ];
    for (const { file, platform } of touchedFiles) {
      for (const commit of commitsByFile.get(file) ?? []) {
        const existing = commitSeen.get(commit.hash);
        if (existing) {
          if (!existing.platforms.includes(platform)) existing.platforms.push(platform);
        } else {
          commitSeen.set(commit.hash, { ...commit, platforms: [platform] });
        }
      }
    }
    const recentCommits = [...commitSeen.values()]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, 8);

    const galleryPages = [...new Set(['swift', 'compose', 'reactNative'].map((p) => forPlatform(entry.page, p)).filter(Boolean))];
    const examplePages = [
      ...new Set(
        ['swift', 'compose', 'reactNative'].flatMap((p) => forPlatform(entry.examples, p) ?? []).filter(Boolean),
      ),
    ];

    const usedIn = usageMap.get(entry.swift) ?? { swift: [], compose: [], reactNative: [] };
    return {
      id: entry.swift,
      swift: entry.swift,
      compose: entry.compose,
      reactNative: entry.reactNative,
      family: entry.family,
      status: entry.status,
      use: entry.use,
      note: entry.note ?? null,
      page: entry.page,
      galleryPages,
      examples: examplePages,
      sources: { swift: swiftFiles, compose: composeFiles, reactNative: rnFiles },
      usedIn,
      usageCount: usedIn.swift.length + usedIn.compose.length + usedIn.reactNative.length,
      sourceHash,
      recentCommits,
    };
  });

  const tokens = JSON.parse(tokensRaw);
  const icons = JSON.parse(iconsRaw);
  return {
    schema: 1,
    tokensHash,
    iconCount: Object.keys(icons).length,
    tokenCount: Object.keys(tokens).length,
    families: FAMILIES,
    pages: pages.map((page) => ({
      ...page,
      components: components
        .filter((c) => c.galleryPages.includes(page.id) || c.examples.includes(page.id))
        .map((c) => c.id),
    })),
    components,
  };
}
