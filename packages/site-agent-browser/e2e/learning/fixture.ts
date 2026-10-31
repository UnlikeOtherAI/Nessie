import { createPageTools } from '../../src/page-tools.js'
import { createLearningPage } from '../../src/learning-page.js'

const main = document.querySelector('main')!
main.innerHTML = '<a data-safe href="/products">Products</a><a href="/logout">Log out</a><a data-safe href="https://outside.example/products">External</a><button>Delete everything</button><input aria-label="Human field"><p>Private record content</p>'
const calls: string[] = []
let epoch = 'one'
let classification = 'products'
let prepare: (() => Promise<void>) | undefined
let release: (() => void) | undefined
let session: ReturnType<typeof createLearningPage>
let pending: ReturnType<typeof session.click>
const controller = new AbortController()
const tools = createPageTools({ document, epoch: () => epoch, roots: () => [main],
  showHelp: () => false, back: () => false,
  beforeAction: () => prepare?.() ?? Promise.resolve(),
  allowNavigation: (url) => url.origin === location.origin,
})
main.querySelector('a')!.addEventListener('click', (event) => {
  event.preventDefault(); calls.push('products'); history.pushState(null, '', '/products'); epoch = 'two'
})
const classify = (element: Element) => element instanceof HTMLAnchorElement
  && element.hasAttribute('data-safe') && element.origin === location.origin && element.pathname === '/products'
  ? classification : null
const reset = () => {
  session?.stop(); classification = 'products'; epoch = 'one'; calls.length = 0; prepare = undefined; release = undefined
  main.querySelector('a')!.setAttribute('href', '/products')
  session = createLearningPage(tools, { classify, signal: controller.signal }, controller.signal)
}
reset()
Object.assign(window, { learningFixture: {
  inspect: () => session.inspect(),
  click: (ref: string) => session.click(ref),
  calls: () => [...calls],
  block: () => { prepare = () => new Promise<void>((resolve) => { release = resolve }) },
  begin: (ref: string) => { pending = session.click(ref) },
  settle: async () => { release?.(); return await pending },
  prepared: () => Boolean(release),
  stop: () => session.stop(), reset,
  change: () => { classification = 'logout' },
  changeHref: () => main.querySelector('a')!.setAttribute('href', '/logout'),
} })
