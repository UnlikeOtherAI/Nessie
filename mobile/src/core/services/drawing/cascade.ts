import { matches, readDeclarations, readStylesheet, type CssWindow, type Declaration, type Rule } from './css'
import { expand } from './css-shorthand'
import { readFixed, type Measure } from './css-values'
import type { HtmlElement } from './html'
import { roomOf } from './rooms'

/** What a browser gives every page before the page says anything. */
const BASE = `
head,script,style,title,meta,link,template,base,param,source,track,datalist,dialog:not([open]),area,rp{display:none}
[hidden]{display:none}
html,body,address,article,aside,blockquote,center,dd,details,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,
h4,h5,h6,header,hgroup,hr,legend,main,menu,nav,ol,p,pre,search,section,summary,ul,dialog,optgroup{display:block}
body{margin:8px}
h1{font-size:2em;margin:.67em 0;font-weight:700}h2{font-size:1.5em;margin:.83em 0;font-weight:700}
h3{font-size:1.17em;margin:1em 0;font-weight:700}h4{margin:1.33em 0;font-weight:700}
h5{font-size:.83em;margin:1.67em 0;font-weight:700}h6{font-size:.67em;margin:2.33em 0;font-weight:700}
p,dl,blockquote,figure,pre,ul,ol,menu{margin:1em 0}
blockquote,figure{margin-left:40px;margin-right:40px}dd{margin-left:40px}
ul,ol,menu{padding-left:40px}ul ul,ul ol,ol ul,ol ol{margin:0}
li{display:list-item}ul,menu{list-style-type:disc}ul ul{list-style-type:circle}ul ul ul{list-style-type:square}
ol{list-style-type:decimal}ol[type=a]{list-style-type:lower-alpha}ol[type=A]{list-style-type:upper-alpha}
ol[type=i]{list-style-type:lower-roman}ol[type=I]{list-style-type:upper-roman}
b,strong,th{font-weight:bolder}i,em,cite,dfn,var,address{font-style:italic}
code,kbd,samp,pre,tt{font-family:monospace;font-size:.92em}pre code,pre samp,pre kbd{font-size:1em}
pre{white-space:pre}
u,ins{text-decoration:underline}s,del,strike{text-decoration:line-through}
small{font-size:.83em}big{font-size:1.2em}mark{background:#ffff00;color:#000000}
sub{vertical-align:sub;font-size:.75em}sup{vertical-align:super;font-size:.75em}
a[href]{color:#0000ee;text-decoration:underline}
center{text-align:center}hr{border-top:1px solid #808080;margin:.5em 0}
table{display:table;border-spacing:2px;box-sizing:border-box}caption{display:table-caption;text-align:center}
thead{display:table-header-group}tbody{display:table-row-group}tfoot{display:table-footer-group}
tr{display:table-row}td,th{display:table-cell;padding:1px;vertical-align:middle}th{text-align:center}
colgroup,col{display:none}
img,svg,video,canvas,iframe,object,embed,audio,meter,progress{display:inline-block}
input,button,select,textarea{display:inline-block;font-size:13.333px;font-weight:400;font-style:normal;color:#000000;
line-height:normal;text-align:left;text-transform:none;letter-spacing:normal;box-sizing:border-box}
button,input[type=submit],input[type=button],input[type=reset]{text-align:center;padding:2px 8px;background:#efefef;
border:1px solid #767676;border-radius:3px;white-space:pre}
input,select,textarea{padding:2px 4px;background:#ffffff;border:1px solid #767676}
textarea{white-space:pre-wrap;font-family:monospace}
input[type=hidden]{display:none}
input[type=checkbox],input[type=radio]{padding:0;width:13px;height:13px;margin:3px 3px 3px 4px}
input[type=radio]{border-radius:50%}input[type=range],input[type=color]{width:120px}
fieldset{border:2px groove #c0c0c0;padding:.35em .75em .625em;margin:0 2px}legend{padding:0 2px}
summary{display:list-item;list-style-type:disclosure-closed}details[open]>summary{list-style-type:disclosure-open}
details:not([open])>:not(summary){display:none}
dialog{border:2px solid #000000;padding:1em;background:#ffffff}
[align=center]{text-align:center}[align=right]{text-align:right}
`

