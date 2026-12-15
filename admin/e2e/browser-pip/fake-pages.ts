/**
 * Pictures of pages for the fixture's fake browser, drawn once on a canvas:
 * a dark-headed booking site and a light documentation site, so the popped-out
 * window's chrome can be seen taking each page's colour.
 */
export type FakeTab = { id: string; title: string; url: string; picture: string }

const draw = (paint: (context: CanvasRenderingContext2D) => void): string => {
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 800
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The fixture needs a 2D canvas.')
  paint(context)
  return canvas.toDataURL('image/jpeg', 0.86)
}

const lines = (context: CanvasRenderingContext2D, x: number, y: number, widths: number[], color: string) => {
  context.fillStyle = color
  widths.forEach((width, index) => {
    context.beginPath()
    context.roundRect(x, y + index * 26, width, 12, 6)
    context.fill()
  })
}

const booking = (): string => draw((context) => {
  context.fillStyle = '#f5f7fb'
  context.fillRect(0, 0, 1280, 800)
  context.fillStyle = '#0f2a4a'
  context.fillRect(0, 0, 1280, 84)
  context.fillStyle = '#ffffff'
  context.font = '600 30px -apple-system, Segoe UI, sans-serif'
  context.fillText('Skyline Air', 48, 54)
  context.font = '18px -apple-system, Segoe UI, sans-serif'
  ;['Flights', 'Hotels', 'My trips', 'Help'].forEach((label, index) => context.fillText(label, 720 + index * 130, 52))
  const hero = context.createLinearGradient(0, 84, 1280, 420)
  hero.addColorStop(0, '#16406b')
  hero.addColorStop(1, '#2f7bb6')
  context.fillStyle = hero
  context.fillRect(0, 84, 1280, 330)
  context.fillStyle = '#ffffff'
  context.font = '700 52px -apple-system, Segoe UI, sans-serif'
  context.fillText('Find your next flight', 48, 190)
  context.font = '22px -apple-system, Segoe UI, sans-serif'
  context.fillText('Prague → Lisbon · Fri 14 Nov · 1 adult', 48, 236)
  context.fillStyle = '#ffffff'
  context.beginPath()
  context.roundRect(48, 280, 1184, 96, 16)
  context.fill()
  ;['From  Prague (PRG)', 'To  Lisbon (LIS)', 'Fri 14 Nov'].forEach((label, index) => {
    context.fillStyle = '#eef2f7'
    context.beginPath()
    context.roundRect(72 + index * 300, 302, 276, 52, 10)
    context.fill()
    context.fillStyle = '#1f2937'
    context.font = '18px -apple-system, Segoe UI, sans-serif'
    context.fillText(label, 92 + index * 300, 334)
  })
  context.fillStyle = '#f97316'
  context.beginPath()
  context.roundRect(992, 302, 216, 52, 10)
  context.fill()
  context.fillStyle = '#ffffff'
  context.font = '600 20px -apple-system, Segoe UI, sans-serif'
  context.fillText('Search flights', 1032, 335)
  ;[0, 1, 2].forEach((index) => {
    const x = 48 + index * 400
    context.fillStyle = '#ffffff'
    context.beginPath()
    context.roundRect(x, 452, 376, 300, 16)
    context.fill()
    context.fillStyle = ['#fde68a', '#bfdbfe', '#bbf7d0'][index] ?? '#e5e7eb'
    context.beginPath()
    context.roundRect(x + 20, 472, 336, 140, 12)
    context.fill()
    lines(context, x + 20, 636, [280, 220, 160], '#cbd5e1')
  })
})

const docs = (): string => draw((context) => {
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, 1280, 800)
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, 1280, 72)
  context.fillStyle = '#e5e7eb'
  context.fillRect(0, 71, 1280, 1)
  context.fillStyle = '#111827'
  context.font = '600 24px -apple-system, Segoe UI, sans-serif'
  context.fillText('Fieldnotes Docs', 40, 46)
  context.fillStyle = '#f9fafb'
  context.fillRect(0, 72, 280, 728)
  lines(context, 32, 112, [180, 150, 200, 120, 170, 140, 190, 110], '#d1d5db')
  context.fillStyle = '#111827'
  context.font = '700 40px -apple-system, Segoe UI, sans-serif'
  context.fillText('Getting started', 340, 150)
  lines(context, 340, 196, [760, 820, 700, 640], '#e5e7eb')
  context.fillStyle = '#f3f4f6'
  context.beginPath()
  context.roundRect(340, 320, 860, 180, 12)
  context.fill()
  lines(context, 372, 352, [420, 520, 380, 460, 300], '#9ca3af')
  lines(context, 340, 540, [800, 760, 820, 540], '#e5e7eb')
})

export const fakeTabs = (): FakeTab[] => [
  { id: 'tab-flights', title: 'Skyline Air — Book flights', url: 'https://skyline.example/flights?from=PRG&to=LIS', picture: booking() },
  { id: 'tab-docs', title: 'Getting started · Fieldnotes', url: 'https://docs.fieldnotes.example/start', picture: docs() },
  { id: 'tab-inbox', title: 'Booking confirmation', url: 'https://mail.example/inbox/4211', picture: docs() },
]
