// Scans packages/mobile-ui (standalone or inside the Nessie monorepo) to produce deterministic
// component metadata, renderer visual hashes, production file references, complex-flow docs,
// and optional git history for the always-up-to-date HTML screenshot catalogue.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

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
      'Demonstrates the canonical chat composition: selectable conversation rows with unread, running and ' +
      'failed status; a message row with inline rich text links, file attachment, reactions, overflow actions ' +
      'and expandable reply thread preview; in-flight sending and offline failed-retry rows; and a pinned ' +
      'composer with a removable staged attachment.',
    interactions: [
      'Select either conversation row to switch active channel title, transcript message and draft.',
      'Open message overflow actions via the row More menu (Reply in thread, Copy, Pin, destructive Delete).',
      'Toggle individual reaction chips and expand/collapse the inline reply preview from NessieReplySummary.',
      'Retry the failed message inline and remove or re-add the staged attachment pill in NessieComposer.',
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
      'Documents concrete open overlay layouts in one full-height showcase: form sheet with Save/Cancel, ' +
      'searchable owner picker (>8 choices trigger search, plus live modal button on Compose/RN), paginated ' +
      'PDF/image attachment preview and visible confirmation toast with Undo.',
    interactions: [
      'Form sheets confirm via one primary header action and dismiss cleanly with Cancel.',
      'Select sheets show NessieSearchField automatically when more than eight choices are provided.',
      'Attachment previews step between pages via Previous/Next controls.',
      'Toasts carry at most one reversible Undo action.',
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
  'example-email': {
    category: 'Forms & editing',
    headline: 'Email edited in place, from edge to edge',
    usage:
      'Reference for the Outbox and any page that is written rather than filled in: NessieInlineField lines ' +
      'for the heading, a NessieRichTextEditor in the page style that grows with the text, the signature under ' +
      'it in the same type, NessieRichTextBar above the keyboard and Send as a paper plane in the top bar.',
    interactions: [
      'Tap To and Cc fades in; it goes again when it is left empty.',
      'Tap the text and the pill with formatting (Aa) and the paperclip appears above the keyboard.',
      'The page scrolls and keeps the caret in view; the text never scrolls inside itself.',
      'Everything other than Send is in the top bar’s More menu.',
    ],
    responsive:
      'Runs from edge to edge on phone; on tablet the letter keeps a readable measure in the middle of the page.',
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
  'example-workflow': {
    category: 'Forms & editing',
    headline: 'Workflow with a decision and two branches',
    usage:
      'Use NessieWorkflowCanvas to arrange steps. The step list below also lets people select a step or ' +
      'choose a destination without dragging.',
    interactions: [
      'Drag a step to move it. Drag an output to another step or tap the output and choose a destination.',
      'Pan, zoom or fit the whole diagram. Tap a step or connection to select it.',
    ],
    responsive:
      'The canvas fits the graph to the available width and keeps the zoom controls at touch size.',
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

export function sha256Short(parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update('\0');
  return hash.digest('hex').slice(0, 16);
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWord(text, word) {
  if (!text.includes(word)) return false;
  return new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(word)}(?![A-Za-z0-9_])`).test(text);
}

function displayPath(repoRoot, pkgRoot, pkgRel) {
  const abs = join(pkgRoot, pkgRel);
  const rel = relative(repoRoot, abs).replace(/\\/g, '/');
  return rel.startsWith('..') ? pkgRel.replace(/\\/g, '/') : rel;
}

function loadGalleryPages(pkgRoot) {
  const galleryPath = join(pkgRoot, 'ios/Sources/NessieUIGallery/Gallery.swift');
  const source = readText(galleryPath);
  const pages = [];
  const pattern = /NessieGalleryPage\(\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"([^)]*)\)\s*\{\s*(\w+)\(\)\s*\}/g;
  for (const match of source.matchAll(pattern)) {
    const [, id, title, summary, rest, viewName] = match;
    const kind = rest.includes('kind: .example') ? 'example' : 'components';
    pages.push({ id, title, summary, kind, viewName, docs: COMPLEX_FLOW_DOCS[id] ?? null });
  }
  return pages;
}

function scanProductionFileRefs(repoRoot, components) {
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
    const output = execFileSync(
      'git',
      // Unrelated app commits should not evict a component's entire history.
      ['log', '-n', '400', '--name-only', '--date=short', '--format=COMMIT%x09%h%x09%ad%x09%an%x09%s',
        '--', 'packages/mobile-ui'],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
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
    // Outside a git checkout: git enrichment stays empty.
  }
  return commitMap;
}

function loadTree(pkgRoot, repoRoot, subDir, filterFn) {
  return walkFiles(pkgRoot, subDir)
    .filter(filterFn)
    .map((pkgRel) => ({
      pkgRel,
      rel: displayPath(repoRoot, pkgRoot, pkgRel),
      content: readText(join(pkgRoot, pkgRel)),
    }));
}

function hashTree(tokensHash, files) {
  const parts = [tokensHash];
  for (const file of files) parts.push(file.pkgRel, file.content);
  return sha256Short(parts);
}

export function scanCatalogue(
  repoRoot,
  pkgRoot,
  { includeGitHistory = true, includeProductionUsages = true } = {},
) {
  const rawCatalogue = JSON.parse(readText(join(pkgRoot, 'catalogue/components.json')));
  const tokensRaw = readText(join(pkgRoot, 'tokens/tokens.json'));
  const iconsRaw = readText(join(pkgRoot, 'tokens/icons.json'));
  const tokensHash = sha256Short([tokensRaw, iconsRaw]);

  const swiftLib = loadTree(pkgRoot, repoRoot, 'ios/Sources/NessieUI', (f) => f.endsWith('.swift'));
  const swiftGallery = loadTree(pkgRoot, repoRoot, 'ios/Sources/NessieUIGallery', (f) => f.endsWith('.swift'));
  const composeLib = loadTree(pkgRoot, repoRoot, 'android/nessie-ui/src/main/kotlin', (f) => f.endsWith('.kt'));
  const composeGallery = loadTree(
    pkgRoot,
    repoRoot,
    'android/nessie-ui-gallery/src/main/kotlin',
    (f) => f.endsWith('.kt'),
  );
  const rnAll = loadTree(pkgRoot, repoRoot, 'src', (f) => /\.(ts|tsx)$/.test(f));
  const rnLib = rnAll.filter((f) => !f.pkgRel.startsWith('src/gallery/'));
  const rnGallery = rnAll.filter((f) => f.pkgRel.startsWith('src/gallery/'));

  // Conservative renderer-wide visual fingerprints cover every component, helper (e.g. rich-markdown,
  // Color.kt, calendarTracks, trendScale), token, icon and gallery screen for that platform.
  const rendererVisualHashes = {
    ios: hashTree(tokensHash, [...swiftLib, ...swiftGallery]),
    compose: hashTree(tokensHash, [...composeLib, ...composeGallery]),
    rn: hashTree(tokensHash, [...rnLib, ...rnGallery]),
  };

  const pages = loadGalleryPages(pkgRoot);
  const usageMap = includeProductionUsages ? scanProductionFileRefs(repoRoot, rawCatalogue.components) : new Map();
  const commitsByFile = includeGitHistory ? loadGitCommitsByFile(repoRoot) : new Map();

  const forPlatform = (value, key) =>
    value !== null && typeof value === 'object' && !Array.isArray(value) ? value[key] : value;

  const components = rawCatalogue.components.map((entry) => {
    const swiftFiles = swiftLib
      .filter(
        ({ content }) =>
          content.includes(entry.swift) &&
          new RegExp(`(struct|enum|func|static var|static let) ${escapeRegExp(entry.swift)}(?![A-Za-z0-9_])`).test(
            content,
          ),
      )
      .map((f) => f.rel);
    const composeFiles = composeLib
      .filter(
        ({ content }) =>
          content.includes(entry.compose) &&
          new RegExp(
            `(fun|class|object|interface) (?:<[^>]+> )?(?:\\w+\\.)?${escapeRegExp(entry.compose)}(?![A-Za-z0-9_])`,
          ).test(content),
      )
      .map((f) => f.rel);
    const rnFiles = rnLib
      .filter(
        ({ content }) =>
          content.includes(entry.reactNative) &&
          new RegExp(`export (?:async )?(?:function|const) ${escapeRegExp(entry.reactNative)}(?![A-Za-z0-9_])`).test(
            content,
          ),
      )
      .map((f) => f.rel);

    // Visual hash excludes `status` so approving an unchanged component never invalidates its pictures,
    // while including all three renderer visual hashes so any helper/gallery/token change invalidates it.
    const { status: _ignoredStatus, ...visualMeta } = entry;
    const visualHash = sha256Short([
      JSON.stringify(visualMeta),
      rendererVisualHashes.ios,
      rendererVisualHashes.compose,
      rendererVisualHashes.rn,
    ]);
    const sourceHash = sha256Short([
      JSON.stringify(visualMeta),
      tokensHash,
      ...swiftFiles.map((rel) => `${rel}:${swiftLib.find((f) => f.rel === rel)?.content ?? ''}`),
      ...composeFiles.map((rel) => `${rel}:${composeLib.find((f) => f.rel === rel)?.content ?? ''}`),
      ...rnFiles.map((rel) => `${rel}:${rnLib.find((f) => f.rel === rel)?.content ?? ''}`),
    ]);

    const commitSeen = new Map();
    const touchedFiles = [
      ...swiftFiles.map((file) => ({ file, platform: 'iOS' })),
      ...composeFiles.map((file) => ({ file, platform: 'Compose' })),
      ...rnFiles.map((file) => ({ file, platform: 'RN' })),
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

    const galleryPages = [
      ...new Set(['swift', 'compose', 'reactNative'].map((p) => forPlatform(entry.page, p)).filter(Boolean)),
    ];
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
      visualHash,
      recentCommits,
    };
  });

  const tokens = JSON.parse(tokensRaw);
  const icons = JSON.parse(iconsRaw);
  return {
    schema: 2,
    tokensHash,
    rendererVisualHashes,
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
