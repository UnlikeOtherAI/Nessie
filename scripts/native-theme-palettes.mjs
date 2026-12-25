#!/usr/bin/env node
/**
 * The iOS and Android apps draw their own chrome without a web page, so they
 * cannot read the colours of the themes from a stylesheet. This copies them
 * out of `admin/src/styles.css`, which stays the only place they are written.
 *
 *   node scripts/native-theme-palettes.mjs           writes the file
 *   node scripts/native-theme-palettes.mjs --check   fails when it is out of date
 *
 * Every rule below is one layer of the cascade; `mobile/src/core/theme/palette.ts`
 * puts the layers of a theme on top of one another. A rule that is renamed in the
 * stylesheet stops this script instead of leaving the apps with old colours.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SOURCE = new URL('../admin/src/styles.css', import.meta.url)
const TARGET = new URL('../mobile/src/core/theme/palettes.generated.json', import.meta.url)

const BUILT_IN = [
  'midnight', 'daylight', 'blckwhte', 'forest', 'ocean', 'sunset', 'rose', 'graphite', 'sandstone', 'nessie',
  'contrast',
]
const DARK = '@media (prefers-color-scheme: dark)'
const PHONE = ':root[data-theme="nebula"]:has(.admin-frame[data-navigation="single"])'
const FAMILY = ":root[data-shell='family']"

const squash = text => text.replace(/\s+/g, ' ').trim()

/** Every rule with its media query, as far as a palette needs one: selectors, custom properties and `color-scheme`. */
export const rulesOf = css => {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  const open = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const mark = text[index]
    if (mark === '{') {
      open.push(squash(text.slice(start, index)))
      start = index + 1
    } else if (mark === ';' && open.length === 0) start = index + 1
    else if (mark === '}') {
      const selector = open.pop() ?? ''
      const body = text.slice(start, index)
      if (selector && !selector.startsWith('@') && body.includes(':')) {
        rules.push({ media: open.filter(name => name.startsWith('@media')).join(' '), selector, body })
      }
      start = index + 1
    }
  }
  return rules
}

const declarationsOf = body => Object.fromEntries(body.split(';').flatMap(line => {
  const colon = line.indexOf(':')
  const name = line.slice(0, colon).trim()
  return colon > 0 && (name.startsWith('--') || name === 'color-scheme')
    ? [[name === 'color-scheme' ? name : name.slice(2), squash(line.slice(colon + 1))]] : []
}))

export const palettesOf = css => {
  const rules = rulesOf(css)
  /** The one rule of this exact selector that sets `marker`. */
  const layer = (selector, { media = '', marker = 'rail' } = {}) => {
    const found = rules.filter(rule => rule.selector === selector && rule.media === media)
      .map(({ body }) => declarationsOf(body)).filter(values => marker in values)
    if (found.length !== 1) {
      throw new Error(
        `admin/src/styles.css has ${found.length} rules "${media} ${selector}" that set --${marker}, not one.`)
    }
    return found[0]
  }
  const listed = (first, marker) => {
    const found = rules.find(({ selector }) => selector.startsWith(`${first},`))
    if (!found) throw new Error(`admin/src/styles.css has no rule that begins with "${first}".`)
    return layer(found.selector, { marker })
  }
  const themes = Object.fromEntries(BUILT_IN.map(id => [id, layer(`[data-theme="${id}"]`)]))
  const names = new Set([...Object.keys(themes.midnight)])
  const only = (values, keep) => Object.fromEntries(Object.entries(values).filter(([name]) => keep(name)))
  const navigation = id => {
    const values = layer(`:root[data-theme="${id}"]`, { marker: 'navigation-rail' })
    const renamed = Object.entries(values).map(([name, value]) => [name.replace(/^navigation-/, ''), value])
    return only(Object.fromEntries(renamed), name => names.has(name))
  }
  const ofFamily = name => names.has(name) || (name.startsWith('family-') && !NOT_COLOURS.test(name))
  const family = values => only(values, ofFamily)
  return {
    root: only(layer(':root'), name => names.has(name)),
    themes,
    navigation: { nebula: navigation('nebula'), nessie: navigation('nessie') },
    nebulaPhone: layer(PHONE),
    nebulaPhoneDark: layer(PHONE, { media: DARK }),
    focusChrome: listed('.focus-mode > .admin-topbar', 'rail'),
    focusContent: listed('.focus-mode > .admin-shell', 'rail'),
    family: family(layer(FAMILY)),
    familyChild: family(layer(
      `${FAMILY}[data-family-view='child'], ${FAMILY}[data-family-view='young']`, { marker: 'family-paper' })),
    familyDark: family(layer(
      `${FAMILY}:not([data-family-view='child']):not([data-family-view='young'])`,
      { media: DARK, marker: 'family-paper' })),
  }
}

/** Measures and type of the family's look, which no colour refers to. */
const NOT_COLOURS = /^family-(shadow|radius|font|scale|press)/

const written = () => {
  const layers = palettesOf(readFileSync(SOURCE, 'utf8'))
  const line = value => JSON.stringify(value)
  const block = value =>
    `{\n${Object.entries(value).map(([id, layer]) => `    ${line(id)}: ${line(layer)}`).join(',\n')}\n  }`
  return `{\n${Object.entries(layers).map(([name, value]) =>
    `  ${line(name)}: ${name === 'themes' || name === 'navigation' ? block(value) : line(value)}`).join(',\n')}\n}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const next = written()
  if (!process.argv.includes('--check')) writeFileSync(TARGET, next)
  else if (readFileSync(TARGET, 'utf8') !== next) {
    console.error('The colours of the native apps differ from admin/src/styles.css. '
      + 'Run node scripts/native-theme-palettes.mjs and commit the result.')
    process.exit(1)
  }
}
