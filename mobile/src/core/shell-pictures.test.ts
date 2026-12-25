import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeChatPalette } from '../components/native-chat-palette'
import { DEFAULT_NATIVE_SHELL_PRESENTATION } from '../components/native-shell-presentation'
import { meOf } from './core-fixtures'
import { ShellChrome } from './navigation/chrome'

const drawn = (chrome: ShellChrome): string => nativeChatPalette(chrome.getState(), 0, 'en-GB').userPhotoRevision

test('the screens hear that a person replaced their picture, and never take an older one for newer', () => {
  const chrome = new ShellChrome(DEFAULT_NATIVE_SHELL_PRESENTATION, DEFAULT_NATIVE_SHELL_PRESENTATION)
  chrome.learn(meOf(), 'work')
  assert.equal(drawn(chrome), '0')
  chrome.pictureReplaced('person')
  assert.equal(drawn(chrome), '1')
  const team = chrome.getState().teamAvatarRevision
  chrome.learn(meOf({ user: 'bea' }), 'work')
  assert.equal(drawn(chrome), '1')
  chrome.forget()
  chrome.learn(meOf(), 'work')
  chrome.pictureReplaced('person')
  assert.equal(drawn(chrome), '2')
  assert.equal(chrome.getState().teamAvatarRevision, team)
})
