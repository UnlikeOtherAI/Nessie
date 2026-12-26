import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { parseColour } from '../scripts/generate.mjs'

const tokens = JSON.parse(readFileSync(new URL('../tokens/tokens.json', import.meta.url), 'utf8'))

const luminance = ({ r, g, b }) => {
  const [red, green, blue] = [r, g, b].map((part) => {
    const value = part / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

const contrast = (one, other) => {
  const [light, dark] = [luminance(one), luminance(other)].sort((left, right) => right - left)
  return (light + 0.05) / (dark + 0.05)
}

/** `part` of a colour laid over another. */
const wash = (over, under, part) => Object.fromEntries(
  ['r', 'g', 'b'].map((key) => [key, over[key] * part + under[key] * (1 - part)]))

for (const mode of ['day', 'night']) {
  const colour = (name) => parseColour(tokens.colours[name][mode])
  const readable = (words, behind, name) => {
    const ratio = contrast(words, behind)
    assert.ok(ratio >= 4.5, `${mode}: ${name} is ${ratio.toFixed(2)} to 1`)
  }

  test(`words can be read by ${mode}`, () => {
    for (const behind of ['page', 'surface', 'sheet']) {
      for (const words of ['ink', 'inkMuted', 'link', 'danger']) {
        readable(colour(words), colour(behind), `${words} on ${behind}`)
      }
    }
    readable(colour('onInk'), colour('ink'), 'onInk on ink')
    readable(colour('onAction'), colour('action'), 'onAction on action')
    readable(colour('link'), colour('actionSoft'), 'link on actionSoft')
    for (const tone of ['alert', 'good', 'danger']) {
      readable(colour(tone), colour(`${tone}Soft`), `${tone} on its wash`)
      readable(colour(tone), colour('page'), `${tone} on the page`)
      readable(colour('ink'), colour(`${tone}Soft`), `ink on ${tone}Soft`)
    }
  })

  test(`every person's colour can be read by ${mode}`, () => {
    for (const [name, value] of Object.entries(tokens.people)) {
      const person = parseColour(value[mode])
      const behind = wash(person, colour('page'), tokens.tint[mode])
      readable(person, behind, `${name} on its wash`)
      readable(colour('ink'), behind, `ink on ${name}`)
      readable(colour('inkMuted'), behind, `inkMuted on ${name}`)
    }
  })
}

test('the colours taken in turn are people\'s colours', () => {
  for (const name of tokens.turns) assert.ok(tokens.people[name], name)
})