const INHERITED = new Set(['color', 'font-family', 'font-size', 'font-style', 'font-weight', 'line-height',
  'letter-spacing', 'text-align', 'text-transform', 'text-indent', 'white-space', 'list-style-type', 'visibility',
  'direction', 'border-collapse', 'border-spacing', 'word-break', 'overflow-wrap', 'text-fill-color',
  // Lines drawn under words run on through what stands inside them.
  'text-decoration-line'])

const SIZES: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24,
  'xx-large': 32, 'xxx-large': 48 }

/** What an element looks like once every rule has had its say. */
export class Style {
  /** How wide this box is inside, where what it holds is measured by it. */
  private room: number | undefined

  constructor(
    private readonly values: ReadonlyMap<string, string>, readonly custom: ReadonlyMap<string, string>,
    readonly parent: Style | null, readonly font: number, private readonly page: PageMeasure,
  ) {}

  get(name: string): string | undefined {
    return this.values.get(name) ?? (INHERITED.has(name) ? this.parent?.get(name) : undefined)
  }

  /** The value as the element itself was given it, not what it takes from those around it. */
  own(name: string): string | undefined { return this.values.get(name) }

  word(name: string, otherwise = ''): string { return this.get(name)?.toLowerCase() ?? otherwise }

  /** Words with the page's own variables put in. */
  fill(value: string): string { return filled(value, this.custom) ?? '' }

  /** The width that what stands inside is measured by. */
  get container(): number | undefined { return this.room ?? this.parent?.container }
  set container(width: number | undefined) { this.room = width }

  get measure(): Measure { return { ...this.page, font: this.font } }

  /** Everything inside takes what is inherited and nothing else: words between boxes, for one. */
  bare(changes: [string, string][] = []): Style {
    return new Style(new Map(changes), this.custom, this, this.font, this.page)
  }
}

export type PageMeasure = CssWindow & { root: number; scale: number; container?: number }

const CONTAINS = /\b(?:inline-)?size\b/i

type Match = { declaration: Declaration; weight: number; order: number }

/** Finds the rules that may name an element without asking every one of them. */
class RuleBook {
  private readonly keyed = new Map<string, Rule[]>()

  constructor(rules: Rule[], readonly rank: number) {
    for (const rule of rules) {
      const last = rule.selector.steps[rule.selector.steps.length - 1]!
      const key = last.name ?? (last.tag || '*')
      const list = this.keyed.get(key)
      if (list) list.push(rule)
      else this.keyed.set(key, [rule])
    }
  }

  find(element: HtmlElement, pseudo: string, into: Match[]): void {
    const keys = ['*', element.tag.toLowerCase(), `#${element.get('id') ?? ''}`, ...element.classes.map(name => `.${name}`)]
    for (const key of new Set(keys)) {
      for (const { selector, declarations, order, layered } of this.keyed.get(key) ?? []) {
        if (selector.pseudo !== pseudo || !matches(element, selector)) continue
        for (const declaration of declarations) {
          into.push({
            declaration, order,
            weight: selector.weight + (layered ? this.rank - 1 : this.rank) * 1e8 + (declaration.important ? 1e10 : 0),
          })
        }
      }
    }
  }
}

const VARIABLE = /var\(\s*(--[^\s,)]+)\s*(?:,((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*))?\)/g

/** Puts the values of custom properties in. Undefined when one has none and says nothing for that case. */
const filled = (value: string, custom: ReadonlyMap<string, string>, depth = 0): string | undefined => {
  if (!value.includes('var(')) return value
  if (depth > 12) return undefined
  let missing = false
  const text = value.replace(VARIABLE, (_, name: string, otherwise: string | undefined) => {
    const found = custom.get(name) ?? otherwise?.trim()
    if (found === undefined) missing = true
    return found ?? ''
  })
  return missing ? undefined : filled(text, custom, depth + 1)
}

let base: RuleBook | null = null

export class Cascade {
  private readonly books: RuleBook[]
  private readonly page: PageMeasure

  /** `scale` is how much larger than usual the reader has their letters. */
  constructor(sheets: string[], readonly window: CssWindow, readonly scale = 1) {
    base ??= new RuleBook(readStylesheet(BASE, window), 0)
    let order = 0
    const rules = sheets.flatMap(sheet => {
      const found = readStylesheet(sheet, window, order)
      order += found.length
      return found
    })
    this.books = [base, new RuleBook(rules, 2)]
    this.page = { ...window, root: 16 * scale, scale }
  }

  style(element: HtmlElement, parent: Style | null): Style {
    return this.compute(element, '', parent)
  }

