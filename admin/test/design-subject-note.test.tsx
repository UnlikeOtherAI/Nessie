import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DesignSubjectNote } from '../src/components/features/channels/DesignSubjectNote'

const context = { kind: 'html', pageId: '7bf6c8de-f668-4b03-b941-fbdb11d30ba1', shareEdits: true }

test('a message to the designer shows what it was about', () => {
  const html = renderToStaticMarkup(<DesignSubjectNote metadata={{ wireframeContext: { ...context,
    pictures: ['shop-front.jpg'], target: { html: '<h1>Fresh</h1>', label: 'Heading: “Fresh”' } } }} />)
  assert.match(html, /Heading: “Fresh”/)
  assert.match(html, /shop-front\.jpg/)
  assert.ok(!html.includes('&lt;h1&gt;'), 'the page’s code is for the designer only')
})

test('a message about the whole page, any other message and unknown metadata show nothing', () => {
  for (const metadata of [undefined, {}, { wireframeContext: context }, { wireframeContext: { target: 'x' } }]) {
    assert.equal(renderToStaticMarkup(<DesignSubjectNote metadata={metadata} />), '')
  }
})
