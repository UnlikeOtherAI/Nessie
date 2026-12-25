import assert from 'node:assert/strict'
import test from 'node:test'
import { t3SessionTitle } from '../t3-session-title.js'

const title = (task: string, review = false) =>
  t3SessionTitle({ project: 'ImagePrint ERP', task, ticketKey: 'IE-66', review })

test('a T3 session is named after its project and task, without ids', () => {
  assert.equal(title('Lokalizace frontendu'), 'ImagePrint ERP: Lokalizace frontendu')
  assert.equal(title('IE-66 Lokalizace frontendu'), 'ImagePrint ERP: Lokalizace frontendu')
  assert.equal(title('ie-66 · Lokalizace frontendu'), 'ImagePrint ERP: Lokalizace frontendu')
  assert.equal(title('ImagePrint ERP: IE-66: Lokalizace'), 'ImagePrint ERP: Lokalizace')
  assert.equal(title('IE-66: ImagePrint ERP: Lokalizace'), 'ImagePrint ERP: Lokalizace')
  assert.equal(title('Nessie: IE-66 lokalizace frontendu'), 'ImagePrint ERP: lokalizace frontendu')
  assert.equal(title('IE-66 Lokalizace frontendu', true), 'ImagePrint ERP: Review Lokalizace frontendu')
})

test('text that only resembles the key or the project stays', () => {
  assert.equal(title('IE-661 Export'), 'ImagePrint ERP: IE-661 Export')
  assert.equal(title('ImagePrint ERP login page'), 'ImagePrint ERP: ImagePrint ERP login page')
  assert.equal(title('Nessie login page'), 'ImagePrint ERP: Nessie login page')
  assert.equal(title('IE-66'), 'ImagePrint ERP')
  assert.equal(title('x'.repeat(300)).length, 200)
})
