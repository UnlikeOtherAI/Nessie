import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeReadableForeground, nativeVisibleAccent } from './native-readable-foreground'

test('Android control ink preserves a readable authored contrast pair in light, dark and custom themes', () => {
  assert.equal(nativeReadableForeground('#253146', '#dbeaff', '#ffffff'), '#dbeaff')
  assert.equal(nativeReadableForeground('rgb(200, 228, 240)', '#13274a', '#000000'), '#13274a')
  assert.equal(nativeReadableForeground('#68533d', '#fcf1d2', '#ffffff'), '#fcf1d2')
})

test('Android control ink stays readable on the default Nessie blue and on a light Focus accent', () => {
  assert.equal(nativeReadableForeground('#2f80ed', '#ffffff', '#f1f1f1'), '#000000')
  assert.equal(nativeReadableForeground('#b9b9bc', '#ffffff', '#f1f1f1'), '#000000')
  assert.equal(nativeReadableForeground('#8cc5ff', '#ffffff', '#20252b'), '#20252b')
})

test('Focus tab and avatar labels keep their contrast on the light workspace and muted accent', () => {
  assert.equal(nativeReadableForeground('#ffffff', '#b9b9bc', '#333333'), '#333333')
  assert.equal(nativeReadableForeground('#b9b9bc', '#f1f1f1', '#333333'), '#333333')
  assert.equal(nativeReadableForeground('#ffffff', 'rgba(0,0,0,0.15)', '#333333'), '#333333')
})

test('The chosen tab of the dark dock stays visible in Focus and keeps the authored accent elsewhere', () => {
  assert.equal(nativeVisibleAccent('#353535', '#242424', '#f1f1f1'), '#f1f1f1')
  assert.equal(nativeVisibleAccent('#12213a', '#2f80ed', '#ffffff'), '#2f80ed')
})