  /** The style of `::before` and the like, or null when no rule makes one. */
  generated(element: HtmlElement, pseudo: string, parent: Style): Style | null {
    const style = this.compute(element, pseudo, parent)
    return pseudo === 'placeholder' || style.own('content') !== undefined ? style : null
  }

  private compute(element: HtmlElement, pseudo: string, parent: Style | null): Style {
    const found: Match[] = []
    for (const book of this.books) book.find(element, pseudo, found)
    if (!pseudo) {
      for (const declaration of hints(element)) found.push({ declaration, order: -1, weight: 1e8 })
      for (const declaration of readDeclarations(element.get('style') ?? '')) {
        found.push({ declaration, order: 0, weight: 5e9 + (declaration.important ? 1e10 : 0) })
      }
    }
    found.sort((one, two) => one.weight - two.weight || one.order - two.order)
    let custom: ReadonlyMap<string, string> = parent?.custom ?? new Map()
    const variables = found.filter(item => item.declaration.name.startsWith('--'))
    if (variables.length > 0) {
      const own = new Map(custom)
      for (const { declaration } of variables) own.set(declaration.name, declaration.value)
      for (const [name, value] of own) {
        // One that is made of itself would never end; it keeps what stood around the element.
        const text = filled(value, own)
        if (text === undefined) own.delete(name)
        else own.set(name, text)
      }
      custom = own
    }
    const page = parent?.container === undefined ? this.page : { ...this.page, container: parent.container }
    const values = new Map<string, string>()
    for (const { declaration } of found) {
      if (declaration.name.startsWith('--')) continue
      const value = filled(declaration.value, custom)
      if (value === undefined) continue
      for (const [name, part] of expand(declaration.name, value)) this.set(values, name, part, parent)
    }
    const style = new Style(values, custom, parent, this.font(values, parent, page), page)
    if (!pseudo && CONTAINS.test(`${values.get('container-type') ?? ''} ${values.get('container') ?? ''}`)) {
      style.container = roomOf(element, style, this.window.width)
    }
    return style
  }

  private set(values: Map<string, string>, name: string, value: string, parent: Style | null): void {
    const given = value === 'inherit' || (value === 'unset' && INHERITED.has(name)) ? parent?.get(name) : value
    if (given === undefined || given === 'initial' || given === 'unset' || given.startsWith('revert')) values.delete(name)
    else values.set(name, given)
  }

  private font(values: ReadonlyMap<string, string>, parent: Style | null, page: PageMeasure): number {
    const around = parent?.font ?? this.page.root
    const words = values.get('font-size')?.toLowerCase()
    if (!words) return around
    const named = SIZES[words]
    if (named) return named * this.scale
    if (words === 'smaller') return around / 1.2
    if (words === 'larger') return around * 1.2
    if (words.endsWith('%')) return around * (parseFloat(words) / 100 || 1)
    // Letters in fixed units grow with the reader's own size; the others already have.
    const plain = readFixed(words, { ...page, font: around / this.scale, root: 16 })
    return plain === undefined ? around : Math.max(1, plain * this.scale)
  }
}

/** Looks that older pages write as attributes. */
const hints = (element: HtmlElement): Declaration[] => {
  const found: Declaration[] = []
  const give = (name: string, value: string | undefined, unit = ''): void => {
    if (value) found.push({ name, value: /^\d+$/.test(value) ? value + unit : value, important: false })
  }
  if (element.tag === 'svg') return found
  if (/^(?:img|table|td|th|video|canvas|iframe|hr|input|col)$/.test(element.tag)) {
    give('width', element.get('width'), 'px')
    if (element.tag !== 'table') give('height', element.get('height'), 'px')
  }
  if (/^(?:table|tr|td|th|body)$/.test(element.tag)) give('background-color', element.get('bgcolor'))
  if (element.tag === 'font') give('color', element.get('color'))
  if (element.tag === 'table') {
    give('border-spacing', element.get('cellspacing'), 'px')
    give('border', element.has('border') && element.get('border') !== '0' ? '1px solid #808080' : undefined)
  }
  if (element.tag === 'td' || element.tag === 'th') {
    const table = element.closest(item => item.tag === 'table')
    give('padding', table?.get('cellpadding'), 'px')
    give('border', table?.has('border') && table.get('border') !== '0' ? '1px solid #808080' : undefined)
    give('vertical-align', element.get('valign'))
  }
  if (element.get('dir') === 'rtl' || element.get('dir') === 'ltr') give('direction', element.get('dir'))
  return found
}
