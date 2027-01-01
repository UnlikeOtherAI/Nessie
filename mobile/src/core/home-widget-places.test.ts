import assert from 'node:assert/strict'
import test from 'node:test'
import { HOME_WIDGET_PLACES } from '@nessie/schemas/home-widget-places'
import { ANDROID_PHONE, id, IPAD, IPHONE } from './core-fixtures'
import { presenterOf, resolveAddress } from './navigation/presenter'

test('every place a widget may open is a screen of the iPhone, iPad and Android apps', () => {
  for (const place of [...HOME_WIDGET_PLACES.pages, ...HOME_WIDGET_PLACES.starts]) {
    const path = place.path.replace(':source', 'gmail').replace(/:\w+/g, () => id(3))
    for (const [name, layout] of Object.entries({ IPHONE, IPAD, ANDROID_PHONE })) {
      assert.ok(presenterOf(path, layout), `${name} draws ${path}`)
      assert.equal(resolveAddress(path, layout)?.missing, false, `${name} opens ${path}`)
      for (const key of Object.keys(place.query ?? {})) {
        const asked = `${path}?${key}=${id(4)}`
        assert.equal(resolveAddress(asked, layout)?.address, asked, `${name} keeps ${key} of ${path}`)
      }
    }
  }
})
