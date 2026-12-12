import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { pickLanguage, WORDS, WORDS_LANGUAGES, type Words } from '../src/words.js'

const keys = (words: Words): string[] => Object.keys(words).sort()

/** A sentence of four words or more is a translation, not a term; two languages never share one. */
const isSentence = (text: string): boolean => text.trim().split(/\s+/).length >= 4

describe('the words table', () => {
  it('has every key in every language, and nothing empty', () => {
    const source = keys(WORDS['en-GB'])
    for (const language of WORDS_LANGUAGES) {
      assert.deepEqual(keys(WORDS[language]), source, `${language} has the same keys as en-GB`)
      for (const [key, text] of Object.entries(WORDS[language])) {
        assert.ok(text.trim().length > 0, `${language}.${key} is not empty`)
      }
    }
  })

  it('shares no sentence between two languages', () => {
    for (const [index, left] of WORDS_LANGUAGES.entries()) {
      for (const right of WORDS_LANGUAGES.slice(index + 1)) {
        for (const key of keys(WORDS[left]) as (keyof Words)[]) {
          const text = WORDS[left][key]
          if (!isSentence(text)) continue
          assert.notEqual(text, WORDS[right][key], `${left} and ${right} share "${text}" for ${key}`)
        }
      }
    }
  })

  it('keeps the name placeholder in every "joined" line', () => {
    for (const language of WORDS_LANGUAGES) assert.ok(WORDS[language].joined.includes('{name}'), language)
  })

  it('picks the language: the appearance, then the override, then the browser, then en-GB', () => {
    assert.equal(pickLanguage('cs', 'de', ['fr']), 'cs')
    assert.equal(pickLanguage('auto', 'de', ['fr']), 'de')
    assert.equal(pickLanguage('auto', undefined, ['fr-CA', 'en']), 'fr')
    assert.equal(pickLanguage('auto', undefined, ['en-US']), 'en-US')
    assert.equal(pickLanguage('auto', undefined, ['en-AU']), 'en-GB')
    assert.equal(pickLanguage('auto', undefined, ['pt-BR', 'it-IT']), 'it')
    assert.equal(pickLanguage('auto', 'pt', ['ja']), 'en-GB')
    assert.equal(pickLanguage('auto', undefined, []), 'en-GB')
  })
})
