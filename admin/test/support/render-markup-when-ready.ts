import { PassThrough } from 'node:stream'
import type { ReactNode } from 'react'
import { renderToPipeableStream } from 'react-dom/server'

export const renderMarkupWhenReady = (element: ReactNode): Promise<string> => new Promise((resolve, reject) => {
  const output = new PassThrough().setEncoding('utf8')
  let html = ''
  output.on('data', (chunk: string) => { html += chunk })
  output.on('end', () => resolve(html))
  output.on('error', reject)
  const renderer = renderToPipeableStream(element, {
    onAllReady: () => renderer.pipe(output),
    onError: reject,
  })
})
