// Generated from the wireframe and HTML drawing engine. See renderers/drawing.rollup.config.mjs.
/*! Zod
MIT License

Copyright (c) 2025 Colin McDonnell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
var DrawingRenderer = (function (exports) {
    'use strict';

    const NAME_CHARS = /* @__PURE__ */ (() => (60))();
    const designName = /* @__PURE__ */ (() => ((brief)=>{
        const start = brief.trim().split(/[:;,!?\n\u3001\u3002\uff0c\uff1a\uff1b]/, 1)[0].trim();
        if (start.length <= NAME_CHARS) return start;
        const cut = start.slice(0, NAME_CHARS + 1);
        return cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : NAME_CHARS);
    }))();
    const ENTITIES = /* @__PURE__ */ (() => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;'
    }))();
    const escaped$1 = /* @__PURE__ */ (() => ((words)=>words.replace(/[&<>"]/g, (sign)=>ENTITIES[sign])))();
    const starterWebsite = /* @__PURE__ */ (() => (({ language, title })=>`<!DOCTYPE html>\n<html lang="${escaped$1(language)}">\n<head>\n<meta charset="utf-8">\n` + '<meta name="viewport" content="width=device-width, initial-scale=1">\n' + `<title>${escaped$1(title)}</title>\n</head>\n<body>\n</body>\n</html>\n`))();

    const starterWireframe = /* @__PURE__ */ (() => ((labels)=>{
        const title = JSON.stringify(labels.title);
        const file = (documentType, id, body)=>`documentType: ${documentType}\nspecVersion: "1.1"\nid: ${id}\n${body}`;
        return {
            formatVersion: 1,
            type: 'wireframe',
            settings: {
                mode: 'card'
            },
            files: {
                'content/manifest.yaml': file('manifest', 'manifest', `manifest: {projectId: wireframe, name: ${title}, schemaVersion: "1.1"}\n`),
                'content/sitemap.yaml': file('sitemap', 'sitemap', `defaultTemplate: main
routes:
  - {id: home, path: /, page: home}
`),
                'content/templates.yaml': file('templates', 'templates', `templates:
  main:
    layout: {type: stack, gap: 0, padding: 0, align: stretch}
    regions:
      - id: header
        kind: persistent
        role: header
        layout: {type: row, gap: 16, padding: 16, align: center, justify: space-between}
        children:
          - {id: brand, component: heading, props: {text: ${title}, level: 4}}
      - id: main
        kind: slot
        role: main
        layout: {type: stack, gap: 40, padding: 32, align: stretch}
`),
                'content/pages/home.yaml': file('page', 'home', `page:
  id: home
  name: ${JSON.stringify(labels.home)}
  template: main
  viewport: {device: web}
  slots:
    - slotId: main
      content: []
`)
            }
        };
    }))();

    const siblings = /* @__PURE__ */ (() => ((element)=>element.parent?.elements ?? [
            element
        ]))();
    const nth = /* @__PURE__ */ (() => ((words)=>{
        const text = words.trim().toLowerCase().replace(/\s+/g, '');
        if (text === 'odd') return (place)=>place % 2 === 1;
        if (text === 'even') return (place)=>place % 2 === 0;
        const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(text);
        if (!match) return (place)=>place === Number(text);
        const step = match[1] === '' || match[1] === '+' ? 1 : match[1] === '-' ? -1 : Number(match[1]);
        const start = Number(match[2] ?? 0);
        return (place)=>step === 0 ? place === start : (place - start) % step === 0 && (place - start) / step >= 0;
    }))();
    const placed = /* @__PURE__ */ (() => ((words, of, back)=>{
        const fits = nth(words ?? '1');
        return (element)=>{
            const all = of(element);
            const place = all.indexOf(element);
            return fits(back ? all.length - place : place + 1);
        };
    }))();
    const alike = /* @__PURE__ */ (() => ((element)=>siblings(element).filter((item)=>item.tag === element.tag)))();
    const NEVER = /* @__PURE__ */ (() => (new Set([
        'hover',
        'focus',
        'active',
        'visited',
        'focus-visible',
        'focus-within',
        'invalid',
        'user-invalid',
        'autofill',
        'fullscreen',
        'modal',
        'popover-open'
    ])))();
    const states = /* @__PURE__ */ (() => ({
        root: (element)=>element.parent === null,
        target: (element)=>element.isTarget,
        empty: (element)=>element.children.every((child)=>child.kind === 'text' && child.text === ''),
        'only-child': (element)=>siblings(element).length === 1,
        'only-of-type': (element)=>alike(element).length === 1,
        link: (element)=>element.tag === 'a' && element.has('href'),
        'any-link': (element)=>element.tag === 'a' && element.has('href'),
        checked: (element)=>element.has('checked') || element.has('selected'),
        disabled: (element)=>element.has('disabled'),
        enabled: (element)=>/^(?:input|button|select|textarea)$/.test(element.tag) && !element.has('disabled'),
        required: (element)=>element.has('required'),
        'placeholder-shown': (element)=>element.has('placeholder') && !(element.tag === 'textarea' ? element.text : element.get('value'))
    }))();
    const named = /* @__PURE__ */ (() => ((name, words)=>{
        if (NEVER.has(name)) return {
            test: ()=>false,
            weight: 100
        };
        const state = states[name];
        if (state) return {
            test: state,
            weight: 100
        };
        if (name === 'first-child') return {
            test: placed('1', siblings, false),
            weight: 100
        };
        if (name === 'last-child') return {
            test: placed('1', siblings, true),
            weight: 100
        };
        if (name === 'first-of-type') return {
            test: placed('1', alike, false),
            weight: 100
        };
        if (name === 'last-of-type') return {
            test: placed('1', alike, true),
            weight: 100
        };
        if (name === 'nth-child') return {
            test: placed(words, siblings, false),
            weight: 100
        };
        if (name === 'nth-last-child') return {
            test: placed(words, siblings, true),
            weight: 100
        };
        if (name === 'nth-of-type') return {
            test: placed(words, alike, false),
            weight: 100
        };
        if (name === 'nth-last-of-type') return {
            test: placed(words, alike, true),
            weight: 100
        };
        if (name === 'not' || name === 'is' || name === 'where' || name === 'matches') {
            const inner = readSelectors(words ?? '');
            const any = (element)=>inner.some((selector)=>matches(element, selector));
            const weight = name === 'where' ? 0 : Math.max(0, ...inner.map((selector)=>selector.weight));
            return {
                test: name === 'not' ? (element)=>!any(element) : any,
                weight
            };
        }
        if (name === 'has') {
            const inner = splitSelectors(words ?? '').map((item)=>{
                const joint = /^[>+~]/.exec(item)?.[0] ?? '';
                return {
                    joint,
                    selector: readSelector(joint ? item.slice(1) : item)
                };
            });
            const holds = (element)=>inner.some(({ joint, selector })=>{
                    if (!selector) return false;
                    const all = siblings(element);
                    const after = all.slice(all.indexOf(element) + 1);
                    if (joint === '>') return element.elements.some((item)=>matches(item, selector));
                    if (joint === '+') return after.slice(0, 1).some((item)=>matches(item, selector));
                    if (joint === '~') return after.some((item)=>matches(item, selector));
                    return element.elements.some((item)=>item.first((one)=>matches(one, selector)) !== undefined);
                });
            return {
                test: holds,
                weight: Math.max(0, ...inner.map((item)=>item.selector?.weight ?? 0))
            };
        }
        return {
            test: ()=>false,
            weight: 100
        };
    }))();
    const attribute = /* @__PURE__ */ (() => ((words)=>{
        const match = /^\s*([^\s~|^$*=]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]*))\s*([is])?)?\s*$/i.exec(words);
        if (!match) return ()=>false;
        const name = match[1].toLowerCase();
        if (!match[2]) return (element)=>element.has(name);
        const small = match[6]?.toLowerCase() === 'i';
        const wanted = match[3] ?? match[4] ?? match[5] ?? '';
        const value = small ? wanted.toLowerCase() : wanted;
        return (element)=>{
            const found = element.get(name);
            if (found === undefined) return false;
            const text = small ? found.toLowerCase() : found;
            switch(match[2]){
                case '=':
                    return text === value;
                case '~=':
                    return text.split(/\s+/).includes(value);
                case '|=':
                    return text === value || text.startsWith(`${value}-`);
                case '^=':
                    return value !== '' && text.startsWith(value);
                case '$=':
                    return value !== '' && text.endsWith(value);
                default:
                    return value !== '' && text.includes(value);
            }
        };
    }))();
    const splitSelectors = /* @__PURE__ */ (() => ((text)=>{
        const parts = [];
        let depth = 0;
        let word = '';
        for (const letter of text){
            if (letter === '(' || letter === '[') depth += 1;
            if (letter === ')' || letter === ']') depth -= 1;
            if (letter === ',' && depth === 0) {
                parts.push(word.trim());
                word = '';
            } else word += letter;
        }
        parts.push(word.trim());
        return parts.filter(Boolean);
    }))();
    const NAME = /* @__PURE__ */ (() => (/^(?:\\.|[\w-]|[^\x00-\x7f])+/))();
    const PSEUDO_ELEMENTS = /* @__PURE__ */ (() => (new Set([
        'before',
        'after',
        'placeholder',
        'first-line',
        'first-letter',
        'marker',
        'selection',
        'backdrop'
    ])))();
    const readSelector = /* @__PURE__ */ (() => ((text)=>{
        const steps = [];
        let step = {
            joint: '',
            tag: '',
            tests: []
        };
        let weight = 0;
        let pseudo = '';
        let used = false;
        let rest = text.trim();
        const name = ()=>{
            const found = NAME.exec(rest);
            if (!found) return null;
            rest = rest.slice(found[0].length);
            return found[0].replace(/\\(.)/g, '$1');
        };
        while(rest){
            const joint = /^\s*([>+~])\s*|^\s+/.exec(rest);
            if (joint) {
                if (!used) return null;
                steps.push(step);
                step = {
                    joint: joint[1] ?? ' ',
                    tag: '',
                    tests: []
                };
                used = false;
                rest = rest.slice(joint[0].length);
                continue;
            }
            const first = rest[0];
            used = true;
            if (first === '*') rest = rest.slice(1);
            else if (first === '.' || first === '#') {
                rest = rest.slice(1);
                const word = name();
                if (!word) return null;
                if (first === '.') step.tests.push((element)=>element.hasClass(word));
                else step.tests.push((element)=>element.get('id') === word);
                step.name ??= first + word;
                weight += first === '.' ? 100 : 10_000;
            } else if (first === '[') {
                const end = rest.indexOf(']');
                if (end < 0) return null;
                step.tests.push(attribute(rest.slice(1, end)));
                weight += 100;
                rest = rest.slice(end + 1);
            } else if (first === ':') {
                const double = rest.startsWith('::');
                rest = rest.slice(double ? 2 : 1);
                const word = name()?.toLowerCase();
                if (!word) return null;
                let inside;
                if (rest.startsWith('(')) {
                    let depth = 0;
                    let end = 0;
                    for(; end < rest.length; end += 1){
                        if (rest[end] === '(') depth += 1;
                        if (rest[end] === ')' && --depth === 0) break;
                    }
                    inside = rest.slice(1, end);
                    rest = rest.slice(end + 1);
                }
                if (double || PSEUDO_ELEMENTS.has(word)) {
                    pseudo = word;
                    weight += 1;
                } else {
                    const state = named(word, inside);
                    step.tests.push(state.test);
                    weight += state.weight;
                }
            } else {
                const word = name();
                if (!word) return null;
                step.tag = word.toLowerCase();
                weight += 1;
            }
        }
        if (!used) return null;
        return {
            steps: [
                ...steps,
                step
            ],
            weight,
            pseudo
        };
    }))();
    const readSelectors = /* @__PURE__ */ (() => ((text)=>splitSelectors(text).map(readSelector).filter((item)=>item !== null)))();
    const fits = /* @__PURE__ */ (() => ((element, step)=>(step.tag === '' || step.tag === element.tag.toLowerCase()) && step.tests.every((test)=>test(element))))();
    const matches = /* @__PURE__ */ (() => ((element, selector)=>{
        const from = (at, index)=>{
            const step = selector.steps[index];
            if (!fits(at, step)) return false;
            if (index === 0) return true;
            if (step.joint === '>') return at.parent !== null && from(at.parent, index - 1);
            if (step.joint === ' ') {
                for(let above = at.parent; above; above = above.parent)if (from(above, index - 1)) return true;
                return false;
            }
            const before = siblings(at).slice(0, siblings(at).indexOf(at));
            if (step.joint === '+') return before.length > 0 && from(before[before.length - 1], index - 1);
            return before.some((item)=>from(item, index - 1));
        };
        return from(element, selector.steps.length - 1);
    }))();
    const readDeclarations = /* @__PURE__ */ (() => ((text)=>{
        const found = [];
        let depth = 0;
        let quote = '';
        let word = '';
        const finish = ()=>{
            const middle = word.indexOf(':');
            if (middle > 0) {
                const name = word.slice(0, middle).trim();
                const value = word.slice(middle + 1).trim();
                const important = /!\s*important$/i.test(value);
                found.push({
                    name: name.startsWith('--') ? name : name.toLowerCase(),
                    value: important ? value.replace(/\s*!\s*important$/i, '') : value,
                    important
                });
            }
            word = '';
        };
        for (const letter of text){
            if (quote) {
                if (letter === quote) quote = '';
            } else if (letter === '"' || letter === "'") quote = letter;
            else if (letter === '(') depth += 1;
            else if (letter === ')') depth -= 1;
            else if (letter === ';' && depth <= 0) {
                finish();
                continue;
            }
            word += letter;
        }
        finish();
        return found;
    }))();
    const RANGE = /* @__PURE__ */ (() => (/^(?:([\d.]+)(px|em|rem)\s*(<=?)\s*)?(width|height)\s*(?:(<=?|>=?)\s*([\d.]+)(px|em|rem))?$/))();
    const mediaFits = /* @__PURE__ */ (() => ((words, window)=>words.split(',').some((part)=>{
            const text = part.trim().toLowerCase();
            if (!text) return true;
            const turned = /^not\s/.test(text);
            const fits = text.replace(/^(?:not|only)\s+/, '').split(/\s+and\s+/).every((item)=>{
                const word = item.trim();
                if (word === 'screen' || word === 'all') return true;
                if (!word.startsWith('(')) return false;
                const inside = word.slice(1, -1);
                const range = RANGE.exec(inside);
                if (range) {
                    const size = window[range[4]];
                    const low = range[1] ? Number(range[1]) * (range[2] === 'px' ? 1 : 16) : null;
                    const bound = range[6] ? Number(range[6]) * (range[7] === 'px' ? 1 : 16) : null;
                    return (low === null || low <= size) && (bound === null || (range[5].startsWith('<') ? size <= bound : size >= bound));
                }
                const [name, value = ''] = inside.split(':').map((piece)=>piece.trim());
                const size = parseFloat(value) * (/r?em$/.test(value) ? 16 : 1);
                switch(name){
                    case 'min-width':
                        return window.width >= size;
                    case 'max-width':
                        return window.width <= size;
                    case 'min-height':
                        return window.height >= size;
                    case 'max-height':
                        return window.height <= size;
                    case 'orientation':
                        return value === (window.width > window.height ? 'landscape' : 'portrait');
                    case 'prefers-color-scheme':
                        return value === 'light';
                    case 'prefers-reduced-motion':
                        return value === 'reduce' || value === '';
                    case 'color':
                        return true;
                    default:
                        return false;
                }
            });
            return fits !== turned;
        })))();
    const readStylesheet = /* @__PURE__ */ (() => ((source, window, order = 0)=>{
        const rules = [];
        const text = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').replace(/<!--|-->/g, ' ');
        const read = (part, layered)=>{
            let at = 0;
            while(at < part.length){
                const open = part.indexOf('{', at);
                const end = part.indexOf(';', at);
                if (open < 0) return;
                if (end >= 0 && end < open && part.slice(at, end).trim().startsWith('@')) {
                    at = end + 1;
                    continue;
                }
                let depth = 0;
                let close = open;
                for(; close < part.length; close += 1){
                    if (part[close] === '{') depth += 1;
                    if (part[close] === '}' && --depth === 0) break;
                }
                const head = part.slice(at, open).trim().replace(/^[;}\s]+/, '');
                const inside = part.slice(open + 1, close);
                at = close + 1;
                if (!head.startsWith('@')) {
                    const declarations = readDeclarations(inside);
                    if (declarations.length === 0) continue;
                    for (const selector of readSelectors(head)){
                        rules.push({
                            selector,
                            declarations,
                            order: order + rules.length,
                            ...layered ? {
                                layered
                            } : {}
                        });
                    }
                    continue;
                }
                const name = /^@([\w-]+)/.exec(head)?.[1]?.toLowerCase();
                const words = head.slice((name ?? '').length + 1).trim();
                if (name === 'layer') read(inside, true);
                else if (name === 'supports' || name === 'media' && mediaFits(words, window)) read(inside, layered);
            }
        };
        read(text, false);
        return rules;
    }))();

    const splitWords = /* @__PURE__ */ (() => ((text, separator)=>{
        const parts = [];
        let depth = 0;
        let quote = '';
        let word = '';
        for (const letter of text){
            if (quote) {
                if (letter === quote) quote = '';
            } else if (letter === '"' || letter === "'") quote = letter;
            else if (letter === '(') depth += 1;
            else if (letter === ')') depth -= 1;
            else if (depth === 0 && (letter === separator || separator === ' ' && /\s/.test(letter))) {
                if (word.trim()) parts.push(word.trim());
                word = '';
                continue;
            }
            word += letter;
        }
        if (word.trim()) parts.push(word.trim());
        return parts;
    }))();
    const isPart = /* @__PURE__ */ (() => ((length)=>typeof length === 'object' && 'part' in length))();
    const plain = /* @__PURE__ */ (() => ((part, plus)=>part === 0 ? plus : plus === 0 ? {
            part
        } : {
            part,
            plus
        }))();
    const each = /* @__PURE__ */ (() => ((length, change)=>{
        if (typeof length === 'number' || isPart(length)) return change(length);
        return 'least' in length ? {
            least: length.least.map(change)
        } : {
            most: length.most.map(change)
        };
    }))();
    const sum = /* @__PURE__ */ (() => ((one, two)=>{
        if (typeof one === 'object' && !isPart(one)) return each(one, (item)=>sum(item, two));
        if (typeof two === 'object' && !isPart(two)) return each(two, (item)=>sum(one, item));
        const parts = [
            one,
            two
        ].map((item)=>typeof item === 'number' ? {
                part: 0,
                plus: item
            } : {
                plus: 0,
                ...item
            });
        return plain(parts[0].part + parts[1].part, (parts[0].plus ?? 0) + (parts[1].plus ?? 0));
    }))();
    const times = /* @__PURE__ */ (() => ((length, factor)=>{
        if (typeof length === 'number') return length * factor;
        if (isPart(length)) return plain(length.part * factor, (length.plus ?? 0) * factor);
        const items = ('least' in length ? length.least : length.most).map((item)=>times(item, factor));
        return 'least' in length === factor >= 0 ? {
            least: items
        } : {
            most: items
        };
    }))();
    const pick = /* @__PURE__ */ (() => ((kind, items)=>{
        const numbers = items.filter((item)=>typeof item === 'number');
        const known = numbers.length > 0 ? [
            kind === 'min' ? Math.min(...numbers) : Math.max(...numbers)
        ] : [];
        const all = [
            ...items.filter((item)=>typeof item !== 'number'),
            ...known
        ];
        if (all.length === 1) return all[0];
        return kind === 'min' ? {
            least: all
        } : {
            most: all
        };
    }))();
    const UNITS = /* @__PURE__ */ (() => ({
        px: ()=>1,
        pt: ()=>96 / 72,
        pc: ()=>16,
        in: ()=>96,
        cm: ()=>96 / 2.54,
        mm: ()=>9.6 / 2.54,
        em: (measure)=>measure.font,
        rem: (measure)=>measure.root,
        ex: (measure)=>measure.font * 0.5,
        ch: (measure)=>measure.font * 0.55,
        lh: (measure)=>measure.font * 1.2,
        vw: (measure)=>measure.width / 100,
        vh: (measure)=>measure.height / 100,
        vmin: (measure)=>Math.min(measure.width, measure.height) / 100,
        vmax: (measure)=>Math.max(measure.width, measure.height) / 100,
        cqi: (measure)=>(measure.container ?? measure.width) / 100,
        cqw: (measure)=>(measure.container ?? measure.width) / 100
    }))();
    for (const unit of [
        'vw',
        'vh',
        'vmin',
        'vmax'
    ]){
        for (const kind of [
            's',
            'l',
            'd'
        ])UNITS[kind + unit] = UNITS[unit];
    }
    const NUMBER = /* @__PURE__ */ (() => (/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i))();
    const readLength = /* @__PURE__ */ (() => ((text, measure)=>{
        const words = text.trim().toLowerCase();
        const number = NUMBER.exec(words);
        if (number) {
            const value = Number(number[1]);
            if (!Number.isFinite(value)) return undefined;
            if (number[2] === '%') return value === 0 ? {
                part: 0
            } : {
                part: value / 100
            };
            if (number[2] === '') return value === 0 ? 0 : undefined;
            const unit = UNITS[number[2]];
            return unit && value * unit(measure);
        }
        const inside = /^(-?)(?:-webkit-)?(calc|min|max|clamp)\((.*)\)$/s.exec(words);
        if (!inside) return undefined;
        const value = inside[2] === 'calc' ? readSum(inside[3], measure) : readChoice(inside[2], splitWords(inside[3], ',').map((item)=>readSum(item, measure)));
        if (value === undefined || typeof value === 'string') return undefined;
        return inside[1] ? times(value, -1) : value;
    }))();
    const readChoice = /* @__PURE__ */ (() => ((kind, items)=>{
        const lengths = items.map((item)=>typeof item === 'string' ? Number(item) : item);
        if (lengths.length === 0 || lengths.some((item)=>item === undefined)) return undefined;
        const known = lengths;
        if (kind !== 'clamp') return pick(kind, known);
        if (known.length !== 3) return undefined;
        return pick('max', [
            known[0],
            pick('min', [
                known[1],
                known[2]
            ])
        ]);
    }))();
    const tokens = /* @__PURE__ */ (() => ((text)=>{
        const found = [];
        let at = 0;
        const words = text.trim();
        while(at < words.length){
            const rest = words.slice(at);
            const space = /^\s+/.exec(rest);
            if (space) {
                at += space[0].length;
                continue;
            }
            const before = found[found.length - 1];
            const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z%]*/i.exec(rest);
            const signed = /^[+-]/.test(rest);
            if (number && (!signed || before === undefined || /^[-+*/]$/.test(before))) {
                found.push(number[0]);
                at += number[0].length;
                continue;
            }
            const group = /^(?:-?[a-z-]+)?\(/i.exec(rest);
            if (group) {
                let depth = 0;
                let end = 0;
                for(; end < rest.length; end += 1){
                    if (rest[end] === '(') depth += 1;
                    if (rest[end] === ')' && --depth === 0) break;
                }
                found.push(rest.slice(0, end + 1));
                at += end + 1;
                continue;
            }
            found.push(rest[0]);
            at += 1;
        }
        return found;
    }))();
    const readTerm = /* @__PURE__ */ (() => ((word, measure)=>{
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(word)) return word;
        if (word.startsWith('(')) return readSum(word.slice(1, -1), measure);
        if (word === 'pi') return String(Math.PI);
        return readLength(word, measure);
    }))();
    const readSum = /* @__PURE__ */ (() => ((text, measure)=>{
        const words = tokens(text);
        let at = 0;
        const product = ()=>{
            let value = readTerm(words[at++] ?? '', measure);
            while(value !== undefined && (words[at] === '*' || words[at] === '/')){
                const sign = words[at];
                const next = readTerm(words[at + 1] ?? '', measure);
                at += 2;
                if (next === undefined) return undefined;
                if (typeof value === 'string' && typeof next === 'string') {
                    value = String(sign === '*' ? Number(value) * Number(next) : Number(value) / Number(next));
                } else if (typeof next === 'string') {
                    value = times(value, sign === '*' ? Number(next) : 1 / Number(next));
                } else if (typeof value === 'string' && sign === '*') value = times(next, Number(value));
                else return undefined;
            }
            return value;
        };
        let total = product();
        while(total !== undefined && (words[at] === '+' || words[at] === '-')){
            const sign = words[at++] === '+' ? 1 : -1;
            const next = product();
            if (next === undefined) return undefined;
            if (typeof total === 'string' && typeof next === 'string') total = String(Number(total) + sign * Number(next));
            else total = sum(Number(total) === 0 ? 0 : total, typeof next === 'string' ? 0 : times(next, sign));
        }
        return at < words.length ? undefined : total;
    }))();
    const lengthAt = /* @__PURE__ */ (() => ((length, whole)=>{
        if (length === undefined || typeof length === 'number') return length;
        if (isPart(length)) return whole * length.part + (length.plus ?? 0);
        const items = ('least' in length ? length.least : length.most).map((item)=>lengthAt(item, whole));
        return 'least' in length ? Math.min(...items) : Math.max(...items);
    }))();
    const readFixed = /* @__PURE__ */ (() => ((text, measure)=>{
        const length = text === undefined ? undefined : readLength(text, measure);
        return typeof length === 'number' ? length : undefined;
    }))();
    const readAngle = /* @__PURE__ */ (() => ((text)=>{
        const match = /^([+-]?[\d.]+)(deg|rad|turn|grad)?$/i.exec(text.trim());
        if (!match) return undefined;
        const value = Number(match[1]);
        if (!Number.isFinite(value)) return undefined;
        const unit = (match[2] ?? 'deg').toLowerCase();
        return unit === 'rad' ? value * 180 / Math.PI : unit === 'turn' ? value * 360 : unit === 'grad' ? value * 0.9 : value;
    }))();

    const NAMES$1 = /* @__PURE__ */ (() => ('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 ' + 'black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 ' + 'chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff ' + 'darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 ' + 'darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 ' + 'darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f ' + 'darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 ' + 'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' + 'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 ' + 'honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa ' + 'lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff ' + 'lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 ' + 'lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' + 'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 ' + 'mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 ' + 'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 ' + 'mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 ' + 'olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 ' + 'paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' + 'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 ' + 'saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 ' + 'skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 ' + 'tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff ' + 'whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32 transparent 00000000 canvas ffffff canvastext 000000 ' + 'buttonface efefef buttontext 000000 linktext 0000ee graytext 808080 field ffffff fieldtext 000000'))();
    const names = /* @__PURE__ */ (() => (new Map()))();
    NAMES$1.split(' ').forEach((word, index, words)=>{
        if (index % 2 === 0) names.set(word, `#${words[index + 1]}`);
    });
    const hexOf = /* @__PURE__ */ (() => ((channels)=>{
        const pairs = channels.map((channel)=>Math.round(Math.max(0, Math.min(1, channel)) * 255).toString(16).padStart(2, '0'));
        return `#${pairs.slice(0, 3).join('')}${pairs[3] === 'ff' ? '' : pairs[3]}`;
    }))();
    const channelsOf = /* @__PURE__ */ (() => ((hex)=>{
        const pair = (index)=>parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
        return [
            pair(0),
            pair(1),
            pair(2),
            hex.length > 7 ? pair(3) : 1
        ];
    }))();
    const share$1 = /* @__PURE__ */ (() => ((word, whole)=>word === 'none' ? 0 : word.endsWith('%') ? Number(word.slice(0, -1)) / 100 : Number(word) / whole))();
    const curve = /* @__PURE__ */ (() => ((value)=>value <= 0.0031308 ? 12.92 * value : 1.055 * Math.max(0, value) ** (1 / 2.4) - 0.055))();
    const oklab = /* @__PURE__ */ (() => ((light, green, blue, alpha)=>{
        const long = (light + 0.3963377774 * green + 0.2158037573 * blue) ** 3;
        const middle = (light - 0.1055613458 * green - 0.0638541728 * blue) ** 3;
        const short = (light - 0.0894841775 * green - 1.291485548 * blue) ** 3;
        return [
            curve(4.0767416621 * long - 3.3077115913 * middle + 0.2309699292 * short),
            curve(-1.2684380046 * long + 2.6097574011 * middle - 0.3413193965 * short),
            curve(-0.0041960863 * long - 0.7034186147 * middle + 1.707614701 * short),
            alpha
        ];
    }))();
    const hsl = /* @__PURE__ */ (() => ((hue, saturation, light, alpha)=>{
        const reach = saturation * Math.min(light, 1 - light);
        const channel = (offset)=>{
            const place = (offset + (hue % 360 + 360) % 360 / 30) % 12;
            return light - reach * Math.max(-1, Math.min(place - 3, 9 - place, 1));
        };
        return [
            channel(0),
            channel(8),
            channel(4),
            alpha
        ];
    }))();
    const readColor = /* @__PURE__ */ (() => ((text, current)=>{
        const words = text.trim().toLowerCase();
        if (words === 'currentcolor') return current;
        const named = names.get(words);
        if (named) return named;
        if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(words)) {
            return words.length > 5 ? words : `#${[
            ...words.slice(1)
        ].map((digit)=>digit + digit).join('')}`;
        }
        const made = /^([a-z-]+)\((.*)\)$/s.exec(words);
        if (!made) return undefined;
        if (made[1] === 'color-mix') return mixed(splitWords(made[2], ','), current);
        const parts = made[2].split(/[\s,/]+/).filter(Boolean);
        const alpha = parts.length > 3 ? share$1(parts[3], 1) : 1;
        const channels = channelsFrom(made[1], parts, alpha);
        return channels && channels.every(Number.isFinite) ? hexOf(channels) : undefined;
    }))();
    const channelsFrom = /* @__PURE__ */ (() => ((kind, parts, alpha)=>{
        if (parts.length < 3) return undefined;
        const [one, two, three] = parts;
        const hue = (word)=>parseFloat(word) * (word.endsWith('turn') ? 360 : word.endsWith('rad') ? 180 / Math.PI : 1);
        if (kind === 'rgb' || kind === 'rgba') return [
            share$1(one, 255),
            share$1(two, 255),
            share$1(three, 255),
            alpha
        ];
        if (kind === 'hsl' || kind === 'hsla') return hsl(hue(one), share$1(two, 100), share$1(three, 100), alpha);
        if (kind === 'oklab') return oklab(share$1(one, 1), share$1(two, 1), share$1(three, 1), alpha);
        if (kind !== 'oklch') return undefined;
        const reach = two.endsWith('%') ? share$1(two, 1) * 0.4 : share$1(two, 1);
        const turn = (three === 'none' ? 0 : hue(three)) * Math.PI / 180;
        return oklab(share$1(one, 1), reach * Math.cos(turn), reach * Math.sin(turn), alpha);
    }))();
    const mixed = /* @__PURE__ */ (() => ((parts, current)=>{
        const sides = parts.slice(1).map((part)=>{
            const words = splitWords(part, ' ');
            const amount = words.find((word)=>word.endsWith('%'));
            const color = readColor(words.filter((word)=>word !== amount).join(' '), current);
            return color ? {
                color: channelsOf(color),
                amount: amount ? parseFloat(amount) / 100 : undefined
            } : undefined;
        });
        const [one, two] = sides;
        if (!one || !two) return undefined;
        const first = one.amount ?? (two.amount === undefined ? 0.5 : 1 - two.amount);
        const second = two.amount ?? 1 - first;
        const whole = first + second;
        if (!(whole > 0)) return undefined;
        const solid = (one.color[3] * first + two.color[3] * second) / whole;
        const channel = (index)=>solid === 0 ? 0 : (one.color[index] * one.color[3] * first + two.color[index] * two.color[3] * second) / whole / solid;
        return hexOf([
            channel(0),
            channel(1),
            channel(2),
            solid * Math.min(1, whole)
        ]);
    }))();
    const isClear = /* @__PURE__ */ (() => ((color)=>color === undefined || color.length > 7 && color.endsWith('00')))();

    const SIDES$1 = /* @__PURE__ */ (() => ([
        'top',
        'right',
        'bottom',
        'left'
    ]))();
    const four = /* @__PURE__ */ (() => ((words)=>{
        const [top = '0', right = top, bottom = top, left = right] = words;
        return [
            top,
            right,
            bottom,
            left
        ];
    }))();
    const LINES = /* @__PURE__ */ (() => (new Set([
        'none',
        'hidden',
        'solid',
        'dashed',
        'dotted',
        'double',
        'groove',
        'ridge',
        'inset',
        'outset'
    ])))();
    const isColor = /* @__PURE__ */ (() => ((word)=>readColor(word, '#000000') !== undefined))();
    const line = /* @__PURE__ */ (() => ((value)=>{
        const found = {
            width: 'medium',
            style: 'none',
            color: 'currentcolor'
        };
        for (const word of splitWords(value, ' ')){
            if (LINES.has(word.toLowerCase())) found.style = word.toLowerCase();
            else if (isColor(word)) found.color = word;
            else found.width = word;
        }
        return found;
    }))();
    const edge = /* @__PURE__ */ (() => ((sides, value)=>{
        const { width, style, color } = line(value);
        return sides.flatMap((side)=>[
                [
                    `border-${side}-width`,
                    width
                ],
                [
                    `border-${side}-style`,
                    style
                ],
                [
                    `border-${side}-color`,
                    color
                ]
            ]);
    }))();
    const SIZE = /* @__PURE__ */ (() => (String.raw`[\d.]+(?:px|r?em|%|pt|vw|vh|ch)|(?:xx?-)?(?:small|large)|medium|smaller|larger`))();
    const FONT_SIZES = /* @__PURE__ */ (() => (new RegExp(String.raw`^(?:${SIZE}|(?:calc|clamp|min|max)\(.*\))(?:\/(.+))?$`, 'i')))();
    const font = /* @__PURE__ */ (() => ((value)=>{
        const words = splitWords(value, ' ');
        const at = words.findIndex((word)=>FONT_SIZES.test(word));
        if (at < 0) return [];
        const [size = '', height] = splitWords(words[at], '/');
        const before = words.slice(0, at);
        return [
            [
                'font-size',
                size
            ],
            [
                'line-height',
                height ?? 'normal'
            ],
            [
                'font-family',
                words.slice(at + 1).join(' ')
            ],
            [
                'font-style',
                before.find((word)=>/^(?:italic|oblique)$/i.test(word)) ?? 'normal'
            ],
            [
                'font-weight',
                before.find((word)=>/^(?:bold|bolder|lighter|\d+)$/i.test(word)) ?? '400'
            ]
        ];
    }))();
    const flex = /* @__PURE__ */ (() => ((value)=>{
        const words = splitWords(value, ' ');
        if (value === 'none') return [
            [
                'flex-grow',
                '0'
            ],
            [
                'flex-shrink',
                '0'
            ],
            [
                'flex-basis',
                'auto'
            ]
        ];
        if (value === 'auto') return [
            [
                'flex-grow',
                '1'
            ],
            [
                'flex-shrink',
                '1'
            ],
            [
                'flex-basis',
                'auto'
            ]
        ];
        const numbers = words.filter((word)=>/^[\d.]+$/.test(word));
        const basis = words.find((word)=>!/^[\d.]+$/.test(word)) ?? (numbers.length > 2 ? numbers[2] : '0%');
        return [
            [
                'flex-grow',
                numbers[0] ?? '1'
            ],
            [
                'flex-shrink',
                numbers[1] ?? '1'
            ],
            [
                'flex-basis',
                basis
            ]
        ];
    }))();
    const background = /* @__PURE__ */ (() => ((value)=>{
        const layers = splitWords(value, ',');
        const images = [];
        let color = 'transparent';
        let size = 'auto';
        let clip = 'border-box';
        layers.forEach((layer)=>{
            const [front = '', back = ''] = splitWords(layer.replace(/\s*\/\s*/g, ' / '), '/');
            if (back) size = splitWords(back, ' ').filter((word)=>/^(?:cover|contain|auto|[\d.]+\S*)$/.test(word)).join(' ');
            for (const word of [
                ...splitWords(front, ' '),
                ...splitWords(back, ' ')
            ]){
                if (/^(?:-webkit-)?(?:[a-z-]*gradient|url|image-set)\(/i.test(word)) images.push(word);
                else if (word === 'text') clip = 'text';
                else if (isColor(word)) color = word;
            }
        });
        return [
            [
                'background-color',
                color
            ],
            [
                'background-image',
                images.join(', ') || 'none'
            ],
            [
                'background-size',
                size
            ],
            [
                'background-clip',
                clip
            ]
        ];
    }))();
    const line2 = /* @__PURE__ */ (() => ((value)=>{
        const [start = 'auto', end = 'auto'] = splitWords(value.replace(/\//g, ' / '), '/');
        return [
            start,
            end
        ];
    }))();
    const two = /* @__PURE__ */ (() => ((value)=>{
        const [first = value, second = first] = splitWords(value, ' ');
        return [
            first,
            second
        ];
    }))();
    const pair = /* @__PURE__ */ (() => ((value, first, second)=>{
        const [one, other] = two(value);
        return [
            [
                first,
                one
            ],
            [
                second,
                other
            ]
        ];
    }))();
    const radius = /* @__PURE__ */ (() => ((value)=>{
        const [top, right, bottom, left] = four(splitWords(splitWords(value, '/')[0] ?? '0', ' '));
        return [
            [
                'border-top-left-radius',
                top
            ],
            [
                'border-top-right-radius',
                right
            ],
            [
                'border-bottom-right-radius',
                bottom
            ],
            [
                'border-bottom-left-radius',
                left
            ]
        ];
    }))();
    const area = /* @__PURE__ */ (() => ((value)=>{
        const words = splitWords(value.replace(/\//g, ' / '), '/');
        if (words.length === 1 && !/^(?:auto|span|-?\d)/.test(words[0])) return [
            [
                'grid-area',
                words[0]
            ]
        ];
        return [
            [
                'grid-row-start',
                words[0] ?? 'auto'
            ],
            [
                'grid-column-start',
                words[1] ?? 'auto'
            ],
            [
                'grid-row-end',
                words[2] ?? 'auto'
            ],
            [
                'grid-column-end',
                words[3] ?? 'auto'
            ]
        ];
    }))();
    const sidesOf = /* @__PURE__ */ (() => ((value, name)=>{
        const values = four(splitWords(value, ' '));
        return SIDES$1.map((side, index)=>[
                name(side),
                values[index]
            ]);
    }))();
    const LOGICAL = /* @__PURE__ */ (() => ({
        'inline-size': 'width',
        'block-size': 'height',
        'min-inline-size': 'min-width',
        'max-inline-size': 'max-width',
        'min-block-size': 'min-height',
        'max-block-size': 'max-height',
        'margin-inline-start': 'margin-left',
        'margin-inline-end': 'margin-right',
        'margin-block-start': 'margin-top',
        'margin-block-end': 'margin-bottom',
        'padding-inline-start': 'padding-left',
        'padding-inline-end': 'padding-right',
        'padding-block-start': 'padding-top',
        'padding-block-end': 'padding-bottom',
        'inset-inline-start': 'left',
        'inset-inline-end': 'right',
        'inset-block-start': 'top',
        'inset-block-end': 'bottom',
        'grid-row-gap': 'row-gap',
        'grid-column-gap': 'column-gap',
        'word-wrap': 'overflow-wrap',
        '-webkit-box-shadow': 'box-shadow',
        '-webkit-background-clip': 'background-clip',
        '-webkit-text-fill-color': 'text-fill-color',
        'border-start-start-radius': 'border-top-left-radius',
        'border-start-end-radius': 'border-top-right-radius',
        'border-end-start-radius': 'border-bottom-left-radius',
        'border-end-end-radius': 'border-bottom-right-radius',
        'text-decoration': 'text-decoration-line'
    }))();
    const WIDE = /* @__PURE__ */ (() => (/^(?:inherit|initial|unset|revert|revert-layer)$/i))();
    const PARTS = /* @__PURE__ */ (() => ({
        margin: SIDES$1.map((side)=>`margin-${side}`),
        padding: SIDES$1.map((side)=>`padding-${side}`),
        inset: [
            ...SIDES$1
        ],
        border: SIDES$1.flatMap((side)=>[
                `border-${side}-width`,
                `border-${side}-style`,
                `border-${side}-color`
            ]),
        background: [
            'background-color',
            'background-image'
        ],
        gap: [
            'row-gap',
            'column-gap'
        ],
        flex: [
            'flex-grow',
            'flex-shrink',
            'flex-basis'
        ],
        overflow: [
            'overflow-x',
            'overflow-y'
        ],
        font: [
            'font-size',
            'line-height',
            'font-family',
            'font-style',
            'font-weight'
        ],
        'border-radius': [
            'border-top-left-radius',
            'border-top-right-radius',
            'border-bottom-right-radius',
            'border-bottom-left-radius'
        ],
        'list-style': [
            'list-style-type'
        ],
        outline: [
            'outline-width',
            'outline-style',
            'outline-color'
        ]
    }))();
    const expandOne = /* @__PURE__ */ (() => ((name, value)=>{
        switch(name){
            case 'margin':
            case 'padding':
                return sidesOf(value, (side)=>`${name}-${side}`);
            case 'inset':
                return sidesOf(value, (side)=>side);
            case 'margin-inline':
            case 'padding-inline':
                {
                    const kind = name.slice(0, -7);
                    return pair(value, `${kind}-left`, `${kind}-right`);
                }
            case 'margin-block':
            case 'padding-block':
                {
                    const kind = name.slice(0, -6);
                    return pair(value, `${kind}-top`, `${kind}-bottom`);
                }
            case 'inset-inline':
                return pair(value, 'left', 'right');
            case 'inset-block':
                return pair(value, 'top', 'bottom');
            case 'border':
                return edge(SIDES$1, value);
            case 'border-inline':
                return edge([
                    'left',
                    'right'
                ], value);
            case 'border-block':
                return edge([
                    'top',
                    'bottom'
                ], value);
            case 'border-inline-start':
                return edge([
                    'left'
                ], value);
            case 'border-inline-end':
                return edge([
                    'right'
                ], value);
            case 'border-block-start':
                return edge([
                    'top'
                ], value);
            case 'border-block-end':
                return edge([
                    'bottom'
                ], value);
            case 'border-top':
            case 'border-right':
            case 'border-bottom':
            case 'border-left':
                return edge([
                    name.slice(7)
                ], value);
            case 'border-width':
            case 'border-style':
            case 'border-color':
                return sidesOf(value, (side)=>`border-${side}-${name.slice(7)}`);
            case 'border-radius':
                return radius(value);
            case 'outline':
                {
                    const { width, style, color } = line(value);
                    return [
                        [
                            'outline-width',
                            width
                        ],
                        [
                            'outline-style',
                            style
                        ],
                        [
                            'outline-color',
                            color
                        ]
                    ];
                }
            case 'background':
                return background(value);
            case 'font':
                return font(value);
            case 'flex':
                return flex(value);
            case 'flex-flow':
                {
                    const words = splitWords(value, ' ');
                    return [
                        [
                            'flex-direction',
                            words.find((word)=>/^(?:row|column)/.test(word)) ?? 'row'
                        ],
                        [
                            'flex-wrap',
                            words.find((word)=>word.includes('wrap')) ?? 'nowrap'
                        ]
                    ];
                }
            case 'gap':
            case 'grid-gap':
                return pair(value, 'row-gap', 'column-gap');
            case 'overflow':
                return pair(value, 'overflow-x', 'overflow-y');
            case 'place-items':
                return pair(value, 'align-items', 'justify-items');
            case 'place-content':
                return pair(value, 'align-content', 'justify-content');
            case 'place-self':
                return pair(value, 'align-self', 'justify-self');
            case 'grid-column':
                return [
                    [
                        'grid-column-start',
                        line2(value)[0]
                    ],
                    [
                        'grid-column-end',
                        line2(value)[1]
                    ]
                ];
            case 'grid-row':
                return [
                    [
                        'grid-row-start',
                        line2(value)[0]
                    ],
                    [
                        'grid-row-end',
                        line2(value)[1]
                    ]
                ];
            case 'grid-area':
                return area(value);
            case 'grid-template':
            case 'grid':
                {
                    const [rows = 'none', columns = 'none'] = splitWords(value.replace(/\//g, ' / '), '/');
                    return [
                        [
                            'grid-template-rows',
                            rows
                        ],
                        [
                            'grid-template-columns',
                            columns
                        ]
                    ];
                }
            case 'list-style':
                {
                    const words = splitWords(value, ' ');
                    const type = words.find((word)=>!/^(?:inside|outside)$/.test(word) && !word.startsWith('url('));
                    return [
                        [
                            'list-style-type',
                            type ?? 'disc'
                        ]
                    ];
                }
            case 'text-decoration-line':
                return [
                    [
                        name,
                        splitWords(value, ' ').filter((word)=>/^(?:underline|line-through|overline|none)$/.test(word)).join(' ') || 'none'
                    ]
                ];
            default:
                return [
                    [
                        name,
                        value
                    ]
                ];
        }
    }))();
    const known = /* @__PURE__ */ (() => (new Map()))();
    const expand = /* @__PURE__ */ (() => ((written, value)=>{
        const key = `${written}:${value}`;
        const found = known.get(key);
        if (found) return found;
        const name = LOGICAL[written] ?? written;
        const pairs = WIDE.test(value) ? (PARTS[name] ?? [
            name
        ]).map((part)=>[
                part,
                value.toLowerCase()
            ]) : expandOne(name, value);
        if (known.size > 5_000) known.clear();
        known.set(key, pairs);
        return pairs;
    }))();

    const colorOf = /* @__PURE__ */ (() => ((style)=>{
        const own = style.own('color');
        const around = style.parent ? colorOf(style.parent) : '#000000';
        return own === undefined ? around : readColor(own, around) ?? around;
    }))();
    const lengthOf = /* @__PURE__ */ (() => ((style, name)=>{
        const value = style.get(name);
        return value === undefined ? undefined : readLength(value, style.measure);
    }))();
    const fixedOf = /* @__PURE__ */ (() => ((style, name)=>readFixed(style.get(name), style.measure)))();
    const LINE_WIDTHS = /* @__PURE__ */ (() => ({
        thin: 1,
        medium: 3,
        thick: 5
    }))();
    const edgeOf = /* @__PURE__ */ (() => ((style, name)=>{
        const kind = style.word(`${name}-style`, 'none');
        if (kind === 'none' || kind === 'hidden') return null;
        const words = style.word(`${name}-width`, 'medium');
        const width = LINE_WIDTHS[words] ?? readFixed(words, style.measure) ?? 0;
        if (width <= 0) return null;
        const color = readColor(style.get(`${name}-color`) ?? 'currentcolor', colorOf(style)) ?? '#000000';
        return {
            width,
            color,
            ...kind === 'dashed' || kind === 'dotted' ? {
                dashed: true
            } : {}
        };
    }))();
    const edgesOf = /* @__PURE__ */ (() => ((style)=>{
        const edges = SIDES$1.map((side)=>edgeOf(style, `border-${side}`));
        return edges.some(Boolean) ? edges : undefined;
    }))();
    const paddingOf = /* @__PURE__ */ (() => ((style)=>{
        const sides = SIDES$1.map((side)=>lengthOf(style, `padding-${side}`) ?? 0);
        return sides.some((side)=>side !== 0) ? sides : undefined;
    }))();
    const marginOf = /* @__PURE__ */ (() => ((style)=>{
        const sides = SIDES$1.map((side, index)=>{
            if (style.word(`margin-${side}`) === 'auto') return index % 2 === 0 ? 0 : null;
            return lengthOf(style, `margin-${side}`) ?? 0;
        });
        return sides.some((side)=>side !== 0) ? sides : undefined;
    }))();
    const lean = /* @__PURE__ */ (() => ((box)=>{
        for (const key of Object.keys(box))if (box[key] === undefined) delete box[key];
        return box;
    }))();
    const HUGS = /* @__PURE__ */ (() => (/^(?:-webkit-|-moz-)?(?:fit|max|min)-content$/))();
    const scrolls = /* @__PURE__ */ (() => ((value)=>value === 'auto' || value === 'scroll'))();
    const measuresOf = /* @__PURE__ */ (() => ((style)=>{
        const padding = paddingOf(style);
        const edges = edgesOf(style);
        const width = lengthOf(style, 'width');
        const box = {
            padding,
            edges,
            margin: marginOf(style),
            width,
            height: lengthOf(style, 'height'),
            minWidth: lengthOf(style, 'min-width'),
            minHeight: lengthOf(style, 'min-height'),
            maxWidth: lengthOf(style, 'max-width'),
            maxHeight: lengthOf(style, 'max-height')
        };
        if (HUGS.test(style.word('width'))) box.fit = true;
        const ratio = splitWords(style.word('aspect-ratio').replace(/\//g, ' / ').replace('auto', ''), '/').map(Number);
        if (ratio.length > 0 && ratio[0] > 0) box.ratio = ratio[0] / (ratio[1] || 1);
        if (scrolls(style.word('overflow-y'))) {
            box.maxHeight = undefined;
            if (typeof box.height === 'number') {
                box.minHeight ??= box.height;
                box.height = undefined;
            }
        }
        const measured = [
            box.width,
            box.height,
            box.minWidth,
            box.minHeight,
            box.maxWidth,
            box.maxHeight,
            lengthOf(style, 'flex-basis')
        ];
        if (style.word('box-sizing') !== 'border-box' && (padding || edges) && measured.some((item)=>item !== undefined)) {
            box.inner = true;
        }
        return box;
    }))();
    const SIDE_ANGLES = /* @__PURE__ */ (() => ({
        top: 0,
        right: 90,
        bottom: 180,
        left: 270
    }))();
    const angleOf = /* @__PURE__ */ (() => ((words)=>{
        if (!words.startsWith('to ')) return readAngle(words);
        const sides = words.slice(3).trim().split(/\s+/);
        if (sides.length < 2) return SIDE_ANGLES[sides[0]];
        const right = sides.includes('right');
        return sides.includes('top') ? right ? 45 : 315 : right ? 135 : 225;
    }))();
    const blendOf = /* @__PURE__ */ (() => ((words, style)=>{
        const match = /^(?:-webkit-)?(linear|radial|conic)-gradient\((.*)\)$/is.exec(words.trim());
        if (!match) return undefined;
        const parts = splitWords(match[2], ',');
        const angle = match[1].toLowerCase() === 'linear' ? angleOf(parts[0]?.toLowerCase() ?? '') : undefined;
        const current = colorOf(style);
        const stops = [];
        for (const part of parts){
            const pieces = splitWords(part, ' ');
            const color = pieces.map((piece)=>readColor(piece, current)).find(Boolean);
            if (!color) continue;
            const places = pieces.map((piece)=>readLength(piece, style.measure)).filter((place)=>typeof place === 'object' && 'part' in place);
            if (places.length === 0) stops.push({
                color,
                offset: undefined
            });
            else places.forEach((place)=>stops.push({
                    color,
                    offset: Math.max(0, Math.min(1, place.part))
                }));
        }
        if (stops.length < 2) return undefined;
        stops[0].offset ??= 0;
        stops[stops.length - 1].offset ??= 1;
        stops.forEach((stop, index)=>{
            if (stop.offset !== undefined) return;
            const next = stops.findIndex((item, place)=>place > index && item.offset !== undefined);
            const before = stops[index - 1].offset;
            stop.offset = before + (stops[next].offset - before) / (next - index + 1);
        });
        let least = 0;
        const placed = stops.map((stop)=>{
            least = Math.max(least, stop.offset);
            return {
                color: stop.color,
                offset: least
            };
        });
        return {
            angle: angle ?? 180,
            stops: placed
        };
    }))();
    const imagesOf = /* @__PURE__ */ (() => ((style)=>{
        const value = style.get('background-image');
        return value === undefined || value === 'none' ? [] : splitWords(value, ',');
    }))();
    const paintsWords = /* @__PURE__ */ (() => ((style)=>style.word('background-clip') === 'text'))();
    const inkOf = /* @__PURE__ */ (() => ((style)=>{
        const fill = style.get('text-fill-color');
        const color = fill && readColor(fill, colorOf(style)) || colorOf(style);
        if (!isClear(color)) return color;
        for(let above = style; above; above = above.parent){
            if (!paintsWords(above)) continue;
            const from = above;
            const blend = imagesOf(from).map((words)=>blendOf(words, from)).find(Boolean);
            if (blend) return blend.stops[0].color;
        }
        return color;
    }))();
    const shadowsOf = /* @__PURE__ */ (() => ((style)=>{
        const value = style.word('box-shadow', 'none');
        if (value === 'none') return undefined;
        const shadows = splitWords(value, ',').flatMap((words)=>{
            const pieces = splitWords(words, ' ');
            if (pieces.includes('inset')) return [];
            const lengths = pieces.map((piece)=>readFixed(piece, style.measure)).filter((item)=>item !== undefined);
            if (lengths.length < 2) return [];
            const color = pieces.map((piece)=>readColor(piece, colorOf(style))).find(Boolean) ?? colorOf(style);
            const [x, y, blur = 0, spread = 0] = lengths;
            return isClear(color) ? [] : [
                {
                    x: x,
                    y: y,
                    blur,
                    spread,
                    color
                }
            ];
        });
        return shadows.length > 0 ? shadows : undefined;
    }))();
    const ringOf = /* @__PURE__ */ (() => ((style)=>{
        for (const words of splitWords(style.get('box-shadow') ?? '', ',')){
            const pieces = splitWords(words, ' ');
            if (!pieces.includes('inset')) continue;
            const lengths = pieces.map((piece)=>readFixed(piece, style.measure)).filter((item)=>item !== undefined);
            const [x, y, blur = 0, spread = 0] = lengths;
            if (x !== 0 || y !== 0 || blur !== 0 || spread <= 0) continue;
            const color = pieces.map((piece)=>readColor(piece, colorOf(style))).find(Boolean) ?? colorOf(style);
            if (!isClear(color)) return {
                width: spread,
                color,
                offset: -spread
            };
        }
        return undefined;
    }))();
    const CORNERS = /* @__PURE__ */ (() => ([
        'top-left',
        'top-right',
        'bottom-right',
        'bottom-left'
    ]))();
    const looksOf = /* @__PURE__ */ (() => ((style)=>{
        const corners = CORNERS.map((corner)=>lengthOf(style, `border-${corner}-radius`) ?? 0);
        const fill = readColor(style.get('background-color') ?? 'transparent', colorOf(style));
        const blends = paintsWords(style) ? [] : imagesOf(style).map((words)=>blendOf(words, style)).filter((item)=>item !== undefined);
        const outline = edgeOf(style, 'outline');
        const opacity = Number(style.get('opacity')?.replace(/^([\d.]+)%$/, (_, part)=>String(Number(part) / 100)) ?? 1);
        const clips = [
            style.word('overflow-x'),
            style.word('overflow-y')
        ].some((item)=>item === 'hidden' || item === 'clip');
        const hidden = style.word('visibility') === 'hidden';
        return {
            corners: corners.some((corner)=>corner !== 0) ? corners : undefined,
            fill: isClear(fill) || paintsWords(style) ? undefined : fill,
            blends: blends.length > 0 ? blends : undefined,
            shadows: shadowsOf(style),
            clips: clips || undefined,
            outline: outline ? {
                ...outline,
                offset: fixedOf(style, 'outline-offset') ?? 0
            } : ringOf(style),
            opacity: hidden ? 0 : Number.isFinite(opacity) && opacity < 1 ? Math.max(0, opacity) : undefined,
            silent: hidden || undefined
        };
    }))();
    const plus = /* @__PURE__ */ (() => ((one, two)=>{
        if (one === 0) return two;
        if (two === 0 || typeof two !== 'number') return one;
        if (typeof one === 'number') return one + two;
        return 'part' in one ? {
            part: one.part,
            plus: (one.plus ?? 0) + two
        } : one;
    }))();
    const placeOf$1 = /* @__PURE__ */ (() => ((style)=>{
        const position = style.word('position', 'static');
        const box = {};
        const depth = Number(style.get('z-index'));
        if (Number.isFinite(depth) && depth !== 0) box.depth = Math.max(-1e6, Math.min(1e6, Math.trunc(depth)));
        let across = 0;
        let down = 0;
        if (position !== 'static') box.holds = true;
        if (position === 'absolute' || position === 'fixed') box.place = SIDES$1.map((side)=>lengthOf(style, side) ?? null);
        if (position === 'relative') {
            const [top, right, bottom, left] = SIDES$1.map((side)=>lengthOf(style, side));
            across = typeof left === 'number' ? left : typeof right === 'number' ? -right : 0;
            down = typeof top === 'number' ? top : typeof bottom === 'number' ? -bottom : 0;
        }
        const moved = style.word('translate', 'none');
        const moves = moved === 'none' ? [] : [
            `translate(${moved.split(/\s+/).join(',')})`
        ];
        for (const part of [
            ...splitWords(style.word('transform'), ' '),
            ...moves
        ]){
            const match = /^(translate[xy]?|translate3d|rotatez?)\((.*)\)$/.exec(part);
            if (!match) continue;
            box.holds = true;
            const values = splitWords(match[2], ',');
            if (match[1].startsWith('rotate')) {
                box.turn = readAngle(values[0] ?? '') || undefined;
                continue;
            }
            const lengths = values.map((value)=>readLength(value, style.measure) ?? 0);
            if (match[1] !== 'translatey') across = plus(lengths[0] ?? 0, across);
            if (match[1] !== 'translatex') down = plus(lengths[match[1] === 'translatey' ? 0 : 1] ?? 0, down);
        }
        if (across !== 0 || down !== 0) box.shift = [
            across,
            down
        ];
        return lean(box);
    }))();
    const JUSTIFY = /* @__PURE__ */ (() => ({
        center: 'center',
        end: 'end',
        'flex-end': 'end',
        right: 'end',
        'space-between': 'between',
        'space-around': 'around',
        'space-evenly': 'evenly'
    }))();
    const justifyOf = /* @__PURE__ */ (() => ((value)=>JUSTIFY[value.replace(/^(?:un)?safe /, '')]))();
    const ALIGN = /* @__PURE__ */ (() => ({
        center: 'center',
        end: 'end',
        'flex-end': 'end',
        'self-end': 'end',
        start: 'start',
        'flex-start': 'start',
        'self-start': 'start',
        stretch: 'stretch',
        baseline: 'baseline',
        'first baseline': 'baseline'
    }))();
    const alignOf = /* @__PURE__ */ (() => ((value)=>ALIGN[value.replace(/^(?:un)?safe /, '')]))();
    const gapsOf = /* @__PURE__ */ (() => ((style)=>{
        const gaps = [
            fixedOf(style, 'row-gap') ?? 0,
            fixedOf(style, 'column-gap') ?? 0
        ];
        return gaps.some((gap)=>gap > 0) ? gaps : undefined;
    }))();
    const isBackwards = /* @__PURE__ */ (() => ((style)=>style.word('direction') === 'rtl'))();
    const wordsOf$1 = /* @__PURE__ */ (() => ((style)=>{
        const align = style.word('text-align', 'start');
        if (align === 'center' || align === '-webkit-center') return 'center';
        if (align === 'end') return 'end';
        if (align === 'right') return isBackwards(style) ? undefined : 'end';
        return align === 'left' && isBackwards(style) ? 'end' : undefined;
    }))();
    const lineOf = /* @__PURE__ */ (() => ((style)=>{
        const value = style.word('line-height', 'normal');
        if (value === 'normal') return style.font * 1.2;
        if (/^[\d.]+$/.test(value)) return style.font * Number(value);
        if (value.endsWith('%')) return style.font * parseFloat(value) / 100;
        const { scale, font, ...page } = style.measure;
        const plain = readFixed(value, {
            ...page,
            root: 16,
            scale: 1,
            font: font / scale
        });
        return plain === undefined ? style.font * 1.2 : plain * scale;
    }))();
    const MONO = /* @__PURE__ */ (() => (/mono|menlo|consolas|courier|fira code|source code|sf mono/i))();
    const SERIF = /* @__PURE__ */ (() => (/(?:^|[^-])\bserif|georgia|times|garamond|palatino|merriweather|playfair|lora|baskerville|cambria/i))();
    const familyOf = /* @__PURE__ */ (() => ((style)=>{
        const first = splitWords(style.get('font-family') ?? '', ',').filter((word)=>!/^(?:inherit|system-ui)$/.test(word));
        const names = first.join(',');
        if (MONO.test(names)) return 'mono';
        return /sans-serif/i.test(names) ? undefined : SERIF.test(names) ? 'serif' : undefined;
    }))();
    const weightOf = /* @__PURE__ */ (() => ((style)=>{
        const words = style.word('font-weight', '400');
        if (words === 'bold') return 700;
        if (words === 'bolder') return 700;
        if (words === 'lighter') return 300;
        return words === 'normal' ? 400 : Number(words) || 400;
    }))();
    const runOf = /* @__PURE__ */ (() => ((style)=>{
        const lines = style.word('text-decoration-line');
        const spacing = readFixed(style.get('letter-spacing'), style.measure);
        const weight = weightOf(style);
        const family = familyOf(style);
        return {
            size: style.font,
            color: inkOf(style),
            ...weight === 400 ? {} : {
                weight
            },
            ...family ? {
                family
            } : {},
            .../^(?:italic|oblique)/.test(style.word('font-style')) ? {
                italic: true
            } : {},
            ...lines.includes('underline') ? {
                underline: true
            } : {},
            ...lines.includes('line-through') ? {
                strike: true
            } : {},
            ...spacing ? {
                spacing
            } : {}
        };
    }))();
    const stoodIn = /* @__PURE__ */ (() => ((box, justify)=>{
        if (box.layout === 'row' || box.layout === 'grid') return box;
        if (box.layout === 'column') return {
            ...box,
            justify: box.justify ?? justify
        };
        const { runs, line, words, single, cut, layout, justify: inner, children, ...outside } = box;
        return {
            ...outside,
            layout: 'column',
            justify,
            children: [
                lean({
                    layout,
                    runs,
                    line,
                    words,
                    single,
                    cut,
                    justify: inner,
                    children
                })
            ]
        };
    }))();

    const share = /* @__PURE__ */ (() => ((words)=>/^[\d.]+fr$/.test(words) ? parseFloat(words) : undefined))();
    const trackOf = /* @__PURE__ */ (() => ((words, measure)=>{
        const part = share(words);
        if (part !== undefined) return part > 0 ? {
            share: part
        } : {
            size: 0
        };
        const range = /^minmax\((.*)\)$/s.exec(words);
        if (range) {
            const [low = '', high = ''] = splitWords(range[1], ',');
            const most = share(high);
            const least = readLength(low, measure);
            if (most !== undefined) return {
                share: most || 1,
                ...least === undefined ? {} : {
                    least
                }
            };
            const size = readLength(high, measure) ?? least;
            return size === undefined ? {
                auto: true
            } : {
                size
            };
        }
        const size = readLength(words, measure);
        return size === undefined ? {
            auto: true
        } : {
            size
        };
    }))();
    const columnsOf = /* @__PURE__ */ (() => ((box, style)=>{
        const measure = style.measure;
        const words = splitWords((style.get('grid-template-columns') ?? 'none').replace(/\[[^\]]*\]/g, ' '), ' ');
        const tracks = [];
        for (const word of words){
            const repeat = /^repeat\((.*)\)$/s.exec(word);
            if (!repeat) {
                if (word !== 'none' && word !== 'subgrid') tracks.push(trackOf(word, measure));
                continue;
            }
            const [count = '', ...rest] = splitWords(repeat[1], ',');
            const inside = splitWords(rest.join(','), ' ');
            if (count.startsWith('auto-f')) {
                const track = trackOf(inside[0] ?? '1fr', measure);
                const least = 'share' in track ? track.least : 'size' in track ? track.size : undefined;
                box.columns = {
                    least: least ?? 160,
                    ...count === 'auto-fill' ? {
                        keep: true
                    } : {}
                };
            } else {
                for(let turn = 0; turn < Math.min(200, Number(count) || 1); turn += 1){
                    tracks.push(...inside.map((item)=>trackOf(item, measure)));
                }
            }
        }
        if (tracks.length > 0) {
            box.tracks = tracks;
            delete box.columns;
        }
        const rows = splitWords((style.get('grid-template-rows') ?? 'none').replace(/\[[^\]]*\]/g, ' '), ' ').map((word)=>readLength(word, measure));
        if (rows.some((row)=>typeof row === 'number')) box.rowHeights = rows.map((row)=>typeof row === 'number' ? row : 0);
        const areas = new Map();
        const lines = [
            ...(style.get('grid-template-areas') ?? '').matchAll(/"([^"]*)"|'([^']*)'/g)
        ];
        lines.forEach((line, row)=>{
            (line[1] ?? line[2] ?? '').trim().split(/\s+/).forEach((name, column)=>{
                const known = areas.get(name);
                if (!known) areas.set(name, {
                    row: row + 1,
                    column: column + 1,
                    rows: 1,
                    span: 1
                });
                else {
                    known.rows = Math.max(known.rows, row + 2 - known.row);
                    known.span = Math.max(known.span, column + 2 - known.column);
                }
            });
        });
        const most = Math.max(0, ...[
            ...areas.values()
        ].map((area)=>area.column + area.span - 1));
        if (most > 0 && !box.tracks && !box.columns) box.tracks = Array.from({
            length: most
        }, ()=>({
                share: 1
            }));
        return areas;
    }))();
    const lines = /* @__PURE__ */ (() => ((start, end, count)=>{
        const line = (words)=>{
            if (!/^-?\d+$/.test(words)) return undefined;
            const value = Number(words);
            return value < 0 ? count + 2 + value : value;
        };
        const wide = (words)=>{
            const match = /^span\s+(\d+)$/.exec(words);
            return match ? Number(match[1]) : undefined;
        };
        const from = line(start);
        const into = line(end);
        if (from !== undefined && into !== undefined) return {
            from: Math.min(from, into),
            span: Math.abs(into - from) || 1
        };
        const span = wide(start) ?? wide(end);
        if (from !== undefined) return {
            from,
            ...span ? {
                span
            } : {}
        };
        if (into !== undefined) return {
            from: Math.max(1, into - (span ?? 1)),
            ...span ? {
                span
            } : {}
        };
        return span ? {
            span
        } : {};
    }))();
    const HALF = /* @__PURE__ */ (() => ([
        0,
        null,
        0,
        null
    ]))();
    const standsInGrid = /* @__PURE__ */ (() => ((child, style, grid, areas, places)=>{
        const area = areas.get(style.get('grid-area') ?? '');
        if (area) Object.assign(child, area);
        else {
            const word = (name)=>style.word(`grid-${name}`, 'auto');
            const across = lines(word('column-start'), word('column-end'), grid.tracks?.length ?? 1);
            const down = lines(word('row-start'), word('row-end'), grid.rowHeights?.length ?? 1);
            if (across.from) child.column = across.from;
            if (across.span) child.span = across.span;
            if (down.from) child.row = down.from;
            if (down.span) child.rows = down.span;
        }
        child.stand = alignOf(style.word('align-self'));
        const own = style.word('justify-self', 'auto');
        const place = alignOf(own === 'auto' ? places : own);
        if (!place || place === 'stretch') return;
        if (child.width === undefined) child.fit = true;
        if (child.margin?.some((side)=>side === null)) return;
        const [top = 0, right = 0, bottom = 0, left = 0] = child.margin ?? [];
        if (place === 'center') child.margin = child.margin ? [
            top,
            null,
            bottom,
            null
        ] : HALF;
        if (place === 'end') child.margin = [
            top,
            right,
            bottom,
            null
        ];
        if (place === 'start') child.margin = [
            top,
            null,
            bottom,
            left
        ];
    }))();

    const cellOf$1 = /* @__PURE__ */ (() => ((element, style, grid, whole)=>{
        const box = {};
        const areas = columnsOf(box, grid);
        const beside = element.parent?.elements ?? [
            element
        ];
        const gap = gapsOf(grid)?.[1] ?? 0;
        const even = (count)=>(whole - gap * (count - 1)) / Math.max(1, count);
        if (box.columns) {
            const least = Math.max(1, lengthAt(box.columns.least, whole) ?? whole);
            const fits = Math.max(1, Math.floor((whole + gap) / (least + gap)));
            return even(box.columns.keep ? fits : Math.min(fits, beside.length));
        }
        const { tracks } = box;
        if (!tracks) return grid.word('grid-auto-flow').startsWith('column') ? even(beside.length) : whole;
        const stands = {};
        standsInGrid(stands, style, box, areas, '');
        const sizes = tracks.map((track)=>'size' in track ? lengthAt(track.size, whole) ?? 0 : 0);
        const free = Math.max(0, whole - gap * (tracks.length - 1) - sizes.reduce((sum, size)=>sum + size, 0));
        const parts = tracks.map((track)=>'share' in track ? track.share : 0);
        const shares = parts.some(Boolean) ? parts : tracks.map((track)=>'auto' in track ? 1 : 0);
        const all = shares.reduce((sum, share)=>sum + share, 0) || 1;
        const first = stands.column === undefined ? beside.indexOf(element) % tracks.length : stands.column - 1;
        const span = Math.min(stands.span ?? 1, tracks.length - first);
        let width = gap * (span - 1);
        for(let at = first; at < first + span; at += 1)width += sizes[at] + free * shares[at] / all;
        return width;
    }))();
    const roomOf = /* @__PURE__ */ (() => ((element, style, window)=>{
        const { parent } = style;
        const around = parent && element.parent ? roomOf(element.parent, parent, window) : window;
        const whole = parent?.word('display').endsWith('grid') ? cellOf$1(element, style, parent, around) : around;
        const side = (name)=>lengthAt(lengthOf(style, name), whole) ?? 0;
        const padding = side('padding-left') + side('padding-right');
        const asked = lengthAt(lengthOf(style, 'width'), whole);
        const own = asked ?? whole - side('margin-left') - side('margin-right');
        const most = lengthAt(lengthOf(style, 'max-width'), whole);
        const outer = most === undefined ? own : Math.min(own, most);
        const inner = asked !== undefined && style.word('box-sizing') !== 'border-box' ? outer : outer - padding;
        return Math.max(0, inner);
    }))();

    const BASE = /* @__PURE__ */ (() => (`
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
`))();
    const INHERITED = /* @__PURE__ */ (() => (new Set([
        'color',
        'font-family',
        'font-size',
        'font-style',
        'font-weight',
        'line-height',
        'letter-spacing',
        'text-align',
        'text-transform',
        'text-indent',
        'white-space',
        'list-style-type',
        'visibility',
        'direction',
        'border-collapse',
        'border-spacing',
        'word-break',
        'overflow-wrap',
        'text-fill-color',
        'text-decoration-line'
    ])))();
    const SIZES = /* @__PURE__ */ (() => ({
        'xx-small': 9,
        'x-small': 10,
        small: 13,
        medium: 16,
        large: 18,
        'x-large': 24,
        'xx-large': 32,
        'xxx-large': 48
    }))();
    class Style {
        values;
        custom;
        parent;
        font;
        page;
        room;
        constructor(values, custom, parent, font, page){
            this.values = values;
            this.custom = custom;
            this.parent = parent;
            this.font = font;
            this.page = page;
        }
        get(name) {
            return this.values.get(name) ?? (INHERITED.has(name) ? this.parent?.get(name) : undefined);
        }
        own(name) {
            return this.values.get(name);
        }
        word(name, otherwise = '') {
            return this.get(name)?.toLowerCase() ?? otherwise;
        }
        fill(value) {
            return filled(value, this.custom) ?? '';
        }
        get container() {
            return this.room ?? this.parent?.container;
        }
        set container(width) {
            this.room = width;
        }
        get measure() {
            return {
                ...this.page,
                font: this.font
            };
        }
        bare(changes = []) {
            return new Style(new Map(changes), this.custom, this, this.font, this.page);
        }
    }
    const CONTAINS = /* @__PURE__ */ (() => (/\b(?:inline-)?size\b/i))();
    class RuleBook {
        rank;
        keyed = new Map();
        constructor(rules, rank){
            this.rank = rank;
            for (const rule of rules){
                const last = rule.selector.steps[rule.selector.steps.length - 1];
                const key = last.name ?? (last.tag || '*');
                const list = this.keyed.get(key);
                if (list) list.push(rule);
                else this.keyed.set(key, [
                    rule
                ]);
            }
        }
        find(element, pseudo, into) {
            const keys = [
                '*',
                element.tag.toLowerCase(),
                `#${element.get('id') ?? ''}`,
                ...element.classes.map((name)=>`.${name}`)
            ];
            for (const key of new Set(keys)){
                for (const { selector, declarations, order, layered } of this.keyed.get(key) ?? []){
                    if (selector.pseudo !== pseudo || !matches(element, selector)) continue;
                    for (const declaration of declarations){
                        into.push({
                            declaration,
                            order,
                            weight: selector.weight + (layered ? this.rank - 1 : this.rank) * 1e8 + (declaration.important ? 1e10 : 0)
                        });
                    }
                }
            }
        }
    }
    const VARIABLE = /* @__PURE__ */ (() => (/var\(\s*(--[^\s,)]+)\s*(?:,((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*))?\)/g))();
    const filled = /* @__PURE__ */ (() => ((value, custom, depth = 0)=>{
        if (!value.includes('var(')) return value;
        if (depth > 12) return undefined;
        let missing = false;
        const text = value.replace(VARIABLE, (_, name, otherwise)=>{
            const found = custom.get(name) ?? otherwise?.trim();
            if (found === undefined) missing = true;
            return found ?? '';
        });
        return missing ? undefined : filled(text, custom, depth + 1);
    }))();
    let base = /* @__PURE__ */ (() => (null))();
    class Cascade {
        window;
        scale;
        books;
        page;
        constructor(sheets, window, scale = 1){
            this.window = window;
            this.scale = scale;
            base ??= new RuleBook(readStylesheet(BASE, window), 0);
            let order = 0;
            const rules = sheets.flatMap((sheet)=>{
                const found = readStylesheet(sheet, window, order);
                order += found.length;
                return found;
            });
            this.books = [
                base,
                new RuleBook(rules, 2)
            ];
            this.page = {
                ...window,
                root: 16 * scale,
                scale
            };
        }
        style(element, parent) {
            return this.compute(element, '', parent);
        }
        generated(element, pseudo, parent) {
            const style = this.compute(element, pseudo, parent);
            return pseudo === 'placeholder' || style.own('content') !== undefined ? style : null;
        }
        compute(element, pseudo, parent) {
            const found = [];
            for (const book of this.books)book.find(element, pseudo, found);
            if (!pseudo) {
                for (const declaration of hints(element))found.push({
                    declaration,
                    order: -1,
                    weight: 1e8
                });
                for (const declaration of readDeclarations(element.get('style') ?? '')){
                    found.push({
                        declaration,
                        order: 0,
                        weight: 5e9 + (declaration.important ? 1e10 : 0)
                    });
                }
            }
            found.sort((one, two)=>one.weight - two.weight || one.order - two.order);
            let custom = parent?.custom ?? new Map();
            const variables = found.filter((item)=>item.declaration.name.startsWith('--'));
            if (variables.length > 0) {
                const own = new Map(custom);
                for (const { declaration } of variables)own.set(declaration.name, declaration.value);
                for (const [name, value] of own){
                    const text = filled(value, own);
                    if (text === undefined) own.delete(name);
                    else own.set(name, text);
                }
                custom = own;
            }
            const page = parent?.container === undefined ? this.page : {
                ...this.page,
                container: parent.container
            };
            const values = new Map();
            for (const { declaration } of found){
                if (declaration.name.startsWith('--')) continue;
                const value = filled(declaration.value, custom);
                if (value === undefined) continue;
                for (const [name, part] of expand(declaration.name, value))this.set(values, name, part, parent);
            }
            const style = new Style(values, custom, parent, this.font(values, parent, page), page);
            if (!pseudo && CONTAINS.test(`${values.get('container-type') ?? ''} ${values.get('container') ?? ''}`)) {
                style.container = roomOf(element, style, this.window.width);
            }
            return style;
        }
        set(values, name, value, parent) {
            const given = value === 'inherit' || value === 'unset' && INHERITED.has(name) ? parent?.get(name) : value;
            if (given === undefined || given === 'initial' || given === 'unset' || given.startsWith('revert')) values.delete(name);
            else values.set(name, given);
        }
        font(values, parent, page) {
            const around = parent?.font ?? this.page.root;
            const words = values.get('font-size')?.toLowerCase();
            if (!words) return around;
            const named = SIZES[words];
            if (named) return named * this.scale;
            if (words === 'smaller') return around / 1.2;
            if (words === 'larger') return around * 1.2;
            if (words.endsWith('%')) return around * (parseFloat(words) / 100 || 1);
            const plain = readFixed(words, {
                ...page,
                font: around / this.scale,
                root: 16
            });
            return plain === undefined ? around : Math.max(1, plain * this.scale);
        }
    }
    const hints = /* @__PURE__ */ (() => ((element)=>{
        const found = [];
        const give = (name, value, unit = '')=>{
            if (value) found.push({
                name,
                value: /^\d+$/.test(value) ? value + unit : value,
                important: false
            });
        };
        if (element.tag === 'svg') return found;
        if (/^(?:img|table|td|th|video|canvas|iframe|hr|input|col)$/.test(element.tag)) {
            give('width', element.get('width'), 'px');
            if (element.tag !== 'table') give('height', element.get('height'), 'px');
        }
        if (/^(?:table|tr|td|th|body)$/.test(element.tag)) give('background-color', element.get('bgcolor'));
        if (element.tag === 'font') give('color', element.get('color'));
        if (element.tag === 'table') {
            give('border-spacing', element.get('cellspacing'), 'px');
            give('border', element.has('border') && element.get('border') !== '0' ? '1px solid #808080' : undefined);
        }
        if (element.tag === 'td' || element.tag === 'th') {
            const table = element.closest((item)=>item.tag === 'table');
            give('padding', table?.get('cellpadding'), 'px');
            give('border', table?.has('border') && table.get('border') !== '0' ? '1px solid #808080' : undefined);
            give('vertical-align', element.get('valign'));
        }
        if (element.get('dir') === 'rtl' || element.get('dir') === 'ltr') give('direction', element.get('dir'));
        return found;
    }))();

    const PICTURE = /* @__PURE__ */ (() => (/^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|heic);base64,/i))();
    const DRAWING = /* @__PURE__ */ (() => (/^data:image\/svg\+xml((?:;[^,;]*)*),/i))();
    const wordsOf = /* @__PURE__ */ (() => ((binary)=>decodeURIComponent([
            ...binary
        ].map((letter)=>`%${letter.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''))))();
    const writtenPicture = /* @__PURE__ */ (() => ((address)=>{
        const text = address.trim();
        if (PICTURE.test(text)) return {
            key: text
        };
        const drawing = DRAWING.exec(text);
        if (!drawing) return null;
        const rest = text.slice(drawing[0].length);
        try {
            return {
                svg: /;base64/i.test(drawing[1] ?? '') ? wordsOf(atob(rest.replace(/\s+/g, ''))) : decodeURIComponent(rest)
            };
        } catch  {
            return null;
        }
    }))();
    const drawingSize = /* @__PURE__ */ (() => ((svg)=>{
        const tag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
        const own = (name)=>Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(tag)?.[1]) || undefined;
        const view = (/\sviewBox\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '').trim().split(/[\s,]+/).map(Number);
        const [wide, high] = view.length === 4 && view[2] > 0 && view[3] > 0 ? [
            view[2],
            view[3]
        ] : [
            300,
            150
        ];
        const width = own('width');
        const height = own('height');
        if (width && height) return {
            width,
            height
        };
        if (width) return {
            width,
            height: width * high / wide
        };
        if (height) return {
            width: height * wide / high,
            height
        };
        return {
            width: wide,
            height: high
        };
    }))();

    const PAINTS = /* @__PURE__ */ (() => ([
        'fill',
        'stroke',
        'stroke-width',
        'stroke-dasharray',
        'stroke-dashoffset',
        'stroke-linecap',
        'stroke-linejoin',
        'fill-opacity',
        'stroke-opacity',
        'fill-rule',
        'opacity',
        'stop-color',
        'stop-opacity',
        'font-size',
        'font-weight',
        'font-family',
        'font-style',
        'text-anchor',
        'dominant-baseline',
        'letter-spacing',
        'transform',
        'visibility',
        'clip-path'
    ]))();
    const LEFT_OUT$2 = /* @__PURE__ */ (() => (new Set([
        'script',
        'style',
        'foreignobject',
        'animate',
        'animatetransform',
        'animatemotion',
        'set'
    ])))();
    const escaped = /* @__PURE__ */ (() => ((text)=>text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')))();
    const drawingOf = /* @__PURE__ */ (() => ((root, style, maker)=>{
        const write = (element, own)=>{
            const color = colorOf(own);
            const attributes = new Map(element.attributes);
            for (const name of [
                'style',
                'class',
                ...element === root ? [
                    'width',
                    'height'
                ] : []
            ])attributes.delete(name);
            for (const [name, value] of attributes)if (name.startsWith('on')) attributes.delete(name);
            else if (/currentcolor|var\(/i.test(value)) attributes.set(name, own.fill(value).replace(/currentcolor/gi, color));
            for (const name of PAINTS){
                const value = own.own(name);
                if (value === undefined || element === root && (name === 'opacity' || name === 'transform')) continue;
                const paint = value.replace(/currentcolor/gi, color);
                attributes.set(name, name === 'font-size' ? String(own.font / own.measure.scale) : paint);
            }
            if (element === root && !attributes.has('xmlns')) attributes.set('xmlns', 'http://www.w3.org/2000/svg');
            const words = [
                ...attributes
            ].map(([name, value])=>` ${name}="${escaped(value)}"`).join('');
            const inside = element.children.map((child)=>{
                if (child.kind === 'text') return escaped(child.text);
                if (LEFT_OUT$2.has(child.tag.toLowerCase())) return '';
                const next = maker.styleOf(child, own);
                return next.own('display') === 'none' ? '' : write(child, next);
            }).join('');
            return inside ? `<${element.tag}${words}>${inside}</${element.tag}>` : `<${element.tag}${words}/>`;
        };
        return write(root, style);
    }))();

    const REPLACED = /* @__PURE__ */ (() => (new Set([
        'img',
        'svg',
        'input',
        'textarea',
        'select',
        'meter',
        'progress',
        'video',
        'audio',
        'canvas',
        'iframe',
        'object',
        'embed',
        'hr'
    ])))();
    const center = /* @__PURE__ */ (() => ((children)=>({
            layout: 'column',
            align: 'center',
            justify: 'center',
            children
        })))();
    const wordsIn = /* @__PURE__ */ (() => ((text, style, extra = {})=>({
            runs: [
                {
                    text,
                    ...runOf(style)
                }
            ],
            line: lineOf(style),
            ...extra
        })))();
    const controlOf = /* @__PURE__ */ (() => ((maker, element, style, box)=>{
        switch(element.tag){
            case 'img':
                return imageOf(maker, element, style, box);
            case 'svg':
                return drawingBox(element, style, box, maker);
            case 'input':
                return inputOf(maker, element, style, box);
            case 'textarea':
                return fieldOf(maker, element, style, box, element.text, Number(element.get('rows')) || 2);
            case 'select':
                return selectOf(element, style, box);
            case 'meter':
            case 'progress':
                return barOf(element, box);
            case 'hr':
                return {
                    layout: 'block',
                    silent: true
                };
            default:
                return standIn(maker, element, style, box);
        }
    }))();
    const imageOf = /* @__PURE__ */ (() => ((maker, element, style, box)=>{
        const alt = element.get('alt')?.trim();
        const means = {
            ...box.action ? {} : {
                role: 'image'
            },
            ...alt ? {
                label: alt
            } : {
                silent: true
            }
        };
        const picture = maker.hooks.picture?.(element.get('src') ?? '');
        const size = (name)=>Number(element.get(name)) || undefined;
        if (!picture) {
            const known = box.width !== undefined || box.height !== undefined;
            return {
                ...means,
                ...center(alt ? [
                    wordsIn(alt, style, {
                        words: 'center'
                    })
                ] : []),
                fill: box.fill ?? '#80808022',
                ...known ? {} : {
                    minWidth: size('width') ?? 48,
                    minHeight: size('height') ?? 48
                }
            };
        }
        if ('svg' in picture) {
            const { width: across, height: down } = drawingSize(picture.svg);
            const natural = box.width === undefined && box.height === undefined;
            const width = natural ? {
                width: across
            } : {};
            return {
                ...means,
                ...width,
                ratio: box.ratio ?? across / down,
                drawing: {
                    svg: picture.svg
                }
            };
        }
        const fit = style.word('object-fit');
        const { key, width = size('width'), height = size('height') } = picture;
        return {
            ...means,
            picture: {
                key,
                ...fit === 'cover' || fit === 'contain' ? {
                    fit
                } : {},
                ...width ? {
                    width
                } : {},
                ...height ? {
                    height
                } : {}
            }
        };
    }))();
    const drawingBox = /* @__PURE__ */ (() => ((element, style, box, maker)=>{
        const label = box.label ?? element.elements.find((item)=>item.tag === 'title')?.text.trim();
        const means = label ? {
            role: box.role ?? 'image',
            label
        } : box.action ? {} : {
            silent: true
        };
        const view = (element.get('viewBox') ?? '').split(/[\s,]+/).map(Number);
        const own = (name)=>{
            const value = element.get(name);
            return value && /^[\d.]+(?:px)?$/.test(value) ? parseFloat(value) : undefined;
        };
        const width = box.width ?? own('width');
        const height = box.height ?? own('height');
        const sized = {};
        if (width !== undefined) sized.width = width;
        if (height !== undefined) sized.height = height;
        if (width === undefined && height === undefined) sized.width = {
            part: 1
        };
        if ((width === undefined || height === undefined) && view.length === 4 && view[2] > 0 && view[3] > 0) {
            sized.ratio = view[2] / view[3];
        }
        const stretch = element.get('preserveAspectRatio')?.trim() === 'none' ? {
            stretch: true
        } : {};
        return {
            ...means,
            ...sized,
            drawing: {
                svg: drawingOf(element, style, maker),
                ...stretch
            }
        };
    }))();
    const fieldOf = /* @__PURE__ */ (() => ((maker, element, style, box, value, rows)=>{
        const line = lineOf(style);
        const asked = element.get('placeholder') ?? '';
        const look = value ? style : maker.cascade.generated(element, 'placeholder', style) ?? style;
        const pale = !value && look.own('color') === undefined ? '#757575' : undefined;
        const words = value || asked || ' ';
        const run = {
            text: words,
            ...runOf(look),
            ...pale ? {
                color: pale
            } : {}
        };
        const text = {
            runs: [
                run
            ],
            line,
            ...rows > 1 ? {} : {
                single: true,
                cut: true
            }
        };
        const chars = Number(element.get('size') ?? element.get('cols')) || 20;
        return {
            layout: 'column',
            justify: rows > 1 ? 'start' : 'center',
            clips: true,
            children: [
                text
            ],
            ...box.width === undefined ? {
                minWidth: box.minWidth ?? chars * style.font * 0.5
            } : {},
            ...box.height === undefined && rows > 1 ? {
                minHeight: box.minHeight ?? rows * line + 4
            } : {},
            role: 'field',
            label: box.label ?? ([
                element.get('title') ?? asked,
                value
            ].filter(Boolean).join(': ') || undefined)
        };
    }))();
    const inputOf = /* @__PURE__ */ (() => ((maker, element, style, box)=>{
        const type = (element.get('type') ?? 'text').toLowerCase();
        const value = element.get('value') ?? '';
        if (type === 'submit' || type === 'button' || type === 'reset') {
            return {
                ...center([
                    wordsIn(value || (type === 'reset' ? 'Reset' : 'Submit'), style, {
                        single: true
                    })
                ]),
                role: 'button'
            };
        }
        if (type === 'checkbox' || type === 'radio') {
            if (!element.has('checked')) return {
                layout: 'block'
            };
            if (type === 'radio') {
                const dot = {
                    width: {
                        part: 0.5
                    },
                    ratio: 1,
                    corners: [
                        99,
                        99,
                        99,
                        99
                    ],
                    fill: '#2f6fd0'
                };
                return center([
                    dot
                ]);
            }
            const svg = '<svg viewBox="0 0 12 12"><path d="M2.5 6.5L5 9L9.5 3.5" fill="none" stroke="#ffffff" stroke-width="2"/></svg>';
            return {
                ...center([
                    {
                        drawing: {
                            svg
                        },
                        width: {
                            part: 1
                        },
                        ratio: 1
                    }
                ]),
                fill: '#2f6fd0',
                silent: undefined
            };
        }
        if (type === 'range') return barOf(element, box);
        if (type === 'color') return {
            layout: 'block',
            fill: /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000',
            height: box.height ?? 24
        };
        if (type === 'image') return imageOf(maker, element, style, box);
        return fieldOf(maker, element, style, box, type === 'password' ? '•'.repeat(value.length) : value, 1);
    }))();
    const selectOf = /* @__PURE__ */ (() => ((element, style, box)=>{
        const options = element.all((item)=>item.tag === 'option');
        const chosen = options.find((item)=>item.has('selected')) ?? options[0];
        const text = (item)=>(item.get('label') ?? item.text).trim();
        if (element.has('multiple')) {
            return {
                layout: 'block',
                role: 'field',
                children: options.map((item)=>wordsIn(text(item), style, item.has('selected') ? {
                        fill: '#2f6fd033'
                    } : {}))
            };
        }
        return {
            layout: 'row',
            align: 'center',
            justify: 'between',
            gaps: [
                0,
                6
            ],
            role: 'field',
            label: box.label ?? (chosen ? text(chosen) : undefined),
            children: [
                wordsIn(chosen ? text(chosen) : ' ', style, {
                    single: true,
                    cut: true
                }),
                wordsIn('▾', style, {
                    single: true,
                    silent: true,
                    shrink: 0
                })
            ]
        };
    }))();
    const barOf = /* @__PURE__ */ (() => ((element, box)=>{
        const number = (name, otherwise)=>{
            const value = Number(element.get(name) ?? otherwise);
            return Number.isFinite(value) ? value : otherwise;
        };
        const least = number('min', 0);
        const most = number('max', element.tag === 'input' ? 100 : 1);
        const part = Math.max(0, Math.min(1, (number('value', element.tag === 'input' ? (least + most) / 2 : least) - least) / (most - least || 1)));
        return {
            layout: 'row',
            align: 'stretch',
            fill: '#d1d5db',
            corners: [
                4,
                4,
                4,
                4
            ],
            clips: true,
            edges: undefined,
            padding: undefined,
            width: box.width ?? 160,
            height: box.height ?? 8,
            label: box.label ?? `${Math.round(part * 100)}%`,
            children: [
                {
                    layout: 'block',
                    width: {
                        part
                    },
                    fill: '#2f6fd0'
                }
            ]
        };
    }))();
    const standIn = /* @__PURE__ */ (() => ((maker, element, style, box)=>{
        const poster = element.get('poster');
        const picture = poster ? maker.hooks.picture?.(poster) : null;
        const name = element.get('title') ?? element.get('aria-label') ?? element.get('src')?.split('/').pop() ?? element.tag;
        const size = {
            width: box.width ?? 300,
            height: box.height ?? (element.tag === 'audio' ? 48 : 150),
            maxWidth: box.maxWidth ?? {
                part: 1
            }
        };
        if (picture && 'key' in picture) return {
            ...size,
            picture: {
                ...picture,
                fit: 'cover'
            },
            role: 'image',
            label: name
        };
        const edge = {
            width: 1,
            color: colorOf(style),
            dashed: true
        };
        return {
            ...size,
            ...center([
                wordsIn(name || element.tag, style, {
                    words: 'center'
                })
            ]),
            edges: [
                edge,
                edge,
                edge,
                edge
            ]
        };
    }))();

    const NAMES = /* @__PURE__ */ (() => ('amp=& lt=< gt=> quot=" apos=\' copy=© reg=® trade=™ hellip=… mdash=— ndash=– lsquo=‘ rsquo=’ sbquo=‚ ' + 'ldquo=“ rdquo=” bdquo=„ laquo=« raquo=» lsaquo=‹ rsaquo=› bull=• middot=· sect=§ para=¶ deg=° plusmn=± times=× ' + 'divide=÷ frac12=½ frac14=¼ frac34=¾ sup1=¹ sup2=² sup3=³ micro=µ euro=€ pound=£ yen=¥ cent=¢ curren=¤ ' + 'larr=← uarr=↑ rarr=→ darr=↓ harr=↔ rArr=⇒ lArr=⇐ hArr=⇔ infin=∞ ne=≠ le=≤ ge=≥ asymp=≈ minus=− radic=√ sum=∑ ' + 'prod=∏ part=∂ int=∫ permil=‰ prime=′ Prime=″ dagger=† Dagger=‡ check=✓ cross=✗ star=☆ starf=★ phone=☎ ' + 'spades=♠ clubs=♣ hearts=♥ diams=♦ loz=◊ iexcl=¡ iquest=¿ ordf=ª ordm=º not=¬ macr=¯ acute=´ cedil=¸ uml=¨ ' + 'szlig=ß agrave=à aacute=á acirc=â atilde=ã auml=ä aring=å aelig=æ ccedil=ç egrave=è eacute=é ecirc=ê euml=ë ' + 'igrave=ì iacute=í icirc=î iuml=ï eth=ð ntilde=ñ ograve=ò oacute=ó ocirc=ô otilde=õ ouml=ö oslash=ø ugrave=ù ' + 'uacute=ú ucirc=û uuml=ü yacute=ý thorn=þ yuml=ÿ Agrave=À Aacute=Á Acirc=Â Atilde=Ã Auml=Ä Aring=Å AElig=Æ ' + 'Ccedil=Ç Egrave=È Eacute=É Ecirc=Ê Euml=Ë Igrave=Ì Iacute=Í Icirc=Î Iuml=Ï ETH=Ð Ntilde=Ñ Ograve=Ò Oacute=Ó ' + 'Ocirc=Ô Otilde=Õ Ouml=Ö Oslash=Ø Ugrave=Ù Uacute=Ú Ucirc=Û Uuml=Ü Yacute=Ý THORN=Þ OElig=Œ oelig=œ Scaron=Š ' + 'scaron=š Zcaron=Ž zcaron=ž Ccaron=Č ccaron=č Ecaron=Ě ecaron=ě Rcaron=Ř rcaron=ř Uring=Ů uring=ů alpha=α ' + 'beta=β gamma=γ delta=δ epsilon=ε lambda=λ mu=μ pi=π sigma=σ omega=ω Delta=Δ Omega=Ω Sigma=Σ'))();
    const entities = /* @__PURE__ */ (() => (new Map(NAMES.split(' ').map((pair)=>{
        const middle = pair.indexOf('=');
        return [
            pair.slice(0, middle),
            pair.slice(middle + 1)
        ];
    }))))();
    entities.set('nbsp', '\u00a0');
    entities.set('ensp', '\u2002');
    entities.set('emsp', '\u2003');
    entities.set('thinsp', '\u2009');
    entities.set('zwnj', '\u200c');
    entities.set('zwj', '\u200d');
    entities.set('shy', '\u00ad');
    const letter = /* @__PURE__ */ (() => ((code)=>{
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) return '\ufffd';
        return String.fromCodePoint(code);
    }))();
    const decodeEntities = /* @__PURE__ */ (() => ((text)=>!text.includes('&') ? text : text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z][a-z0-9]*));?/gi, (whole, hex, number, name)=>{
            if (hex) return letter(parseInt(hex, 16));
            if (number) return letter(parseInt(number, 10));
            return entities.get(name) ?? whole;
        })))();

    class HtmlElement {
        tag;
        key;
        kind = 'element';
        attributes = new Map();
        children = [];
        parent = null;
        isTarget = false;
        names = null;
        constructor(tag, key){
            this.tag = tag;
            this.key = key;
        }
        get(name) {
            return this.attributes.get(name);
        }
        has(name) {
            return this.attributes.has(name);
        }
        get classes() {
            const of = this.attributes.get('class') ?? '';
            if (this.names?.of !== of) this.names = {
                of,
                list: of.split(/\s+/).filter(Boolean)
            };
            return this.names.list;
        }
        hasClass(name) {
            return this.classes.includes(name);
        }
        setClass(name, on) {
            if (on === this.hasClass(name)) return;
            this.attributes.set('class', (on ? [
                ...this.classes,
                name
            ] : this.classes.filter((item)=>item !== name)).join(' '));
        }
        setStyle(name, value) {
            const kept = (this.attributes.get('style') ?? '').split(/;(?![^(]*\))/).filter((part)=>part.trim() && part.slice(0, part.indexOf(':')).trim().toLowerCase() !== name);
            if (value) kept.push(`${name}:${value}`);
            this.attributes.set('style', kept.join(';'));
        }
        get elements() {
            return this.children.filter((child)=>child.kind === 'element');
        }
        get text() {
            return this.children.map((child)=>child.kind === 'text' ? child.text : child.text).join('');
        }
        setText(text) {
            this.children = [
                {
                    kind: 'text',
                    text,
                    parent: this
                }
            ];
        }
        append(child) {
            child.parent = this;
            this.children.push(child);
        }
        walk(visit) {
            visit(this);
            for (const child of this.children)if (child.kind === 'element') child.walk(visit);
        }
        all(test) {
            const found = [];
            this.walk((element)=>{
                if (test(element)) found.push(element);
            });
            return found;
        }
        first(test) {
            if (test(this)) return this;
            for (const child of this.children){
                const found = child.kind === 'element' ? child.first(test) : undefined;
                if (found) return found;
            }
            return undefined;
        }
        closest(test) {
            let element = this;
            while(element && !test(element))element = element.parent;
            return element;
        }
    }
    const VOID = /* @__PURE__ */ (() => (new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))))();
    const RAW = /* @__PURE__ */ (() => (new Set([
        'script',
        'style',
        'textarea',
        'title',
        'xmp',
        'template'
    ])))();
    const BLOCKS = /* @__PURE__ */ (() => ('address article aside blockquote div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main ' + 'nav ol p pre section table ul'))();
    const CLOSES = /* @__PURE__ */ (() => (new Map([
        ...BLOCKS.split(' ').map((tag)=>[
                tag,
                {
                    ends: [
                        'p'
                    ],
                    stops: [
                        'td',
                        'th',
                        'button',
                        'li',
                        'div'
                    ]
                }
            ]),
        [
            'li',
            {
                ends: [
                    'li'
                ],
                stops: [
                    'ul',
                    'ol'
                ]
            }
        ],
        [
            'dt',
            {
                ends: [
                    'dt',
                    'dd'
                ],
                stops: [
                    'dl'
                ]
            }
        ],
        [
            'dd',
            {
                ends: [
                    'dt',
                    'dd'
                ],
                stops: [
                    'dl'
                ]
            }
        ],
        [
            'tr',
            {
                ends: [
                    'tr'
                ],
                stops: [
                    'table'
                ]
            }
        ],
        [
            'td',
            {
                ends: [
                    'td',
                    'th'
                ],
                stops: [
                    'tr',
                    'table'
                ]
            }
        ],
        [
            'th',
            {
                ends: [
                    'td',
                    'th'
                ],
                stops: [
                    'tr',
                    'table'
                ]
            }
        ],
        [
            'thead',
            {
                ends: [
                    'thead',
                    'tbody',
                    'tfoot'
                ],
                stops: [
                    'table'
                ]
            }
        ],
        [
            'tbody',
            {
                ends: [
                    'thead',
                    'tbody',
                    'tfoot'
                ],
                stops: [
                    'table'
                ]
            }
        ],
        [
            'tfoot',
            {
                ends: [
                    'thead',
                    'tbody',
                    'tfoot'
                ],
                stops: [
                    'table'
                ]
            }
        ],
        [
            'option',
            {
                ends: [
                    'option'
                ],
                stops: [
                    'select',
                    'optgroup'
                ]
            }
        ],
        [
            'optgroup',
            {
                ends: [
                    'option',
                    'optgroup'
                ],
                stops: [
                    'select'
                ]
            }
        ]
    ])))();
    const TAG = /* @__PURE__ */ (() => (new RegExp([
        /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<[!?][^>]*>/,
        /<\/([a-z][^\s>/]*)[^>]*>/,
        /<([a-z][^\s>/]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/
    ].map((part)=>part.source).join('|'), 'gi')))();
    const ATTRIBUTE = /* @__PURE__ */ (() => (/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g))();
    const attributesOf = /* @__PURE__ */ (() => ((element, words, drawn = false)=>{
        for (const match of words.matchAll(ATTRIBUTE)){
            const name = drawn ? match[1] : match[1].toLowerCase();
            if (!element.attributes.has(name)) {
                element.attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''));
            }
        }
    }))();
    const MOST$1 = /* @__PURE__ */ (() => (30_000))();
    const readHtml = /* @__PURE__ */ (() => ((source)=>{
        let count = 0;
        const root = new HtmlElement('html', count++);
        let open = root;
        let at = 0;
        let complete = true;
        const words = (text, raw = false)=>{
            if (text) open.append({
                kind: 'text',
                text: raw ? text : decodeEntities(text),
                parent: open
            });
        };
        const close = (tag)=>{
            const element = open.closest((item)=>item.tag === tag);
            if (element?.parent) open = element.parent;
        };
        const start = (tag, attributes)=>{
            if (tag === 'html' || tag === 'body' && root.elements.some((item)=>item.tag === 'body')) {
                attributesOf(tag === 'html' ? root : root.elements.find((item)=>item.tag === 'body'), attributes);
                return;
            }
            if (tag === 'body') open = root;
            const rule = CLOSES.get(tag);
            const ended = rule && open.closest((item)=>rule.ends.includes(item.tag) || rule.stops.includes(item.tag));
            if (rule && ended?.parent && rule.ends.includes(ended.tag)) open = ended.parent;
            const element = new HtmlElement(tag, count++);
            open.append(element);
            const drawn = element.closest((item)=>item.tag === 'svg') !== null;
            attributesOf(element, attributes, drawn);
            if (!VOID.has(tag) && !(drawn && /\/\s*$/.test(attributes))) open = element;
        };
        TAG.lastIndex = 0;
        for(let match = TAG.exec(source); match; match = TAG.exec(source)){
            words(source.slice(at, match.index));
            at = TAG.lastIndex;
            if (match[1]) close(match[1].toLowerCase());
            if (!match[2]) continue;
            if (count > MOST$1) {
                complete = false;
                at = source.length;
                break;
            }
            const tag = open.closest((item)=>item.tag === 'svg') ? match[2] : match[2].toLowerCase();
            start(tag, match[3] ?? '');
            if (!RAW.has(tag) || open.tag !== tag) continue;
            const end = source.slice(at).search(new RegExp(`</${tag}[\\s>/]`, 'i'));
            const until = end < 0 ? source.length : at + end;
            words(source.slice(at, until), tag === 'style' || tag === 'script');
            open = open.parent ?? root;
            at = until;
            TAG.lastIndex = until;
        }
        words(source.slice(at));
        return {
            ...sorted(root, count),
            complete
        };
    }))();
    const HEAD = /* @__PURE__ */ (() => (new Set([
        'head',
        'title',
        'meta',
        'link',
        'base',
        'style',
        'script'
    ])))();
    const sorted = /* @__PURE__ */ (() => ((root, key)=>{
        const head = root.elements.find((item)=>item.tag === 'head') ?? null;
        const found = root.elements.find((item)=>item.tag === 'body');
        const body = found ?? new HtmlElement('body', key);
        const loose = root.children.filter((child)=>child !== found && (child.kind === 'text' || !HEAD.has(child.tag)));
        root.children = root.children.filter((child)=>!loose.includes(child));
        if (!found) root.append(body);
        const before = loose.filter((child)=>child.kind === 'element' || child.text.trim());
        before.forEach((child)=>{
            child.parent = body;
        });
        body.children = found ? [
            ...body.children,
            ...before
        ] : before;
        return {
            root,
            body,
            head
        };
    }))();

    const cased = /* @__PURE__ */ (() => ((text, style)=>{
        switch(style.word('text-transform')){
            case 'uppercase':
                return text.toUpperCase();
            case 'lowercase':
                return text.toLowerCase();
            case 'capitalize':
                return text.replace(/(^|[\s(\-"'])(\S)/g, (_, before, letter)=>before + letter.toUpperCase());
            default:
                return text;
        }
    }))();
    class LineMaker {
        bits = [];
        spaced = true;
        words(text, style, extra = {}) {
            const space = style.word('white-space', 'normal');
            const kept = space.startsWith('pre') || space === 'break-spaces';
            let words = cased(text, style).replace(/\r\n?/g, '\n');
            if (space === 'pre-line') words = words.replace(/[ \t\f]*\n[ \t\f]*/g, '\n').replace(/[ \t\f]+/g, ' ');
            else if (!kept) {
                words = words.replace(/[ \t\n\f]+/g, ' ');
                if (this.spaced && words.startsWith(' ')) words = words.slice(1);
            } else words = words.replace(/\t/g, '    ');
            if (!words) return;
            this.spaced = !kept && words.endsWith(' ');
            this.bits.push({
                kind: 'words',
                run: {
                    text: words,
                    ...runOf(style),
                    ...extra
                },
                line: lineOf(style)
            });
        }
        box(box) {
            this.bits.push({
                kind: 'box',
                box
            });
            this.spaced = false;
        }
        end() {
            this.trim();
            this.bits.push({
                kind: 'break'
            });
            this.spaced = true;
        }
        trim() {
            const last = this.bits[this.bits.length - 1];
            if (last?.kind !== 'words' || !this.spaced) return;
            last.run.text = last.run.text.replace(/ $/, '');
            if (!last.run.text) this.bits.pop();
        }
        finish(style) {
            this.trim();
            if (this.bits.some((bit)=>bit.kind !== 'break') && this.bits[this.bits.length - 1]?.kind === 'break') this.bits.pop();
            if (this.bits.length === 0) return null;
            const words = wordsOf$1(style);
            const single = /^(?:nowrap|pre)$/.test(style.word('white-space')) || undefined;
            const strut = lineOf(style);
            if (this.bits.every((bit)=>bit.kind !== 'box')) return leaf(this.bits, strut, words, single, style);
            const justify = words === 'center' ? 'center' : words === 'end' ? 'end' : undefined;
            if (single && this.bits.every((bit)=>bit.kind !== 'break')) {
                return {
                    layout: 'row',
                    align: 'baseline',
                    ...justify ? {
                        justify
                    } : {},
                    children: pieces(this.bits, strut, false)
                };
            }
            return {
                layout: 'line',
                line: strut,
                ...justify ? {
                    justify
                } : {},
                children: pieces(this.bits, strut, true)
            };
        }
    }
    const leaf = /* @__PURE__ */ (() => ((bits, strut, words, single, style)=>{
        const runs = [];
        let line = strut;
        for (const bit of bits){
            const last = runs[runs.length - 1];
            if (bit.kind === 'words') {
                runs.push({
                    ...bit.run
                });
                line = Math.max(line, bit.line);
            } else if (last) last.text += '\n';
            else runs.push({
                text: '\n',
                ...runOf(style)
            });
        }
        const cut = single && style.word('text-overflow') === 'ellipsis' ? {
            cut: true
        } : {};
        return {
            runs,
            line,
            ...words ? {
                words
            } : {},
            ...single ? {
                single
            } : {},
            ...cut
        };
    }))();
    const pieces = /* @__PURE__ */ (() => ((bits, strut, wrap)=>{
        const found = [];
        let open = null;
        const space = (size)=>{
            const last = found[found.length - 1];
            if (last) {
                const [top = 0, right = 0, bottom = 0, left = 0] = last.margin ?? [];
                last.margin = [
                    top,
                    typeof right === 'number' ? right + size : right,
                    bottom,
                    left
                ];
            }
            open = null;
        };
        for (const bit of bits){
            if (bit.kind === 'box') {
                found.push(bit.box);
                open = null;
                continue;
            }
            if (bit.kind === 'break') {
                const last = found[found.length - 1];
                if (last) last.breaks = true;
                open = null;
                continue;
            }
            const gap = bit.run.size * 0.27 + (bit.run.spacing ?? 0);
            const parts = bit.run.text.split(wrap ? /( |\n)/ : /(^ | $)/);
            for (const part of parts){
                if (part === '') continue;
                if (part === ' ') space(gap);
                else if (part === '\n') {
                    const last = found[found.length - 1];
                    if (last) last.breaks = true;
                    open = null;
                } else {
                    const run = {
                        ...bit.run,
                        text: part
                    };
                    if (open) {
                        const box = open;
                        box.runs.push(run);
                        box.line = Math.max(box.line ?? 0, bit.line);
                    } else {
                        open = {
                            runs: [
                                run
                            ],
                            line: Math.max(strut, bit.line),
                            ...wrap ? {} : {
                                single: true
                            }
                        };
                        found.push(open);
                    }
                }
            }
        }
        return found;
    }))();
    const STANDS = /* @__PURE__ */ (() => ({
        middle: 'center',
        top: 'start',
        'text-top': 'start',
        bottom: 'end',
        'text-bottom': 'end'
    }))();
    const standOf = /* @__PURE__ */ (() => ((style)=>STANDS[style.word('vertical-align')]))();
    const riseOf = /* @__PURE__ */ (() => ((style)=>{
        const value = style.own('vertical-align')?.toLowerCase();
        const around = style.parent?.font ?? style.font;
        return value === 'super' ? around * 0.35 : value === 'sub' ? around * -0.15 : undefined;
    }))();

    const BULLETS = /* @__PURE__ */ (() => ({
        disc: '•',
        circle: '◦',
        square: '▪',
        'disclosure-closed': '▸',
        'disclosure-open': '▾'
    }))();
    const letters = /* @__PURE__ */ (() => ((count)=>{
        let left = count;
        let words = '';
        while(left > 0){
            words = String.fromCharCode(97 + (left - 1) % 26) + words;
            left = Math.floor((left - 1) / 26);
        }
        return words;
    }))();
    const ROMAN = /* @__PURE__ */ (() => ([
        [
            1000,
            'm'
        ],
        [
            900,
            'cm'
        ],
        [
            500,
            'd'
        ],
        [
            400,
            'cd'
        ],
        [
            100,
            'c'
        ],
        [
            90,
            'xc'
        ],
        [
            50,
            'l'
        ],
        [
            40,
            'xl'
        ],
        [
            10,
            'x'
        ],
        [
            9,
            'ix'
        ],
        [
            5,
            'v'
        ],
        [
            4,
            'iv'
        ],
        [
            1,
            'i'
        ]
    ]))();
    const roman = /* @__PURE__ */ (() => ((count)=>{
        let left = count;
        let words = '';
        for (const [value, word] of ROMAN){
            while(left >= value){
                words += word;
                left -= value;
            }
        }
        return words;
    }))();
    const countWords = /* @__PURE__ */ (() => ((kind, count)=>{
        if (count < 1) return String(count);
        switch(kind){
            case 'lower-alpha':
            case 'lower-latin':
                return letters(count);
            case 'upper-alpha':
            case 'upper-latin':
                return letters(count).toUpperCase();
            case 'lower-roman':
                return count < 4000 ? roman(count) : String(count);
            case 'upper-roman':
                return count < 4000 ? roman(count).toUpperCase() : String(count);
            case 'decimal-leading-zero':
                return String(count).padStart(2, '0');
            default:
                return String(count);
        }
    }))();
    const placeOf = /* @__PURE__ */ (() => ((element)=>{
        const list = element.parent;
        let count = Number(list?.get('start') ?? 1) - 1;
        if (!Number.isFinite(count)) count = 0;
        for (const item of list?.elements ?? [
            element
        ]){
            if (item.tag !== 'li') continue;
            count = item.has('value') ? Number(item.get('value')) || 0 : count + 1;
            if (item === element) break;
        }
        return count;
    }))();
    const markerOf = /* @__PURE__ */ (() => ((element, style)=>{
        const kind = style.word('list-style-type', 'disc');
        if (kind === 'none') return null;
        const written = /^["'](.*)["']$/.exec(style.get('list-style-type') ?? '')?.[1];
        const bullet = written ?? BULLETS[kind];
        const text = bullet ?? `${countWords(kind, placeOf(element))}.`;
        return {
            runs: [
                {
                    text,
                    ...runOf(style)
                }
            ],
            line: lineOf(style),
            single: true,
            ...bullet ? {
                silent: true
            } : {}
        };
    }))();

    const GROUPS = /* @__PURE__ */ (() => (/^table-(?:header-group|row-group|footer-group)$/))();
    const rowsOf = /* @__PURE__ */ (() => ((maker, table, style)=>{
        const parts = {
            head: [],
            body: [],
            foot: []
        };
        const captions = [];
        const row = (element, own, around, into)=>{
            const cells = maker.pieces(element, own).flatMap((piece)=>'element' in piece ? [
                    piece
                ] : []);
            into.push({
                element,
                styles: [
                    ...around,
                    own
                ],
                cells
            });
        };
        for (const piece of maker.pieces(table, style)){
            if (!('element' in piece)) continue;
            const display = piece.style.word('display');
            if (display === 'table-caption') captions.push([
                piece.element,
                piece.style
            ]);
            else if (GROUPS.test(display)) {
                const into = parts[display.includes('header') ? 'head' : display.includes('footer') ? 'foot' : 'body'];
                for (const inner of maker.pieces(piece.element, piece.style)){
                    if ('element' in inner) row(inner.element, inner.style, [
                        piece.style
                    ], into);
                }
            } else if (display === 'table-row') row(piece.element, piece.style, [], parts.body);
            else parts.body.push({
                element: piece.element,
                styles: [],
                cells: [
                    piece
                ]
            });
        }
        return {
            rows: [
                ...parts.head,
                ...parts.body,
                ...parts.foot
            ],
            captions
        };
    }))();
    const count = /* @__PURE__ */ (() => ((element, name)=>Math.max(1, Math.min(200, Math.trunc(Number(element.get(name))) || 1))))();
    const tableOf = /* @__PURE__ */ (() => ((maker, box, element, style)=>{
        const { rows, captions } = rowsOf(maker, element, style);
        const joined = style.word('border-collapse') === 'collapse';
        const cells = [];
        const taken = new Set();
        const tracks = [];
        rows.forEach((row, down)=>{
            let column = 0;
            row.cells.forEach(({ element: cell, style: own })=>{
                while(taken.has(`${down}:${column}`))column += 1;
                const span = count(cell, 'colspan');
                const tall = Math.min(count(cell, 'rowspan'), rows.length - down);
                for(let across = 0; across < span; across += 1){
                    for(let below = 0; below < tall; below += 1)taken.add(`${down + below}:${column + across}`);
                    tracks[column + across] ??= {
                        auto: true
                    };
                }
                const made = cellOf(maker, cell, own, row);
                if (made.width !== undefined && span === 1 && 'auto' in tracks[column]) tracks[column] = {
                    size: made.width
                };
                delete made.width;
                cells.push({
                    box: made,
                    row: down,
                    column,
                    rows: tall,
                    span
                });
                column += span;
            });
        });
        if (joined) join(cells, box);
        const spacing = splitWords(style.get('border-spacing') ?? '0', ' ').map((word)=>readFixed(word, style.measure) ?? 0);
        const [across = 0, down = across] = spacing;
        const grid = {
            layout: 'grid',
            table: true,
            tracks: tracks.length > 0 ? tracks : [
                {
                    auto: true
                }
            ],
            gaps: joined ? undefined : [
                down,
                across
            ],
            children: cells.map(({ box: cell, row, column, rows: tall, span })=>({
                    ...cell,
                    row: row + 1,
                    column: column + 1,
                    rows: tall,
                    span
                }))
        };
        if (!joined && !box.padding && across + down > 0) grid.padding = [
            down,
            across,
            down,
            across
        ];
        if (box.width === undefined) box.fit = true;
        if (captions.length === 0) {
            Object.assign(box, grid);
            return;
        }
        box.layout = 'block';
        const named = captions.map(([caption, own])=>({
                below: own.word('caption-side') === 'bottom',
                box: maker.box(caption, own, true)
            }));
        box.children = [
            ...named.filter((item)=>!item.below).map((item)=>item.box),
            grid,
            ...named.filter((item)=>item.below).map((item)=>item.box)
        ];
    }))();
    const cellOf = /* @__PURE__ */ (() => ((maker, element, style, row)=>{
        const made = maker.box(element, style, true);
        delete made.margin;
        delete made.fit;
        for (const around of [
            ...row.styles
        ].reverse()){
            const looks = looksOf(around);
            made.fill ??= looks.fill;
            if (!made.blends && looks.blends) made.blends = looks.blends;
            const edges = edgesOf(around);
            if (!edges) continue;
            const own = made.edges ?? [
                null,
                null,
                null,
                null
            ];
            made.edges = [
                own[0] ?? edges[0] ?? null,
                own[1] ?? null,
                own[2] ?? edges[2] ?? null,
                own[3] ?? null
            ];
        }
        const meaning = maker.hooks.meaning?.(row.element);
        if (meaning?.action && !made.action) Object.assign(made, meaning);
        const align = style.word('vertical-align', 'middle');
        const justify = align === 'middle' ? 'center' : align === 'bottom' ? 'end' : undefined;
        return justify ? stoodIn(made, justify) : made;
    }))();
    const wider = /* @__PURE__ */ (() => ((one, two)=>{
        if (!one || !two) return one ?? two ?? null;
        return two.width > one.width ? two : one;
    }))();
    const join = /* @__PURE__ */ (() => ((cells, table)=>{
        const at = new Map();
        for (const cell of cells){
            for(let down = 0; down < cell.rows; down += 1){
                for(let across = 0; across < cell.span; across += 1)at.set(`${cell.row + down}:${cell.column + across}`, cell);
            }
        }
        for (const cell of cells){
            const edges = cell.box.edges;
            if (!edges) continue;
            const above = at.get(`${cell.row - 1}:${cell.column}`);
            const before = at.get(`${cell.row}:${cell.column - 1}`);
            const [top, right, bottom, left] = edges;
            if (above && top) {
                const [one, two, three, four] = above.box.edges ?? [
                    null,
                    null,
                    null,
                    null
                ];
                above.box.edges = [
                    one ?? null,
                    two ?? null,
                    wider(three, top),
                    four ?? null
                ];
            }
            if (before && left) {
                const [one, two, three, four] = before.box.edges ?? [
                    null,
                    null,
                    null,
                    null
                ];
                before.box.edges = [
                    one ?? null,
                    wider(two, left),
                    three ?? null,
                    four ?? null
                ];
            }
            cell.box.edges = [
                above || table.edges?.[0] ? null : top ?? null,
                right ?? null,
                bottom ?? null,
                before || table.edges?.[3] ? null : left ?? null
            ];
        }
    }))();

    const INLINE$1 = /* @__PURE__ */ (() => (/^inline/))();
    const MEASURES = /* @__PURE__ */ (() => ([
        'width',
        'height',
        'minWidth',
        'minHeight',
        'maxWidth',
        'maxHeight'
    ]))();
    const collapsed = /* @__PURE__ */ (() => ((one, two)=>one >= 0 && two >= 0 ? Math.max(one, two) : one < 0 && two < 0 ? Math.min(one, two) : one + two))();
    class BoxMaker {
        cascade;
        hooks;
        layers = [];
        top = [];
        bottom = [];
        styles = new Map();
        constructor(cascade, hooks){
            this.cascade = cascade;
            this.hooks = hooks;
        }
        styleOf(element, parent) {
            const known = this.styles.get(element);
            if (known) return known;
            const style = this.cascade.style(element, parent);
            this.styles.set(element, style);
            return style;
        }
        pieces(element, style) {
            const made = (pseudo)=>{
                const own = this.cascade.generated(element, pseudo, style);
                const text = own && contentOf(own.own('content') ?? 'none', element);
                if (!own || text === null || own.word('display') === 'none') return [];
                const part = new HtmlElement(`::${pseudo}`, -1);
                part.parent = element;
                if (text) part.append({
                    kind: 'text',
                    text,
                    parent: part
                });
                this.styles.set(part, own);
                return [
                    {
                        element: part,
                        style: own
                    }
                ];
            };
            const inside = (node)=>{
                if (node.kind === 'text') return [
                    {
                        text: node.text,
                        style
                    }
                ];
                const own = this.styleOf(node, style);
                const display = own.word('display', 'inline');
                if (display === 'none') return [];
                return display === 'contents' ? this.pieces(node, own) : [
                    {
                        element: node,
                        style: own
                    }
                ];
            };
            if (element.tag.startsWith('::')) return element.children.flatMap(inside);
            return [
                ...made('before'),
                ...element.children.flatMap(inside),
                ...made('after')
            ];
        }
        box(element, style, alone) {
            const display = style.word('display', 'inline');
            const box = {
                ...measuresOf(style),
                ...looksOf(style),
                ...placeOf$1(style)
            };
            if (display === 'inline') for (const key of MEASURES)delete box[key];
            if (/^inline-/.test(display) || style.word('float', 'none') !== 'none') box.fit = box.width === undefined || undefined;
            this.means(box, element);
            const picture = this.backdrop(style);
            const kind = display.replace(/^inline-/, '');
            if (REPLACED.has(element.tag)) Object.assign(box, controlOf(this, element, style, box));
            else if (kind === 'flex') this.flex(box, element, style);
            else if (kind === 'grid') this.grid(box, element, style);
            else if (kind === 'table') tableOf(this, box, element, style);
            else this.flow(box, element, style, alone || kind === 'flow-root');
            if (element.tag === 'button' && (box.height ?? box.minHeight) !== undefined) return lean(stoodIn(box, 'center'));
            if (picture) {
                this.nest(box);
                box.holds = true;
                box.children = [
                    picture,
                    ...box.children ?? []
                ];
            }
            return lean(box);
        }
        means(box, element) {
            const meaning = this.hooks.meaning?.(element);
            if (meaning) Object.assign(box, meaning);
            const level = /^h([1-6])$/.exec(element.tag)?.[1] ?? (element.get('role') === 'heading' ? element.get('aria-level') ?? '2' : undefined);
            if (level) {
                box.level = Number(level) || 2;
                if (!box.action) box.role = 'heading';
            }
            const label = element.get('aria-label')?.trim();
            if (label) box.label ??= label;
            if (element.get('aria-hidden') === 'true') box.silent = true;
        }
        backdrop(style) {
            const address = imagesOf(style).map((words)=>/^url\(\s*["']?(.*?)["']?\s*\)$/is.exec(words)?.[1]).find(Boolean);
            const picture = address ? this.hooks.picture?.(address) : null;
            if (!picture) return null;
            const box = {
                place: [
                    0,
                    null,
                    null,
                    0
                ],
                width: {
                    part: 1
                },
                height: {
                    part: 1
                },
                depth: -1,
                silent: true
            };
            if ('svg' in picture) return {
                ...box,
                drawing: {
                    svg: picture.svg
                }
            };
            const fit = style.word('background-size').includes('contain') ? 'contain' : 'cover';
            return {
                ...box,
                picture: {
                    ...picture,
                    fit
                }
            };
        }
        nest(box) {
            if (box.layout && box.layout !== 'line') return;
            const { runs, line, words, single, cut, picture, drawing, layout, justify, children } = box;
            const inside = lean({
                runs,
                line,
                words,
                single,
                cut,
                picture,
                drawing,
                layout,
                justify,
                children
            });
            for (const key of [
                'runs',
                'line',
                'words',
                'single',
                'cut',
                'picture',
                'drawing',
                'justify'
            ])delete box[key];
            box.layout = 'block';
            box.children = Object.keys(inside).length > 0 ? [
                inside
            ] : [];
        }
        flow(box, element, style, alone) {
            const children = [];
            let line = null;
            let blocks = 0;
            const finish = ()=>{
                const lines = line?.finish(style);
                if (lines) children.push(lines);
                line = null;
            };
            const marker = style.word('display') === 'list-item' ? markerOf(element, style) : null;
            if (marker) {
                box.holds = true;
                children.push({
                    ...marker,
                    place: [
                        box.padding?.[0] ?? 0,
                        {
                            part: 1,
                            plus: 8
                        },
                        null,
                        null
                    ]
                });
                blocks += 1;
            }
            for (const piece of this.pieces(element, style)){
                if ('element' in piece && !this.isInline(piece.element, piece.style)) {
                    const child = this.placed(piece.element, piece.style, false);
                    if (!child) continue;
                    if (!child.place) finish();
                    children.push(child);
                    blocks += 1;
                    continue;
                }
                line ??= new LineMaker();
                this.inline(line, piece, {});
            }
            finish();
            if (blocks === 0) {
                Object.assign(box, children[0] ?? {
                    layout: 'block'
                });
                return;
            }
            box.layout = 'block';
            box.children = children;
            if (!alone && !box.clips && !box.place) this.hoist(box);
        }
        hoist(box) {
            const flow = (box.children ?? []).filter((child)=>!child.place);
            const take = (child, side)=>{
                const own = child?.margin?.[side];
                const around = box.margin?.[side] ?? 0;
                if (!child || typeof own !== 'number' || own === 0 || typeof around !== 'number') return;
                const margin = [
                    ...box.margin ?? [
                        0,
                        0,
                        0,
                        0
                    ]
                ];
                margin[side] = collapsed(own, around);
                box.margin = margin;
                child.margin = child.margin.map((item, index)=>index === side ? 0 : item);
            };
            if (!box.padding?.[0] && !box.edges?.[0]) take(flow[0], 0);
            if (!box.padding?.[2] && !box.edges?.[2] && box.height === undefined && box.minHeight === undefined) {
                take(flow[flow.length - 1], 2);
            }
        }
        placed(element, style, alone) {
            const box = this.box(element, style, alone || style.word('position') === 'absolute');
            const float = style.word('float');
            if (float === 'right') box.margin = [
                box.margin?.[0] ?? 0,
                box.margin?.[1] ?? 0,
                box.margin?.[2] ?? 0,
                null
            ];
            if (style.word('position') !== 'fixed') return box;
            if (this.hooks.fixed === 'over') this.layers.push({
                box,
                ...this.hooks.layer?.(element)
            });
            else {
                const [top, , bottom] = box.place ?? [];
                delete box.place;
                delete box.shift;
                if ((top ?? null) === null && (bottom ?? null) !== null) this.bottom.push(box);
                else this.top.push(box);
            }
            return null;
        }
        isInline(element, style) {
            if (/^(?:absolute|fixed)$/.test(style.word('position')) || style.word('float', 'none') !== 'none') return false;
            const display = style.word('display', 'inline');
            if (display !== 'inline') return INLINE$1.test(display);
            return element.tag === 'br' || REPLACED.has(element.tag) || element.elements.every((child)=>{
                const own = this.styleOf(child, style);
                return own.word('display', 'inline') === 'none' || /^(?:absolute|fixed)$/.test(own.word('position')) || this.isInline(child, own);
            });
        }
        inline(line, piece, extra) {
            if ('text' in piece) return line.words(piece.text, piece.style, extra);
            const { element, style } = piece;
            if (element.tag === 'br') return line.end();
            if (element.tag === 'wbr') return;
            const whole = style.word('display', 'inline') !== 'inline' || REPLACED.has(element.tag) || this.isBadge(element, style);
            if (whole) {
                const box = this.box(element, style, true);
                if (extra.action && !box.action) Object.assign(box, {
                    action: extra.action,
                    role: 'link'
                });
                const stand = standOf(style);
                if (box.width === undefined) box.fit = true;
                line.box(lean({
                    ...box,
                    stand
                }));
                return;
            }
            const meaning = this.hooks.meaning?.(element);
            const rise = riseOf(style);
            const next = {
                ...extra
            };
            if (meaning?.action) next.action = meaning.action;
            if (rise !== undefined) next.rise = (extra.rise ?? 0) + rise;
            const { fill } = looksOf(style);
            if (fill) next.fill = fill;
            for (const inner of this.pieces(element, style))this.inline(line, inner, next);
        }
        isBadge(element, style) {
            const box = {
                ...measuresOf(style),
                ...looksOf(style)
            };
            if (!box.padding && !box.edges && !(box.fill && box.corners)) return false;
            return element.text.trim().length <= 48;
        }
        items(element, style, look) {
            const found = [];
            let line = null;
            const finish = ()=>{
                const lines = line?.finish(style);
                if (lines) found.push({
                    box: lines,
                    order: 0
                });
                line = null;
            };
            for (const piece of this.pieces(element, style)){
                if ('text' in piece) {
                    line ??= new LineMaker();
                    line.words(piece.text, piece.style);
                    continue;
                }
                finish();
                const box = this.placed(piece.element, piece.style, true);
                if (!box) continue;
                if (!box.place) {
                    if (INLINE$1.test(piece.style.word('display', 'inline')) && !REPLACED.has(piece.element.tag)) delete box.fit;
                    look(box, piece.style);
                }
                found.push({
                    box: lean(box),
                    order: Number(piece.style.get('order')) || 0
                });
            }
            finish();
            return found.sort((one, two)=>one.order - two.order).map((item)=>item.box);
        }
        flex(box, element, style) {
            const direction = style.word('flex-direction', 'row');
            const column = direction.startsWith('column');
            box.layout = column ? 'column' : 'row';
            if (direction.endsWith('reverse') !== (!column && isBackwards(style))) box.reversed = true;
            if (style.word('flex-wrap', 'nowrap') !== 'nowrap') box.wrap = true;
            box.justify = justifyOf(style.word('justify-content'));
            box.align = alignOf(style.word('align-items'));
            box.gaps = gapsOf(style);
            box.children = this.items(element, style, (child, own)=>{
                child.grow = Number(own.get('flex-grow')) || undefined;
                const shrink = Number(own.get('flex-shrink') ?? 1);
                if (Number.isFinite(shrink) && shrink !== 1) child.shrink = shrink;
                child.basis = lengthOf(own, 'flex-basis');
                child.stand = alignOf(own.word('align-self'));
            });
        }
        grid(box, element, style) {
            box.layout = 'grid';
            box.gaps = gapsOf(style);
            box.align = alignOf(style.word('align-items'));
            const areas = columnsOf(box, style);
            const places = style.word('justify-items');
            box.children = this.items(element, style, (child, own)=>standsInGrid(child, own, box, areas, places));
            const flows = style.word('grid-auto-flow').startsWith('column');
            if (flows && !box.tracks && !box.columns) {
                box.layout = 'row';
                const share = style.word('grid-auto-columns').includes('fr');
                if (share) for (const child of box.children)Object.assign(child, {
                    grow: 1,
                    basis: 0
                });
            }
        }
    }
    const CONTENT = /* @__PURE__ */ (() => (/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|attr\(\s*([\w-]+)\s*\)|(open-quote)|(close-quote)/g))();
    const contentOf = /* @__PURE__ */ (() => ((value, element)=>{
        if (value === 'none' || value === 'normal') return null;
        let words = '';
        for (const match of value.matchAll(CONTENT)){
            if (match[3]) words += element.get(match[3].toLowerCase()) ?? '';
            else if (match[4] || match[5]) words += match[4] ? '“' : '”';
            else {
                words += (match[1] ?? match[2] ?? '').replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, code, letter)=>code ? String.fromCodePoint(Math.min(parseInt(code, 16) || 0xfffd, 0x10ffff)) : letter);
            }
        }
        return words;
    }))();

    const draw = /* @__PURE__ */ (() => (({ document, cascade, hooks, width, window })=>{
        const maker = new BoxMaker(cascade, hooks);
        const whole = maker.styleOf(document.root, null);
        const style = maker.styleOf(document.body, whole);
        const body = maker.box(document.body, style, false);
        const ground = looksOf(whole).fill ?? body.fill;
        if (ground === body.fill) delete body.fill;
        const root = maker.top.length + maker.bottom.length === 0 ? body : {
            layout: 'block',
            children: [
                ...maker.top,
                body,
                ...maker.bottom
            ]
        };
        const layers = [
            ...maker.layers
        ].sort((one, two)=>(one.box.depth ?? 0) - (two.box.depth ?? 0));
        return {
            root,
            ...width === undefined ? {} : {
                width
            },
            ...window === undefined ? {} : {
                window
            },
            ...ground ? {
                fill: ground
            } : {},
            ...layers.length > 0 ? {
                layers
            } : {}
        };
    }))();

    const SCHEME = /* @__PURE__ */ (() => (/^[a-z][a-z\d+.-]*:/i))();
    const decoded$1 = /* @__PURE__ */ (() => ((words)=>{
        try {
            return decodeURIComponent(words);
        } catch  {
            return words;
        }
    }))();
    const resolveAddress = /* @__PURE__ */ (() => ((address, folder)=>{
        const text = (address.trim().split(/[?#]/)[0] ?? '').replace(/\\/g, '/');
        if (!text || text.startsWith('//') || SCHEME.test(text)) return null;
        const steps = text.startsWith('/') ? [] : [
            ...folder
        ];
        for (const part of text.split('/')){
            if (part === '..') steps.pop();
            else if (part !== '' && part !== '.') steps.push(decoded$1(part));
        }
        return steps;
    }))();
    class SpaceFiles {
        ids;
        places = new Map();
        constructor(files){
            this.ids = new Map(files.map((file)=>[
                    file.id,
                    file
                ]));
            for (const file of files)if (file.file) this.places.set(this.namesOf(file.id).join('\n'), file);
        }
        byId(id) {
            const found = this.ids.get(id);
            return found?.file ? found : undefined;
        }
        at(address, folder) {
            const names = resolveAddress(address, folder);
            return names ? this.places.get(names.join('\n')) : undefined;
        }
        folderOf(id) {
            return this.namesOf(id).slice(0, -1);
        }
        key(id) {
            return `${id}:${this.ids.get(id)?.version ?? ''}`;
        }
        namesOf(id) {
            const names = [];
            const seen = new Set();
            for(let at = this.ids.get(id); at && !seen.has(at.id); at = this.ids.get(at.parent ?? '')){
                seen.add(at.id);
                names.unshift(at.title);
            }
            return names;
        }
    }

    const FILE = /* @__PURE__ */ (() => ('nessie-file:'))();
    const HOSTED = /* @__PURE__ */ (() => ('nessie-stock:'))();
    const HOSTED_ADDRESS = /* @__PURE__ */ (() => (/^https?:\/\/[^/]+\/newsletter-stock\/([a-z]+\/[a-z]+-\d+)\.jpg$/))();
    const MOST = /* @__PURE__ */ (() => (64))();
    const LEFT_OUT$1 = /* @__PURE__ */ (() => (new Set([
        'script',
        'iframe',
        'frame',
        'object',
        'embed',
        'base'
    ])))();
    const IMPORT = /* @__PURE__ */ (() => (/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s"');]+))\s*\)?([^;]*);?/gi))();
    const ADDRESS = /* @__PURE__ */ (() => (/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi))();
    const isWritten = /* @__PURE__ */ (() => ((address)=>/^\s*data:/i.test(address)))();
    const inMedia = /* @__PURE__ */ (() => ((css, media)=>{
        const words = media?.trim() ?? '';
        return !words || /^(?:layer|supports)\b/i.test(words) ? css : `@media ${words}{${css}}`;
    }))();
    class HtmlPage {
        texts = new Map();
        wants = new Set();
        request = null;
        files = new SpaceFiles([]);
        document = null;
        links = new Map();
        places = new Map();
        targets = new Map();
        reached = new Set();
        cascade = null;
        open(request) {
            const before = this.request;
            const sized = [
                'width',
                'height',
                'scale'
            ].some((side)=>before && before[side] !== request[side]);
            if (sized) this.cascade = null;
            this.request = request;
            this.files = new SpaceFiles(request.files);
            if (!this.document || before?.source !== request.source) this.document = this.cleaned(readHtml(request.source));
            this.connect(this.document);
            return this.view();
        }
        give(texts) {
            for (const [id, text] of Object.entries(texts))this.texts.set(this.files.key(id), text);
            return this.view();
        }
        act(action) {
            if (action.startsWith('at:')) return this.goTo(action.slice(3));
            if (action.startsWith('page:')) return {
                page: action.slice(5)
            };
            const fold = this.document?.root.first((element)=>`fold:${element.key}` === action)?.parent;
            if (!fold) return null;
            if (fold.has('open')) fold.attributes.delete('open');
            else fold.attributes.set('open', '');
            const { document } = this.view();
            return document ? {
                document
            } : null;
        }
        goTo(name) {
            const place = this.places.get(name);
            if (!place) return null;
            const turn = {
                reach: `at:${place.key}`
            };
            if (!this.cascade?.css.includes(':target')) return turn;
            for (const element of this.targets.values())element.isTarget = false;
            const target = this.targets.get(name);
            if (target) target.isTarget = true;
            const { document } = this.view();
            return document ? {
                ...turn,
                document
            } : turn;
        }
        view() {
            const { document, request } = this;
            if (!document || !request) return {
                wants: []
            };
            this.wants.clear();
            const css = this.styles(document);
            if (this.wants.size > 0) return {
                wants: [
                    ...this.wants
                ]
            };
            if (this.cascade?.css !== css) {
                this.cascade = {
                    css,
                    made: new Cascade([
                        css
                    ], {
                        width: request.width,
                        height: request.height
                    }, request.scale)
                };
            }
            const drawn = draw({
                document,
                cascade: this.cascade.made,
                hooks: {
                    fixed: 'ends',
                    meaning: (element)=>this.meaning(element),
                    picture: (address)=>this.picture(address)
                }
            });
            if (this.wants.size > 0) return {
                wants: [
                    ...this.wants
                ]
            };
            const blank = isBlank(document.body) && !/<script\b/i.test(request.source);
            return {
                wants: [],
                document: drawn,
                complete: document.complete,
                ...blank ? {
                    blank
                } : {}
            };
        }
        get folder() {
            return this.files.folderOf(this.request?.id ?? '');
        }
        textOf(file) {
            const known = this.texts.get(this.files.key(file.id));
            if (known !== undefined) return known;
            if (this.texts.size + this.wants.size >= MOST) return null;
            this.wants.add(file.id);
            return undefined;
        }
        picture(address) {
            if (isWritten(address)) return writtenPicture(address);
            const hosted = HOSTED_ADDRESS.exec(address.trim())?.[1];
            if (hosted) return {
                key: HOSTED + hosted
            };
            const file = address.startsWith(FILE) ? this.files.byId(address.slice(FILE.length)) : this.files.at(address, this.folder);
            if (!file) return null;
            if (!/\.svg$/i.test(file.title)) return {
                key: FILE + file.id
            };
            const svg = this.textOf(file);
            return svg ? {
                svg
            } : null;
        }
        styles(document) {
            const sheets = [];
            document.root.walk((element)=>{
                if (element.tag === 'style') sheets.push(inMedia(this.sheet(element.text, this.folder, []), element.get('media')));
                else if (element.tag === 'link' && /(?:^|\s)stylesheet(?:\s|$)/i.test(element.get('rel') ?? '') && !element.has('disabled')) {
                    sheets.push(inMedia(this.linked(element.get('href') ?? '', this.folder, []), element.get('media')));
                }
            });
            return sheets.join('\n');
        }
        linked(address, folder, around) {
            const file = this.files.at(address, folder);
            if (!file || around.includes(file.id)) return '';
            const text = this.textOf(file);
            return text ? this.sheet(text, this.files.folderOf(file.id), [
                ...around,
                file.id
            ]) : '';
        }
        sheet(source, folder, around) {
            const imported = [];
            const css = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').replace(IMPORT, (_, one, two, three, media)=>{
                imported.push(inMedia(this.linked(one ?? two ?? three ?? '', folder, around), media));
                return '';
            }).replace(ADDRESS, (whole, one, two, three)=>{
                const address = one ?? two ?? three ?? '';
                if (isWritten(address) || HOSTED_ADDRESS.test(address)) return whole;
                const file = this.files.at(address, folder);
                return file ? `url("${FILE}${file.id}")` : 'none';
            });
            return [
                ...imported,
                css
            ].join('\n');
        }
        cleaned(document) {
            this.links = new Map();
            document.root.walk((element)=>{
                element.children = element.children.filter((child)=>child.kind === 'text' || !LEFT_OUT$1.has(child.tag));
                const candidates = element.get('srcset');
                if (element.tag === 'img' && !element.has('src') && candidates) {
                    element.attributes.set('src', candidates.trim().split(/[\s,]/)[0] ?? '');
                }
                const address = element.tag === 'a' ? element.get('href') : undefined;
                if (address !== undefined) this.links.set(element, address.trim());
            });
            return document;
        }
        leads(element) {
            const address = this.links.get(element);
            if (address === undefined) return undefined;
            if (address.startsWith('#')) return `at:${decoded(address.slice(1))}`;
            const file = this.files.at(address, this.folder);
            return file && `page:${file.id}`;
        }
        meaning(element) {
            const found = {};
            if (this.reached.has(element)) found.id = `at:${element.key}`;
            const leads = this.leads(element);
            if (leads) Object.assign(found, {
                action: leads,
                role: 'link'
            });
            else if (element.tag === 'summary' && element.parent?.tag === 'details') {
                Object.assign(found, {
                    action: `fold:${element.key}`,
                    role: 'button'
                });
            }
            return found.id !== undefined || found.action ? found : undefined;
        }
        connect(document) {
            this.places = new Map([
                [
                    '',
                    document.body
                ]
            ]);
            this.targets = new Map();
            for (const [link, address] of this.links){
                const leads = this.leads(link);
                if (leads) link.attributes.set('href', address);
                else link.attributes.delete('href');
                const name = leads?.startsWith('at:') ? leads.slice(3) : '';
                if (!name || this.places.has(name)) continue;
                const target = document.root.first((item)=>item.get('id') === name || item.tag === 'a' && item.get('name') === name);
                if (target) {
                    this.places.set(name, boxed(target));
                    this.targets.set(name, target);
                } else if (name.toLowerCase() === 'top') this.places.set(name, document.body);
            }
            this.reached = new Set(this.places.values());
        }
    }
    const isBlank = /* @__PURE__ */ (() => ((body)=>body.children.every((child)=>child.kind === 'text' ? !child.text.trim() : child.tag === 'style')))();
    const INLINE = /* @__PURE__ */ (() => (new Set([
        'a',
        'abbr',
        'b',
        'cite',
        'code',
        'em',
        'i',
        'small',
        'span',
        'strong',
        'sub',
        'sup',
        'u'
    ])))();
    const boxed = /* @__PURE__ */ (() => ((element)=>{
        const { parent } = element;
        if (!INLINE.has(element.tag) || !parent) return element;
        if (element.text.trim() === '') {
            const beside = parent.elements[parent.elements.indexOf(element) + 1];
            if (beside && !INLINE.has(beside.tag)) return beside;
        }
        return boxed(parent);
    }))();
    const decoded = /* @__PURE__ */ (() => ((words)=>{
        try {
            return decodeURIComponent(words);
        } catch  {
            return words;
        }
    }))();

    var el=Object.create;var Tn=Object.defineProperty;var tl=Object.getOwnPropertyDescriptor;var rl=Object.getOwnPropertyNames;var nl=Object.getPrototypeOf,il=Object.prototype.hasOwnProperty;var R=(e,r)=>()=>{try{return r||e((r={exports:{}}).exports,r),r.exports}catch(t){throw r=0,t}};var ol=(e,r,t,n)=>{if(r&&typeof r=="object"||typeof r=="function")for(let i of rl(r))!il.call(e,i)&&i!==t&&Tn(e,i,{get:()=>r[i],enumerable:!(n=tl(r,i))||n.enumerable});return e};var Ve=(e,r,t)=>(t=e!=null?el(nl(e)):{},ol(Tn(t,"default",{value:e,enumerable:true}),e));var yi=R((yg,wi)=>{"use strict";var dl=[{name:"heading",family:"text",frame:"N",summary:"Section or page heading, level 1-6.",props:{text:{type:"string",primary:!0},label:{type:"string",aliasOf:"text"},level:{type:"number"}},example:"- heading: { text: Dashboard, level: 2 }"},{name:"paragraph",family:"text",frame:"N",summary:"Body copy. Without text it renders skeleton lines.",props:{text:{type:"string",primary:!0},label:{type:"string",aliasOf:"text"},lines:{type:"number"}},example:"- paragraph: Short description of the page."},{name:"text",defaultVariant:"body",family:"text",frame:"N",summary:"Inline text run.",props:{text:{type:"string",primary:!0},label:{type:"string",aliasOf:"text"},variant:{enum:["body","meta","label","caption","mono"]}},example:"- text: { text: Updated 2h ago, variant: meta }"},{name:"code",family:"text",frame:"S",summary:"Monospaced code block. Set inline: true for an inline run.",props:{text:{type:"string",primary:!0},language:{type:"string"},inline:{type:"boolean"}},example:'- code: { text: "npm install", language: bash }'},{name:"badge",defaultVariant:"neutral",family:"text",frame:"N",summary:"Badge, pill, chip, tag or status dot. variant is the shape, tone the status.",props:{text:{type:"string",primary:!0},variant:{enum:["neutral","outline","dot","pill"]},tone:{enum:["neutral","info","success","warning","danger"]},icon:{type:"string"}},aliases:{chip:"badge",tag:"badge",pill:"badge"},example:"- badge: { text: Active, variant: dot, tone: success }"},{name:"avatar",family:"text",frame:"N",summary:"User avatar from initials or an image; group renders a stack with +n.",props:{name:{type:"string",primary:!0},src:{type:"string"},size:{enum:["xs","sm","md","lg","xl"]},shape:{enum:["circle","square"]},group:{type:"array"},overflow:{type:"number"}},sizing:["avatar"],example:"- avatar: { name: Ada Lovelace, size: sm }"},{name:"icon",family:"text",frame:"N",summary:"Font Awesome icon; falls back to a lettered glyph box without the font.",props:{name:{type:"string",primary:!0},style:{enum:["solid","regular","brands"]},size:{type:"string"}},sizing:["icon"],example:"- icon: { name: gear, size: lg }"},{name:"image",family:"text",frame:"N",summary:"Image or media placeholder. kind picks the placeholder glyph.",props:{src:{type:"string"},alt:{type:"string",primary:!0},kind:{enum:["image","video","map","embed","logo"]},ratio:{type:"string"},width:{type:["number","string"]},height:{type:["number","string"]}},aliases:{media:"image"},example:'- image: { alt: Product shot, kind: video, ratio: "16:9" }'},{name:"rating",family:"text",frame:"N",summary:"Star rating with optional review count.",props:{value:{type:"number",primary:!0},max:{type:"number"},count:{type:["number","string"]}},example:"- rating: { value: 4, count: 128 }"},{name:"stat",family:"text",frame:"C",summary:"KPI tile: label, value, optional delta/trend/sparkline.",props:{label:{type:"string",primary:!0},value:{type:["string","number"]},delta:{type:"string"},trend:{enum:["up","down","flat"]},icon:{type:"string"},sparkline:{type:"boolean"}},aliases:{kpi:"stat",metric:"stat"},sizing:["stat.minHeight"],example:"- stat: { label: Revenue, value: $12.4k, delta: +8%, trend: up }"},{name:"progress",family:"text",frame:"N",summary:"Progress bar, ring or spinner.",props:{value:{type:"number",primary:!0},kind:{enum:["bar","circle","spinner"]},label:{type:"string"},indeterminate:{type:"boolean"}},aliases:{spinner:"progress",loader:"progress"},example:"- progress: { value: 60, label: Uploading }"},{name:"skeleton",family:"text",frame:"N",summary:"Explicit loading placeholder block.",props:{lines:{type:"number",primary:!0},avatar:{type:"boolean"},width:{type:["number","string"]}},example:"- skeleton: { lines: 3, avatar: true }"},{name:"divider",family:"text",frame:"E",summary:"Horizontal or vertical rule, optionally labelled.",props:{label:{type:"string",primary:!0},orientation:{enum:["horizontal","vertical"]}},example:"- divider: or"},{name:"spacer",family:"text",frame:"N",summary:"Fixed or flexible empty space.",props:{size:{type:["number","string"],primary:!0}},example:"- spacer: 100%"},{name:"empty_state",defaultVariant:"empty",family:"text",frame:"C",summary:"Centred empty, error, 404 or offline state with an optional action.",props:{title:{type:"string",primary:!0},text:{type:"string"},icon:{type:"string"},action:{type:"string"},variant:{enum:["empty","error","404","offline"]}},example:"- empty_state: { title: No projects yet, action: New project }"}];wi.exports={textPrimitives:dl};});var xi=R((bg,bi)=>{"use strict";var ul=[{name:"button",defaultVariant:"secondary",family:"controls",frame:"N",summary:"Button in five variants, three sizes; iconOnly and fab for icon buttons.",props:{label:{type:"string",primary:!0},icon:{type:"string"},iconStyle:{enum:["solid","regular","brands"]},iconSize:{type:"string"},iconPosition:{enum:["start","end","center"]},route:{type:"string"},variant:{enum:["primary","secondary","ghost","danger","link"]},size:{enum:["sm","md","lg"]},iconOnly:{type:"boolean"},loading:{type:"boolean"},disabled:{type:"boolean"},fab:{type:"boolean"}},sizing:["control.height"],example:"- button: { label: Save, variant: primary }"},{name:"segmented",family:"controls",frame:"N",summary:"Segmented control / attached button group.",props:{options:{type:"array",primary:!0},value:{type:"string"},size:{enum:["sm","md","lg"]}},sizing:["control.height"],example:"- segmented: { options: [Day, Week, Month], value: Week }"},{name:"input",defaultVariant:"default",family:"controls",frame:"N",summary:"Single-line field. inputType covers search, date, range, otp, colour and more.",props:{label:{type:"string",primary:!0},variant:{enum:["default","plain"]},placeholder:{type:"string"},inputType:{enum:["text","password","email","number","search","tel","url","date","time","datetime","color","range","otp","stepper"]},value:{type:["string","number"]},icon:{type:"string"},iconStyle:{enum:["solid","regular","brands"]},iconPosition:{enum:["start","end","center"]},prefix:{type:"string"},suffix:{type:"string"},help:{type:"string"},error:{type:"string"},required:{type:"boolean"},disabled:{type:"boolean"},length:{type:"number"}},sizing:["control.height"],example:"- input: { label: Email, inputType: email, placeholder: you@example.com }"},{name:"textarea",family:"controls",frame:"N",summary:"Multi-line field.",props:{label:{type:"string",primary:!0},placeholder:{type:"string"},rows:{type:"number"},help:{type:"string"},error:{type:"string"},required:{type:"boolean"},disabled:{type:"boolean"},maxLength:{type:"number"}},example:"- textarea: { label: Notes, rows: 4 }"},{name:"select",family:"controls",frame:"N",summary:"Dropdown field; searchable turns it into a combobox.",props:{label:{type:"string",primary:!0},placeholder:{type:"string"},options:{type:"array"},searchable:{type:"boolean"},multiple:{type:"boolean"},help:{type:"string"},error:{type:"string"},required:{type:"boolean"},disabled:{type:"boolean"}},aliases:{combobox:"select",autocomplete:"select"},sizing:["control.height"],example:"- select: { label: Status, options: [Draft, Ready], searchable: true }"},{name:"checkbox",family:"controls",frame:"N",summary:"Single checkbox with optional description.",props:{label:{type:"string",primary:!0},checked:{type:"boolean"},description:{type:"string"},disabled:{type:"boolean"}},example:"- checkbox: { label: Remember me, checked: true }"},{name:"radio",family:"controls",frame:"N",summary:"Single radio option.",props:{label:{type:"string",primary:!0},checked:{type:"boolean"},description:{type:"string"},disabled:{type:"boolean"}},example:"- radio: { label: Monthly, checked: true }"},{name:"toggle",family:"controls",frame:"N",summary:"Switch with optional description.",props:{label:{type:"string",primary:!0},checked:{type:"boolean"},description:{type:"string"},disabled:{type:"boolean"}},aliases:{switch:"toggle"},example:"- toggle: { label: Auto-save, checked: true }"},{name:"choice_group",family:"controls",frame:"N",summary:"A labelled set of checkboxes or radios in one node.",props:{label:{type:"string",primary:!0},kind:{enum:["checkbox","radio"]},options:{type:"array"},value:{type:"string"},inline:{type:"boolean"}},example:"- choice_group: { label: Plan, kind: radio, options: [Free, Pro] }"},{name:"tags_input",family:"controls",frame:"N",summary:"Chips inside a field.",props:{label:{type:"string",primary:!0},tags:{type:"array"},placeholder:{type:"string"}},example:"- tags_input: { label: Labels, tags: [urgent, billing] }"},{name:"upload",defaultVariant:"dropzone",family:"controls",frame:"S",summary:"File dropzone, or a plain upload button with variant: button.",props:{label:{type:"string",primary:!0},hint:{type:"string"},files:{type:"array"},variant:{enum:["dropzone","button"]}},example:"- upload: { label: Drop files here, hint: PNG or PDF up to 10MB }"},{name:"picker",family:"controls",frame:"S",summary:"Native wheel picker. On web this is a select; on iOS and Android it is the spinner.",props:{label:{type:"string",primary:!0},options:{type:"array"},value:{type:"string"},columns:{type:"number"}},example:"- picker: { label: Repeat, options: [Never, Daily, Weekly], value: Daily }"},{name:"editor",family:"controls",frame:"S",summary:"Rich-text editor placeholder with an optional toolbar strip.",props:{label:{type:"string",primary:!0},toolbar:{type:"boolean"},rows:{type:"number"}},example:"- editor: { label: Description, toolbar: true }"}];bi.exports={controlPrimitives:ul};});var ki=R((xg,vi)=>{"use strict";var ml=[{name:"tab_bar",defaultVariant:"underline",family:"navigation",frame:"E",summary:"In-page tabs. Pass tabs[] for one line, or children for full control.",props:{tabs:{type:"array",primary:!0},variant:{enum:["underline","pill","enclosed"]}},aliases:{tabs:"tab_bar"},sizing:["tabbar.height"],example:"- tab_bar: { tabs: [{ label: Overview, active: true }, { label: Billing }] }"},{name:"bottom_tab_bar",family:"navigation",frame:"E",summary:"Mobile bottom tab bar, icon above label.",props:{tabs:{type:"array",primary:!0}},sizing:["tabbar.height"],example:"- bottom_tab_bar: { tabs: [{ icon: house, label: Home, active: true }] }"},{name:"breadcrumb",family:"navigation",frame:"N",summary:"Breadcrumb trail.",props:{items:{type:"array",primary:!0},separator:{type:"string"}},example:"- breadcrumb: { items: [Projects, Acme, Settings] }"},{name:"pagination",defaultVariant:"numbers",family:"navigation",frame:"N",summary:"Page controls; variant dots doubles as carousel/onboarding dots.",props:{page:{type:"number",primary:!0},pages:{type:"number"},variant:{enum:["numbers","simple","dots"]}},example:"- pagination: { page: 2, pages: 9 }"},{name:"stepper",family:"navigation",frame:"N",summary:"Wizard progress through named steps.",props:{steps:{type:"array",primary:!0},current:{type:"number"},orientation:{enum:["row","stack"]}},aliases:{wizard:"stepper"},example:"- stepper: { steps: [Account, Plan, Done], current: 2 }"},{name:"nav",family:"navigation",frame:"N",summary:"Vertical side navigation; collapsed renders an icon rail.",props:{items:{type:"array",primary:!0},collapsed:{type:"boolean"},groups:{type:"boolean"}},aliases:{sidenav:"nav"},sizing:["sidebar.width"],example:"- nav: { items: [{ icon: gauge, label: Dashboard, active: true }, { label: Settings }] }"},{name:"menu",family:"navigation",frame:"N",summary:"Menu item list for a dropdown or context overlay; the overlay owns the frame.",props:{items:{type:"array",primary:!0}},example:"- menu: { items: [Rename, { label: Delete, danger: true }] }"},{name:"app_bar",family:"navigation",frame:"E",summary:"Mobile top chrome: leading glyph, title, trailing actions.",props:{title:{type:"string",primary:!0},subtitle:{type:"string"},leading:{type:"string"},actions:{type:"array"}},sizing:["header.height"],example:"- app_bar: { title: Inbox, leading: arrow-left, actions: [search] }"},{name:"action_sheet",family:"navigation",frame:"N",summary:"Native action list for a bottom sheet: choices plus a cancel row.",props:{items:{type:"array",primary:!0},title:{type:"string"},cancel:{type:"string"}},example:"- action_sheet: { title: Share via, items: [Copy link, { label: Delete, danger: true }] }"},{name:"page_header",family:"navigation",frame:"N",summary:"Page title block: breadcrumb, title, subtitle, actions and tabs.",props:{title:{type:"string",primary:!0},subtitle:{type:"string"},breadcrumb:{type:"array"},actions:{type:"array"},tabs:{type:"array"}},example:"- page_header: { title: Projects, actions: [{ label: New, variant: primary }] }"}];vi.exports={navigationPrimitives:ml};});var Si=R((vg,$i)=>{"use strict";var gl=[{name:"table",family:"data",frame:"C",summary:"Data table with typed columns, selection, sorting and loading/empty states.",props:{columns:{type:"array",primary:!0},rows:{type:"array"},caption:{type:"string"},selectable:{type:"boolean"},state:{enum:["default","loading","empty"]},emptyText:{type:"string"},dense:{type:"boolean"},pagination:{type:"boolean"}},sizing:["row.height"],example:"- table: { columns: [Name, Status, Owner], rows: [[Dashboard, Draft, Lee]] }"},{name:"list",family:"data",frame:"C",summary:"List rows. kind covers plain, avatar, action, file, chat and timeline shapes.",props:{items:{type:"array",primary:!0},kind:{enum:["plain","avatar","action","file","chat","timeline","settings"]},divided:{type:"boolean"},selectable:{type:"boolean"},refreshable:{type:"boolean"}},sizing:["row.height"],example:"- list: { kind: avatar, items: [{ title: Ada, text: Invited you }] }"},{name:"chart",family:"data",frame:"C",summary:"Greeked chart placeholder in nine shapes. Deterministic, never random.",props:{chartType:{enum:["bar","vertical","horizontal","line","area","pie","donut","gauge","sparkline","heatmap"],primary:!0},title:{type:"string"},label:{type:"string",aliasOf:"title"},data:{type:"array"},series:{type:"number"},legend:{type:"boolean"},axes:{type:"boolean"},height:{type:"number"}},sizing:["chart.height"],example:"- chart: { chartType: area, title: Signups, legend: true }"},{name:"calendar",family:"data",frame:"S",summary:"Month, week, day or compact picker grid.",props:{view:{enum:["month","week","day","picker"],primary:!0},date:{type:"string"},events:{type:"array"}},aliases:{date_picker:"calendar"},example:"- calendar: { view: month, date: 2026-11 }"},{name:"kanban",family:"data",frame:"N",summary:"Board of columns; each column is a framed surface, the board is not.",props:{columns:{type:"array",primary:!0}},aliases:{board:"kanban"},example:"- kanban: { columns: [{ title: Todo, cards: [Fix login] }] }"},{name:"tree",family:"data",frame:"C",summary:"Nested tree or file browser.",props:{items:{type:"array",primary:!0},expanded:{type:"boolean"}},example:"- tree: { items: [{ label: src, children: [{ label: index.js }] }] }"},{name:"accordion",family:"data",frame:"C",summary:"Collapsible rows; set open on the item that starts expanded.",props:{items:{type:"array",primary:!0}},example:"- accordion: { items: [{ title: Billing, text: ..., open: true }] }"}];$i.exports={dataPrimitives:gl};});var _i=R((kg,Ai)=>{"use strict";var hl=[{name:"alert",defaultVariant:"info",family:"feedback",frame:"S",summary:"Banner or inline alert. Variants differ by glyph, stripe hue and edge weight.",props:{text:{type:"string",primary:!0},title:{type:"string"},variant:{enum:["info","success","warning","error","neutral"]},icon:{type:"string"},dismissible:{type:"boolean"},inline:{type:"boolean"}},aliases:{banner:"alert",callout:"alert"},example:"- alert: { title: Trial ends soon, text: 3 days left, variant: warning }"}];Ai.exports={feedbackPrimitives:hl};});var Ti=R(($g,Pi)=>{"use strict";var wl=[{name:"section",family:"containers",frame:"C",summary:"Generic container. The frame rules decide whether it gets a box.",props:{title:{type:"string",primary:!0},description:{type:"string"}},example:"- section: { title: Billing, children: [...] }"},{name:"card",family:"containers",frame:"S",summary:"Always a framed card, at any nesting depth.",props:{title:{type:"string",primary:!0},description:{type:"string"},media:{type:"string"},footer:{type:"boolean"}},example:"- card: { title: Revenue, children: [...] }"},{name:"stack",family:"containers",frame:"N",summary:"Vertical layout group. Never framed.",props:{gap:{type:"number"},padding:{type:"number"},align:{type:"string"}},example:"- stack: { gap: 12, children: [...] }"},{name:"row",family:"containers",frame:"N",summary:"Horizontal layout group. Never framed.",props:{gap:{type:"number"},padding:{type:"number"},align:{type:"string"},justify:{type:"string"},wrap:{type:"boolean"},nowrap:{type:"boolean"}},example:"- row: { gap: 8, justify: space-between, children: [...] }"},{name:"grid",family:"containers",frame:"N",summary:"Grid layout group. Never framed; its children become framed tiles.",props:{columns:{type:"number"},gap:{type:"number"},minItemWidth:{type:"number"}},example:"- grid: { columns: 3, children: [...] }"},{name:"split",family:"containers",frame:"N",summary:"Side-by-side resizable panes. The panes are framed, the split is not.",props:{gap:{type:"number"},orientation:{enum:["row","stack"]}},example:"- split: { children: [{ card: ... }, { card: ... }] }"},{name:"form",family:"containers",frame:"N",summary:"Groups fields and a submit action. Never framed; wrap in a card for a box.",props:{title:{type:"string",primary:!0},submit:{type:"string"},columns:{type:"number"}},example:"- form: { title: Profile, submit: Save, children: [...] }"},{name:"carousel",family:"containers",frame:"C",summary:"Horizontal slide strip with dots/arrows.",props:{dots:{type:"boolean"},arrows:{type:"boolean"},items:{type:"array"}},example:"- carousel: { dots: true, items: [Slide one, Slide two] }"}];Pi.exports={containerPrimitives:wl};});var Ee=R((Sg,ji)=>{"use strict";var{textPrimitives:yl}=yi(),{controlPrimitives:bl}=xi(),{navigationPrimitives:xl}=ki(),{dataPrimitives:vl}=Si(),{feedbackPrimitives:kl}=_i(),{containerPrimitives:$l}=Ti(),Sl=["containers","text","controls","navigation","data","feedback"],ft=[...$l,...yl,...bl,...xl,...vl,...kl],Ct=new Map(ft.map(e=>[e.name,e])),Et=new Map;for(let e of ft)for(let[r,t]of Object.entries(e.aliases||{}))Et.set(r,t);function Ot(e){return typeof e!="string"?null:Ct.get(e)||Ct.get(Et.get(e))||null}function Al(e){if(typeof e!="string")return null;if(Ct.has(e))return e;let r=Et.get(e);return r&&Ct.has(r)?r:null}function _l(){return ft.map(e=>e.name)}function Pl(e){return ft.filter(r=>r.family===e)}function Tl(e){let r=Ot(e);if(!r)return null;let t=Object.entries(r.props||{}).find(([,n])=>n.primary===!0);return t?t[0]:null}function jl(e){let r=Ot(e);return r?new Set(Object.keys(r.props||{})):null}function Il(e){let r=Ot(e);return r?r.frame:null}ji.exports={PRIMITIVES:ft,FAMILY_ORDER:Sl,ALIASES:Et,getPrimitive:Ot,resolvePrimitiveName:Al,primitiveNames:_l,primitivesByFamily:Pl,primaryProp:Tl,knownProps:jl,frameClass:Il};});var Ar=R((Ag,Ii)=>{"use strict";var{primitiveNames:Cl}=Ee(),El=new Set(Cl()),Ol={heading:new Set(["text","label","level"]),paragraph:new Set(["text","label"]),text:new Set(["text","label","variant"]),image:new Set(["src","alt","width","height"]),icon:new Set(["name","style","size"]),button:new Set(["label","icon","iconStyle","iconSize","variant"]),tab_bar:new Set([]),bottom_tab_bar:new Set([]),input:new Set(["label","placeholder","inputType"]),textarea:new Set(["label","placeholder","rows"]),select:new Set(["label","placeholder","options"]),checkbox:new Set(["label"]),radio:new Set(["label"]),toggle:new Set(["label"]),chart:new Set(["chartType","title","label","data"]),table:new Set(["columns","rows","emptyText","surface"]),section:new Set(["title"]),divider:new Set([]),spacer:new Set(["size"])};Ii.exports={PRIMITIVE_COMPONENTS:El,PRIMITIVE_PROP_KEYS:Ol};});var zi=R((_g,Ni)=>{"use strict";var{PRIMITIVE_COMPONENTS:Rl}=Ar(),Ci=/^[a-z][a-z0-9_]*$/;function Ke(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function Tr(e){if(Array.isArray(e))return e.map(t=>Tr(t));if(!Ke(e))return e;let r={};for(let[t,n]of Object.entries(e))r[t]=Tr(n);return r}function Ei(e){return Ke(e?.imports)?e.imports:{}}function Rt(e,r){return e?`${e}.${r}`:r}function Oi(e,r,t,n){if(typeof e!="string")return e;let i=e.trim();if(!i)return e;if(i.includes(".")){let[a]=i.split(".");return t.has(a)?Rt(n,i):i}return r.has(i)?Rt(n,i):i}function Ri(e,r){if(Ke(e)&&(typeof e.use=="string"&&(e.use=Oi(e.use,r.localComponentIds,r.importAliases,r.namespacePrefix)),typeof e.component=="string"&&!Rl.has(e.component)&&(e.component=Oi(e.component,r.localComponentIds,r.importAliases,r.namespacePrefix)),Array.isArray(e.children)))for(let t of e.children)Ri(t,r);}function _r(e,r){for(let[t,n]of Object.entries(r.components)){let i=e.sources[t],a=r.sources[t];if(i){if(i.sourcePath===a.sourcePath&&i.localId===a.localId)continue;return {ok:!1,error:`Duplicate component id "${t}" from ${a.sourcePath} conflicts with ${i.sourcePath}.`}}e.components[t]=n,e.sources[t]=a;}return {ok:!0}}function Pr(){return {components:Object.create(null),sources:Object.create(null)}}function Nl({loadDocument:e,resolveImportPath:r,canonicalPath:t=i=>i,formatPath:n=i=>i}){function i(s,l,c=[]){let p=t(s);if(c.includes(p))return {ok:!1,error:`Circular component import detected: ${[...c,p].map(z=>n(z)).join(" -> ")}`};let d;try{d=e(p);}catch(O){return {ok:!1,error:O.message}}if(d.documentType!=="components")return {ok:!1,error:`Imported file "${p}" must be a components document.`};let u=Pr(),g=Ke(d.document?.components)?d.document.components:{},w=new Set(Object.keys(g)),_=Ei(d.document),j=new Set(Object.keys(_)),T={localComponentIds:w,importAliases:j,namespacePrefix:l};for(let[O,z]of Object.entries(g)){if(!Ke(z)||!Ke(z.root))continue;let q=Rt(l,O),F=Tr(z);Ri(F.root,T),u.components[q]=F,u.sources[q]={sourcePath:p,localId:O};}for(let[O,z]of Object.entries(_)){if(!Ci.test(O))return {ok:!1,error:`Invalid import alias "${O}" in ${p}.`};if(typeof z!="string"||!z.trim())return {ok:!1,error:`Import "${O}" in ${p} must be a relative file path.`};let q=r(p,z.trim()),F=i(q,Rt(l,O),[...c,p]);if(!F.ok)return F;let I=_r(u,F.registry);if(!I.ok)return I}return {ok:!0,registry:u}}function a(s,l){let c=Ei(l),p=Pr();for(let[d,u]of Object.entries(c)){if(!Ci.test(d))return {ok:!1,error:`Invalid import alias "${d}" in ${s}.`};if(typeof u!="string"||!u.trim())return {ok:!1,error:`Import "${d}" in ${s} must be a relative file path.`};let g=r(s,u.trim()),w=i(g,d,[t(s)]);if(!w.ok)return w;let _=_r(p,w.registry);if(!_.ok)return _}return {ok:!0,registry:p}}return {createEmptyRegistry:Pr,mergeComponentRegistry:_r,loadComponentsDocumentRegistry:i,loadImportedComponentRegistry:a}}Ni.exports={createComponentRegistryResolver:Nl};});var Li=R((Cg,Dl)=>{Dl.exports={$schema:"https://json-schema.org/draft/2020-12/schema",$id:"https://wireframe.spec/schema/v1.2.json",title:"Wireframe Specification v1.2",type:"object",oneOf:[{$ref:"#/$defs/ManifestDocument"},{$ref:"#/$defs/SitemapDocument"},{$ref:"#/$defs/TemplatesDocument"},{$ref:"#/$defs/ComponentsDocument"},{$ref:"#/$defs/PageDocument"},{$ref:"#/$defs/DatasetDocument"}],$defs:{Id:{type:"string",pattern:"^[a-z][a-z0-9_]*$"},ComponentRef:{type:"string",pattern:"^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$"},StateKey:{type:"string",pattern:"^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$"},ImportMap:{type:"object",propertyNames:{$ref:"#/$defs/Id"},additionalProperties:{type:"string"}},Expression:{type:"string",pattern:"^\\{\\{(state|appState|route|event|props|item)\\.[a-z][a-z0-9_\\.]*\\}\\}$"},Condition:{oneOf:[{$ref:"#/$defs/CondStateEquals"},{$ref:"#/$defs/CondRouteMatch"},{$ref:"#/$defs/CondCompare"},{$ref:"#/$defs/CondAnd"},{$ref:"#/$defs/CondOr"},{$ref:"#/$defs/CondNot"}]},CondStateEquals:{type:"object",additionalProperties:!1,required:["type","scope","key","equals"],properties:{type:{const:"state_equals"},scope:{type:"string",enum:["page","app"]},key:{$ref:"#/$defs/StateKey"},equals:{}}},CondRouteMatch:{type:"object",additionalProperties:!1,required:["type","routeId"],properties:{type:{const:"route_match"},routeId:{$ref:"#/$defs/Id"}}},CondCompare:{type:"object",additionalProperties:!1,required:["type","left","op","right"],properties:{type:{const:"compare"},left:{oneOf:[{$ref:"#/$defs/Expression"},{type:"string"},{type:"number"},{type:"boolean"},{type:"null"}]},op:{type:"string",enum:["eq","ne","gt","gte","lt","lte"]},right:{oneOf:[{$ref:"#/$defs/Expression"},{type:"string"},{type:"number"},{type:"boolean"},{type:"null"}]}}},CondAnd:{type:"object",additionalProperties:!1,required:["type","conditions"],properties:{type:{const:"and"},conditions:{type:"array",minItems:1,items:{$ref:"#/$defs/Condition"}}}},CondOr:{type:"object",additionalProperties:!1,required:["type","conditions"],properties:{type:{const:"or"},conditions:{type:"array",minItems:1,items:{$ref:"#/$defs/Condition"}}}},CondNot:{type:"object",additionalProperties:!1,required:["type","condition"],properties:{type:{const:"not"},condition:{$ref:"#/$defs/Condition"}}},Size:{type:"object",additionalProperties:!1,properties:{width:{oneOf:[{type:"number",minimum:0},{type:"string"}]},height:{oneOf:[{type:"number",minimum:0},{type:"string"}]},minWidth:{type:"number",minimum:0},maxWidth:{type:"number",minimum:0},minHeight:{type:"number",minimum:0},maxHeight:{type:"number",minimum:0}}},GridItem:{type:"object",additionalProperties:!1,properties:{span:{type:"integer",minimum:1},offset:{type:"integer",minimum:0},row:{type:"integer",minimum:1},column:{type:"integer",minimum:1}}},Visibility:{type:"object",additionalProperties:!1,required:["condition"],properties:{condition:{$ref:"#/$defs/Condition"}}},Accessibility:{type:"object",additionalProperties:!1,properties:{label:{type:"string"},role:{type:"string"},description:{type:"string"}}},Binding:{type:"object",additionalProperties:!1,required:["source"],properties:{source:{oneOf:[{$ref:"#/$defs/Expression"},{$ref:"#/$defs/Id"}],description:"Expression for single-value binding, or dataSource ID for collection binding"},itemVar:{type:"string"}}},Selection:{type:"object",additionalProperties:!1,required:["scope","stateKey"],properties:{selectable:{type:"boolean"},scope:{type:"string",enum:["page","app"]},stateKey:{$ref:"#/$defs/StateKey"}}},Position:{type:"object",additionalProperties:!1,description:"Positioning for children of absolute layout containers",properties:{top:{type:"number"},left:{type:"number"},right:{type:"number"},bottom:{type:"number"}}},Interaction:{type:"object",additionalProperties:!1,required:["type"],properties:{type:{type:"string",enum:["navigation","open_overlay","close_overlay","toggle","set_state","submit","action","gesture"]},targetRoute:{$ref:"#/$defs/Id"},targetOverlay:{$ref:"#/$defs/Id"},scope:{type:"string",enum:["page","app"]},stateKey:{$ref:"#/$defs/StateKey"},value:{},formId:{$ref:"#/$defs/Id"},actionId:{$ref:"#/$defs/Id"},gestureType:{type:"string",enum:["swipe_left","swipe_right","swipe_up","swipe_down","long_press","pinch","double_tap"]},condition:{$ref:"#/$defs/Condition"}}},Overlay:{type:"object",additionalProperties:!1,required:["id","type","content"],properties:{id:{$ref:"#/$defs/Id"},type:{type:"string",enum:["dropdown","popover","menu","modal","drawer_left","drawer_right","bottom_sheet","toast","alert","tooltip"]},trigger:{$ref:"#/$defs/Id"},placement:{type:"string",enum:["top","bottom","left","right","center"]},dismissOn:{type:"array",items:{type:"string",enum:["backdrop","escape","button","timeout","outside"]}},size:{$ref:"#/$defs/Size"},content:{type:"array",items:{$ref:"#/$defs/Node"}},wireframeStyle:{$ref:"#/$defs/WireframeStyleOverride"},props:{type:"object",additionalProperties:!1,properties:{title:{type:"string"},actions:{type:"array",items:{type:"object",additionalProperties:!1,properties:{label:{type:"string"},variant:{type:"string",enum:["primary","secondary","ghost","danger","link"]}}}}}}}},Pane:{type:"object",additionalProperties:!1,required:["resizable","collapsible"],properties:{side:{type:"string",enum:["left","right","center"]},defaultSize:{type:"integer",minimum:0},minSize:{type:"integer",minimum:0},maxSize:{type:"integer",minimum:0},collapsedSize:{type:"integer",minimum:0},resizable:{type:"boolean"},collapsible:{type:"boolean"},state:{type:"object",additionalProperties:!1,required:["scope","sizeKey","collapsedKey"],properties:{scope:{type:"string",enum:["app","page"]},sizeKey:{$ref:"#/$defs/StateKey"},collapsedKey:{$ref:"#/$defs/StateKey"}}}}},WireframeStyle:{type:"object",additionalProperties:!1,required:["border"],properties:{border:{type:"object",additionalProperties:!1,required:["style"],properties:{style:{type:"string",enum:["solid","dashed"]},width:{type:"string",enum:["thin","medium"]}}},corner:{type:"object",additionalProperties:!1,properties:{style:{type:"string",enum:["sharp","rounded","pill"]},radius:{type:"number",minimum:0}}}}},WireframeStyleOverride:{type:"object",additionalProperties:!1,description:"Partial wireframe style for per-node and per-overlay overrides. No fields required \u2014 inherits from page.",properties:{border:{type:"object",additionalProperties:!1,properties:{style:{type:"string",enum:["solid","dashed"]},width:{type:"string",enum:["thin","medium"]}}},corner:{type:"object",additionalProperties:!1,properties:{style:{type:"string",enum:["sharp","rounded","pill"]},radius:{type:"number",minimum:0}}}}},Viewport:{type:"object",additionalProperties:!1,required:["device"],properties:{device:{type:"string",enum:["mobile","tablet","web"]},orientation:{type:"string",enum:["portrait","landscape"]},platform:{type:"string",enum:["web","ios","android"],description:"Chrome skin. Defaults to ios for mobile and tablet, web otherwise. Changes chrome only, never which elements exist."}},if:{properties:{device:{enum:["mobile","tablet"]}}},then:{required:["device","orientation"]}},PrimitiveComponent:{type:"string",enum:["accordion","action_sheet","alert","app_bar","avatar","badge","bottom_tab_bar","breadcrumb","button","calendar","card","carousel","chart","checkbox","choice_group","code","divider","editor","empty_state","form","grid","heading","icon","image","input","kanban","list","menu","nav","page_header","pagination","paragraph","picker","progress","radio","rating","row","section","segmented","select","skeleton","spacer","split","stack","stat","stepper","tab_bar","table","tags_input","text","textarea","toggle","tree","upload"]},Layout:{type:"object",additionalProperties:!1,required:["type"],properties:{type:{type:"string",enum:["stack","row","grid","absolute","overlay"]},gap:{type:"number",minimum:0},padding:{type:"number",minimum:0},columns:{type:"integer",minimum:1},justify:{type:"string",enum:["flex-start","flex-end","center","space-between","space-around","space-evenly","stretch","start","end"]},align:{type:"string",enum:["flex-start","flex-end","center","stretch","baseline","start","end"]},separatorPolicy:{type:"string",enum:["auto","gutters","divide","none"],description:"Shorthand separator policy. auto/divide render parent dividers only when gap is 0; gutters/no dividers win when gap is greater than 0."},separators:{type:"string",enum:["none","between"],description:"Draw dividers between sibling children. Only effective when gap is 0."},separatorStyle:{type:"string",enum:["solid","dashed"],description:"Line style for parent separators."}}},PageRendering:{type:"object",additionalProperties:!1,properties:{mode:{type:"string",enum:["line","card"],description:"Rendering mode. line = blueprint/schematic. card = greyscale product mock."},density:{type:"string",enum:["comfortable","compact"],description:"Layout density. comfortable = default spacing. compact = reduced spacing."},explain:{type:"boolean",description:"Emit data-wf-why on every node, explaining its frame decision."}}},Node:{type:"object",additionalProperties:!1,required:["id"],properties:{id:{$ref:"#/$defs/Id"},component:{anyOf:[{$ref:"#/$defs/PrimitiveComponent"},{$ref:"#/$defs/Id"}],description:"Primitive component name or reusable component ID"},use:{$ref:"#/$defs/ComponentRef"},injectable:{type:"boolean",const:!0},props:{type:"object"},role:{anyOf:[{$ref:"#/$defs/Role"},{type:"string"}],description:"Semantic role. A known role drives built-in proportions and the frame decision."},layout:{$ref:"#/$defs/Layout"},size:{$ref:"#/$defs/Size"},gridItem:{$ref:"#/$defs/GridItem"},visibility:{$ref:"#/$defs/Visibility"},accessibility:{$ref:"#/$defs/Accessibility"},binding:{$ref:"#/$defs/Binding"},interaction:{type:"array",items:{$ref:"#/$defs/Interaction"}},selection:{$ref:"#/$defs/Selection"},stateBindings:{type:"object",additionalProperties:{$ref:"#/$defs/Expression"}},position:{$ref:"#/$defs/Position"},surface:{type:"boolean",description:"Explicitly marks a node as a framed surface or forces it to remain content-only."},elevation:{type:"integer",minimum:0,maximum:3,description:"Card-mode elevation token. Ignored in line mode."},pane:{$ref:"#/$defs/Pane"},wireframeStyle:{$ref:"#/$defs/WireframeStyleOverride"},children:{type:"array",items:{$ref:"#/$defs/Node"}},sticky:{type:"string",enum:["top","bottom","none"],description:"Stays at an edge of its containing scroll area. Put the bar before the content it must stay above."}},allOf:[{oneOf:[{required:["component"]},{required:["use"]},{required:["injectable"]}]},{if:{properties:{component:{const:"section"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_section"}}}},{if:{properties:{component:{const:"card"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_card"}}}},{if:{properties:{component:{const:"stack"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_stack"}}}},{if:{properties:{component:{const:"row"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_row"}}}},{if:{properties:{component:{const:"grid"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_grid"}}}},{if:{properties:{component:{const:"split"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_split"}}}},{if:{properties:{component:{const:"form"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_form"}}}},{if:{properties:{component:{const:"carousel"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_carousel"}}}},{if:{properties:{component:{const:"heading"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_heading"}}}},{if:{properties:{component:{const:"paragraph"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_paragraph"}}}},{if:{properties:{component:{const:"text"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_text"}}}},{if:{properties:{component:{const:"code"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_code"}}}},{if:{properties:{component:{const:"badge"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_badge"}}}},{if:{properties:{component:{const:"avatar"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_avatar"}}}},{if:{properties:{component:{const:"icon"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_icon"}}}},{if:{properties:{component:{const:"image"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_image"}}}},{if:{properties:{component:{const:"rating"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_rating"}}}},{if:{properties:{component:{const:"stat"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_stat"}}}},{if:{properties:{component:{const:"progress"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_progress"}}}},{if:{properties:{component:{const:"skeleton"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_skeleton"}}}},{if:{properties:{component:{const:"divider"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_divider"}}}},{if:{properties:{component:{const:"spacer"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_spacer"}}}},{if:{properties:{component:{const:"empty_state"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_empty_state"}}}},{if:{properties:{component:{const:"button"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_button"}}}},{if:{properties:{component:{const:"segmented"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_segmented"}}}},{if:{properties:{component:{const:"input"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_input"}}}},{if:{properties:{component:{const:"textarea"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_textarea"}}}},{if:{properties:{component:{const:"select"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_select"}}}},{if:{properties:{component:{const:"checkbox"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_checkbox"}}}},{if:{properties:{component:{const:"radio"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_radio"}}}},{if:{properties:{component:{const:"toggle"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_toggle"}}}},{if:{properties:{component:{const:"choice_group"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_choice_group"}}}},{if:{properties:{component:{const:"tags_input"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_tags_input"}}}},{if:{properties:{component:{const:"upload"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_upload"}}}},{if:{properties:{component:{const:"picker"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_picker"}}}},{if:{properties:{component:{const:"editor"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_editor"}}}},{if:{properties:{component:{const:"tab_bar"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_tab_bar"}}}},{if:{properties:{component:{const:"bottom_tab_bar"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_bottom_tab_bar"}}}},{if:{properties:{component:{const:"breadcrumb"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_breadcrumb"}}}},{if:{properties:{component:{const:"pagination"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_pagination"}}}},{if:{properties:{component:{const:"stepper"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_stepper"}}}},{if:{properties:{component:{const:"nav"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_nav"}}}},{if:{properties:{component:{const:"menu"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_menu"}}}},{if:{properties:{component:{const:"app_bar"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_app_bar"}}}},{if:{properties:{component:{const:"action_sheet"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_action_sheet"}}}},{if:{properties:{component:{const:"page_header"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_page_header"}}}},{if:{properties:{component:{const:"table"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_table"}}}},{if:{properties:{component:{const:"list"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_list"}}}},{if:{properties:{component:{const:"chart"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_chart"}}}},{if:{properties:{component:{const:"calendar"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_calendar"}}}},{if:{properties:{component:{const:"kanban"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_kanban"}}}},{if:{properties:{component:{const:"tree"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_tree"}}}},{if:{properties:{component:{const:"accordion"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_accordion"}}}},{if:{properties:{component:{const:"alert"}},required:["component"]},then:{properties:{props:{$ref:"#/$defs/PrimitiveProps_alert"}}}}]},ManifestDocument:{type:"object",additionalProperties:!1,required:["documentType","specVersion","id","manifest"],properties:{documentType:{const:"manifest"},specVersion:{type:"string",enum:["1.1","1.2"]},id:{$ref:"#/$defs/Id"},manifest:{type:"object",required:["projectId","name","schemaVersion"],properties:{projectId:{$ref:"#/$defs/Id"},name:{type:"string"},schemaVersion:{type:"string"},createdWithCLI:{type:"string"},defaultGridColumns:{type:"integer",minimum:1},defaultWireframeStyle:{$ref:"#/$defs/WireframeStyle"},sizing:{$ref:"#/$defs/SizingTokens"},designSystem:{$ref:"#/$defs/DesignSystem"}}}}},SitemapDocument:{type:"object",additionalProperties:!1,required:["documentType","specVersion","id","routes"],properties:{documentType:{const:"sitemap"},specVersion:{const:"1.1"},id:{$ref:"#/$defs/Id"},defaultTemplate:{$ref:"#/$defs/Id"},appState:{type:"object"},contexts:{type:"object",additionalProperties:{type:"object",properties:{minWidth:{type:"integer",minimum:0},maxWidth:{type:"integer",minimum:0}}}},routes:{type:"array",items:{type:"object",additionalProperties:!1,required:["id","path","page"],properties:{id:{$ref:"#/$defs/Id"},path:{type:"string"},page:{$ref:"#/$defs/Id"},template:{$ref:"#/$defs/Id"}}}}}},TemplatesDocument:{type:"object",additionalProperties:!1,required:["documentType","specVersion","id","templates"],properties:{documentType:{const:"templates"},specVersion:{const:"1.1"},id:{$ref:"#/$defs/Id"},imports:{$ref:"#/$defs/ImportMap"},templates:{type:"object",additionalProperties:{type:"object",required:["layout","regions"],properties:{layout:{$ref:"#/$defs/Layout"},regions:{type:"array",items:{type:"object",required:["id","kind"],properties:{id:{$ref:"#/$defs/Id"},kind:{type:"string",enum:["persistent","slot"]},sticky:{type:"string",enum:["top","bottom"],description:"Makes this top-level region sticky during scroll. top = sticks to top of viewport. bottom = sticks to bottom."},component:{type:"string"},use:{$ref:"#/$defs/Id"},layout:{$ref:"#/$defs/Layout"},size:{$ref:"#/$defs/Size"},pane:{$ref:"#/$defs/Pane"},children:{type:"array",items:{$ref:"#/$defs/Node"}},role:{anyOf:[{$ref:"#/$defs/Role"},{type:"string"}],description:"Semantic role. A known role drives built-in proportions and the frame decision."},surface:{type:"boolean",description:"Force this region to draw a frame, or force it not to."}}}},overlays:{type:"array",items:{$ref:"#/$defs/Overlay"}}}}}}},ComponentsDocument:{type:"object",additionalProperties:!1,required:["documentType","specVersion","id","components"],properties:{documentType:{const:"components"},specVersion:{const:"1.1"},id:{$ref:"#/$defs/Id"},imports:{$ref:"#/$defs/ImportMap"},components:{type:"object",additionalProperties:{type:"object",required:["root"],properties:{root:{$ref:"#/$defs/Node"},propDefaults:{type:"object"},propHints:{type:"object"}}}}}},PageDocument:{type:"object",additionalProperties:!1,required:["documentType","specVersion","id","page"],properties:{documentType:{const:"page"},specVersion:{const:"1.1"},id:{$ref:"#/$defs/Id"},imports:{$ref:"#/$defs/ImportMap"},page:{type:"object",required:["id","template","viewport","slots"],properties:{id:{$ref:"#/$defs/Id"},template:{$ref:"#/$defs/Id"},viewport:{$ref:"#/$defs/Viewport"},wireframeStyle:{$ref:"#/$defs/WireframeStyle"},renderMode:{type:"string",enum:["line","card"],description:"Shorthand alias for rendering.mode."},rendering:{$ref:"#/$defs/PageRendering"},pageState:{type:"object"},dataSources:{type:"array",items:{type:"object",required:["id","dataset"],properties:{id:{$ref:"#/$defs/Id"},dataset:{$ref:"#/$defs/Id"}}}},actions:{type:"object"},slots:{type:"array",items:{type:"object",required:["slotId","content"],properties:{slotId:{$ref:"#/$defs/Id"},content:{type:"array",items:{$ref:"#/$defs/Node"}}}}},injectables:{type:"array",items:{type:"object",required:["injectableId","content"],properties:{injectableId:{$ref:"#/$defs/Id"},content:{type:"array",items:{$ref:"#/$defs/Node"}}}}},overlays:{type:"array",items:{$ref:"#/$defs/Overlay"}}}}}},DatasetDocument:{type:"object",additionalProperties:!1,required:["documentType","specVersion","id","dataset"],properties:{documentType:{const:"dataset"},specVersion:{const:"1.1"},id:{$ref:"#/$defs/Id"},dataset:{type:"object",required:["id","primaryKey","items"],properties:{id:{$ref:"#/$defs/Id"},primaryKey:{type:"string"},fields:{type:"array",items:{type:"string"},description:"Expected field names for items (informational, used for validation hints)"},items:{type:"array",items:{type:"object"},description:"Array of plain key-value objects, each containing the primaryKey field"}}}}},PrimitiveAlias:{type:"string",enum:["autocomplete","banner","board","callout","chip","combobox","date_picker","kpi","loader","media","metric","pill","sidenav","spinner","switch","tabs","tag","wizard"]},Role:{type:"string",enum:["app_bar","aside","content","dialog","drawer","footer","form","header","main","nav","sheet","sidebar","tabbar","toolbar"]},SizingTokens:{type:"object",additionalProperties:!1,description:"Project-wide overrides for built-in proportions, token name to pixels.",properties:{"aside.width":{type:"number",minimum:0},"card.gap":{type:"number",minimum:0},"card.padding":{type:"number",minimum:0},"chart.height":{type:"number",minimum:0},"content.narrowWidth":{type:"number",minimum:0},"control.height":{type:"number",minimum:0},"control.minWidth":{type:"number",minimum:0},"drawer.width":{type:"number",minimum:0},"footer.minHeight":{type:"number",minimum:0},"grid.gap":{type:"number",minimum:0},"header.height":{type:"number",minimum:0},"homeindicator.height":{type:"number",minimum:0},"modal.width":{type:"number",minimum:0},"page.gutter":{type:"number",minimum:0},"row.height":{type:"number",minimum:0},"sheet.maxHeight":{type:"number",minimum:0},"sidebar.collapsedWidth":{type:"number",minimum:0},"sidebar.minWidth":{type:"number",minimum:0},"sidebar.width":{type:"number",minimum:0},"stat.minHeight":{type:"number",minimum:0},"statusbar.height":{type:"number",minimum:0},"tabbar.height":{type:"number",minimum:0}}},SkinColors:{type:"object",additionalProperties:!1,properties:{text:{type:"string",pattern:"^#[0-9A-Fa-f]{6}$"},border:{type:"string",pattern:"^#[0-9A-Fa-f]{6}$"},accent:{type:"string",pattern:"^#[0-9A-Fa-f]{6}$"},background:{type:"string",pattern:"^(#[0-9A-Fa-f]{6}|transparent)$"}}},SkinAppearance:{type:"object",additionalProperties:!1,properties:{border:{type:"object",additionalProperties:!1,properties:{style:{type:"string",enum:["solid","dashed"]},width:{type:"string",enum:["thin","medium"]}}},corner:{type:"object",additionalProperties:!1,properties:{style:{type:"string",enum:["sharp","rounded","pill"]},radius:{type:"number",minimum:0}}},colors:{$ref:"#/$defs/SkinColors"}}},Skin:{type:"object",additionalProperties:!1,required:["name"],properties:{name:{type:"string"},defaults:{$ref:"#/$defs/SkinAppearance"},roles:{type:"object",properties:{},additionalProperties:{$ref:"#/$defs/SkinAppearance"}}}},DesignSystem:{type:"object",additionalProperties:!1,required:["skins"],properties:{activeSkin:{type:"string"},skins:{type:"object",properties:{},additionalProperties:{$ref:"#/$defs/Skin"}}}},PrimitiveProps_section:{type:"object",description:"Generic container. The frame rules decide whether it gets a box.",properties:{title:{type:"string"},description:{type:"string"}}},PrimitiveProps_card:{type:"object",description:"Always a framed card, at any nesting depth.",properties:{title:{type:"string"},description:{type:"string"},media:{type:"string"},footer:{type:"boolean"}}},PrimitiveProps_stack:{type:"object",description:"Vertical layout group. Never framed.",properties:{gap:{type:"number"},padding:{type:"number"},align:{type:"string"}}},PrimitiveProps_row:{type:"object",description:"Horizontal layout group. Never framed.",properties:{gap:{type:"number"},padding:{type:"number"},align:{type:"string"},justify:{type:"string"},wrap:{type:"boolean"},nowrap:{type:"boolean"}}},PrimitiveProps_grid:{type:"object",description:"Grid layout group. Never framed; its children become framed tiles.",properties:{columns:{type:"number"},gap:{type:"number"},minItemWidth:{type:"number"}}},PrimitiveProps_split:{type:"object",description:"Side-by-side resizable panes. The panes are framed, the split is not.",properties:{gap:{type:"number"},orientation:{type:"string",enum:["row","stack"]}}},PrimitiveProps_form:{type:"object",description:"Groups fields and a submit action. Never framed; wrap in a card for a box.",properties:{title:{type:"string"},submit:{type:"string"},columns:{type:"number"}}},PrimitiveProps_carousel:{type:"object",description:"Horizontal slide strip with dots/arrows.",properties:{dots:{type:"boolean"},arrows:{type:"boolean"},items:{type:"array"}}},PrimitiveProps_heading:{type:"object",description:"Section or page heading, level 1-6.",properties:{text:{type:"string"},label:{type:"string",description:"Accepted alias for text; text wins when both are set."},level:{type:"number"}}},PrimitiveProps_paragraph:{type:"object",description:"Body copy. Without text it renders skeleton lines.",properties:{text:{type:"string"},label:{type:"string",description:"Accepted alias for text; text wins when both are set."},lines:{type:"number"}}},PrimitiveProps_text:{type:"object",description:"Inline text run.",properties:{text:{type:"string"},label:{type:"string",description:"Accepted alias for text; text wins when both are set."},variant:{type:"string",enum:["body","meta","label","caption","mono"]}}},PrimitiveProps_code:{type:"object",description:"Monospaced code block. Set inline: true for an inline run.",properties:{text:{type:"string"},language:{type:"string"},inline:{type:"boolean"}}},PrimitiveProps_badge:{type:"object",description:"Badge, pill, chip, tag or status dot. variant is the shape, tone the status.",properties:{text:{type:"string"},variant:{type:"string",enum:["neutral","outline","dot","pill"]},tone:{type:"string",enum:["neutral","info","success","warning","danger"]},icon:{type:"string"}}},PrimitiveProps_avatar:{type:"object",description:"User avatar from initials or an image; group renders a stack with +n.",properties:{name:{type:"string"},src:{type:"string"},size:{type:"string",enum:["xs","sm","md","lg","xl"]},shape:{type:"string",enum:["circle","square"]},group:{type:"array"},overflow:{type:"number"}}},PrimitiveProps_icon:{type:"object",description:"Font Awesome icon; falls back to a lettered glyph box without the font.",properties:{name:{type:"string"},style:{type:"string",enum:["solid","regular","brands"]},size:{type:"string"}}},PrimitiveProps_image:{type:"object",description:"Image or media placeholder. kind picks the placeholder glyph.",properties:{src:{type:"string"},alt:{type:"string"},kind:{type:"string",enum:["image","video","map","embed","logo"]},ratio:{type:"string"},width:{type:["number","string"]},height:{type:["number","string"]}}},PrimitiveProps_rating:{type:"object",description:"Star rating with optional review count.",properties:{value:{type:"number"},max:{type:"number"},count:{type:["number","string"]}}},PrimitiveProps_stat:{type:"object",description:"KPI tile: label, value, optional delta/trend/sparkline.",properties:{label:{type:"string"},value:{type:["string","number"]},delta:{type:"string"},trend:{type:"string",enum:["up","down","flat"]},icon:{type:"string"},sparkline:{type:"boolean"}}},PrimitiveProps_progress:{type:"object",description:"Progress bar, ring or spinner.",properties:{value:{type:"number"},kind:{type:"string",enum:["bar","circle","spinner"]},label:{type:"string"},indeterminate:{type:"boolean"}}},PrimitiveProps_skeleton:{type:"object",description:"Explicit loading placeholder block.",properties:{lines:{type:"number"},avatar:{type:"boolean"},width:{type:["number","string"]}}},PrimitiveProps_divider:{type:"object",description:"Horizontal or vertical rule, optionally labelled.",properties:{label:{type:"string"},orientation:{type:"string",enum:["horizontal","vertical"]}}},PrimitiveProps_spacer:{type:"object",description:"Fixed or flexible empty space.",properties:{size:{type:["number","string"]}}},PrimitiveProps_empty_state:{type:"object",description:"Centred empty, error, 404 or offline state with an optional action.",properties:{title:{type:"string"},text:{type:"string"},icon:{type:"string"},action:{type:"string"},variant:{type:"string",enum:["empty","error","404","offline"]}}},PrimitiveProps_button:{type:"object",description:"Button in five variants, three sizes; iconOnly and fab for icon buttons.",properties:{label:{type:"string"},icon:{type:"string"},iconStyle:{type:"string",enum:["solid","regular","brands"]},iconSize:{type:"string"},iconPosition:{type:"string",enum:["start","end","center"]},route:{type:"string"},variant:{type:"string",enum:["primary","secondary","ghost","danger","link"]},size:{type:"string",enum:["sm","md","lg"]},iconOnly:{type:"boolean"},loading:{type:"boolean"},disabled:{type:"boolean"},fab:{type:"boolean"}}},PrimitiveProps_segmented:{type:"object",description:"Segmented control / attached button group.",properties:{options:{type:"array"},value:{type:"string"},size:{type:"string",enum:["sm","md","lg"]}}},PrimitiveProps_input:{type:"object",description:"Single-line field. inputType covers search, date, range, otp, colour and more.",properties:{label:{type:"string"},variant:{type:"string",enum:["default","plain"]},placeholder:{type:"string"},inputType:{type:"string",enum:["text","password","email","number","search","tel","url","date","time","datetime","color","range","otp","stepper"]},value:{type:["string","number"]},icon:{type:"string"},iconStyle:{type:"string",enum:["solid","regular","brands"]},iconPosition:{type:"string",enum:["start","end","center"]},prefix:{type:"string"},suffix:{type:"string"},help:{type:"string"},error:{type:"string"},required:{type:"boolean"},disabled:{type:"boolean"},length:{type:"number"}}},PrimitiveProps_textarea:{type:"object",description:"Multi-line field.",properties:{label:{type:"string"},placeholder:{type:"string"},rows:{type:"number"},help:{type:"string"},error:{type:"string"},required:{type:"boolean"},disabled:{type:"boolean"},maxLength:{type:"number"}}},PrimitiveProps_select:{type:"object",description:"Dropdown field; searchable turns it into a combobox.",properties:{label:{type:"string"},placeholder:{type:"string"},options:{type:"array"},searchable:{type:"boolean"},multiple:{type:"boolean"},help:{type:"string"},error:{type:"string"},required:{type:"boolean"},disabled:{type:"boolean"}}},PrimitiveProps_checkbox:{type:"object",description:"Single checkbox with optional description.",properties:{label:{type:"string"},checked:{type:"boolean"},description:{type:"string"},disabled:{type:"boolean"}}},PrimitiveProps_radio:{type:"object",description:"Single radio option.",properties:{label:{type:"string"},checked:{type:"boolean"},description:{type:"string"},disabled:{type:"boolean"}}},PrimitiveProps_toggle:{type:"object",description:"Switch with optional description.",properties:{label:{type:"string"},checked:{type:"boolean"},description:{type:"string"},disabled:{type:"boolean"}}},PrimitiveProps_choice_group:{type:"object",description:"A labelled set of checkboxes or radios in one node.",properties:{label:{type:"string"},kind:{type:"string",enum:["checkbox","radio"]},options:{type:"array"},value:{type:"string"},inline:{type:"boolean"}}},PrimitiveProps_tags_input:{type:"object",description:"Chips inside a field.",properties:{label:{type:"string"},tags:{type:"array"},placeholder:{type:"string"}}},PrimitiveProps_upload:{type:"object",description:"File dropzone, or a plain upload button with variant: button.",properties:{label:{type:"string"},hint:{type:"string"},files:{type:"array"},variant:{type:"string",enum:["dropzone","button"]}}},PrimitiveProps_picker:{type:"object",description:"Native wheel picker. On web this is a select; on iOS and Android it is the spinner.",properties:{label:{type:"string"},options:{type:"array"},value:{type:"string"},columns:{type:"number"}}},PrimitiveProps_editor:{type:"object",description:"Rich-text editor placeholder with an optional toolbar strip.",properties:{label:{type:"string"},toolbar:{type:"boolean"},rows:{type:"number"}}},PrimitiveProps_tab_bar:{type:"object",description:"In-page tabs. Pass tabs[] for one line, or children for full control.",properties:{tabs:{type:"array"},variant:{type:"string",enum:["underline","pill","enclosed"]}}},PrimitiveProps_bottom_tab_bar:{type:"object",description:"Mobile bottom tab bar, icon above label.",properties:{tabs:{type:"array"}}},PrimitiveProps_breadcrumb:{type:"object",description:"Breadcrumb trail.",properties:{items:{type:"array"},separator:{type:"string"}}},PrimitiveProps_pagination:{type:"object",description:"Page controls; variant dots doubles as carousel/onboarding dots.",properties:{page:{type:"number"},pages:{type:"number"},variant:{type:"string",enum:["numbers","simple","dots"]}}},PrimitiveProps_stepper:{type:"object",description:"Wizard progress through named steps.",properties:{steps:{type:"array"},current:{type:"number"},orientation:{type:"string",enum:["row","stack"]}}},PrimitiveProps_nav:{type:"object",description:"Vertical side navigation; collapsed renders an icon rail.",properties:{items:{type:"array"},collapsed:{type:"boolean"},groups:{type:"boolean"}}},PrimitiveProps_menu:{type:"object",description:"Menu item list for a dropdown or context overlay; the overlay owns the frame.",properties:{items:{type:"array"}}},PrimitiveProps_app_bar:{type:"object",description:"Mobile top chrome: leading glyph, title, trailing actions.",properties:{title:{type:"string"},subtitle:{type:"string"},leading:{type:"string"},actions:{type:"array"}}},PrimitiveProps_action_sheet:{type:"object",description:"Native action list for a bottom sheet: choices plus a cancel row.",properties:{items:{type:"array"},title:{type:"string"},cancel:{type:"string"}}},PrimitiveProps_page_header:{type:"object",description:"Page title block: breadcrumb, title, subtitle, actions and tabs.",properties:{title:{type:"string"},subtitle:{type:"string"},breadcrumb:{type:"array"},actions:{type:"array"},tabs:{type:"array"}}},PrimitiveProps_table:{type:"object",description:"Data table with typed columns, selection, sorting and loading/empty states.",properties:{columns:{type:"array"},rows:{type:"array"},caption:{type:"string"},selectable:{type:"boolean"},state:{type:"string",enum:["default","loading","empty"]},emptyText:{type:"string"},dense:{type:"boolean"},pagination:{type:"boolean"}}},PrimitiveProps_list:{type:"object",description:"List rows. kind covers plain, avatar, action, file, chat and timeline shapes.",properties:{items:{type:"array"},kind:{type:"string",enum:["plain","avatar","action","file","chat","timeline","settings"]},divided:{type:"boolean"},selectable:{type:"boolean"},refreshable:{type:"boolean"}}},PrimitiveProps_chart:{type:"object",description:"Greeked chart placeholder in nine shapes. Deterministic, never random.",properties:{chartType:{type:"string",enum:["bar","vertical","horizontal","line","area","pie","donut","gauge","sparkline","heatmap"]},title:{type:"string"},label:{type:"string",description:"Accepted alias for title; title wins when both are set."},data:{type:"array"},series:{type:"number"},legend:{type:"boolean"},axes:{type:"boolean"},height:{type:"number"}}},PrimitiveProps_calendar:{type:"object",description:"Month, week, day or compact picker grid.",properties:{view:{type:"string",enum:["month","week","day","picker"]},date:{type:"string"},events:{type:"array"}}},PrimitiveProps_kanban:{type:"object",description:"Board of columns; each column is a framed surface, the board is not.",properties:{columns:{type:"array"}}},PrimitiveProps_tree:{type:"object",description:"Nested tree or file browser.",properties:{items:{type:"array"},expanded:{type:"boolean"}}},PrimitiveProps_accordion:{type:"object",description:"Collapsible rows; set open on the item that starts expanded.",properties:{items:{type:"array"}}},PrimitiveProps_alert:{type:"object",description:"Banner or inline alert. Variants differ by glyph, stripe hue and edge weight.",properties:{text:{type:"string"},title:{type:"string"},variant:{type:"string",enum:["info","success","warning","error","neutral"]},icon:{type:"string"},dismissible:{type:"boolean"},inline:{type:"boolean"}}}}};});var Hi=R((Eg,Wi)=>{"use strict";var Fl=Li();function Ll(){return Fl}function ql(e){return e.replace(/~1/g,"/").replace(/~0/g,"~")}function Wl(e,r){if(r==="#"||r==="#/")return e;if(typeof r!="string"||!r.startsWith("#/"))return null;let t=r.slice(2).split("/").map(i=>ql(i)),n=e;for(let i of t){if(n==null||typeof n!="object"||!Object.prototype.hasOwnProperty.call(n,i))return null;n=n[i];}return n}function Nt(e,r){if(e===r)return !0;if(e==null||r==null||typeof e!="object"||typeof r!="object"||Array.isArray(e)!==Array.isArray(r))return !1;if(Array.isArray(e)){if(e.length!==r.length)return !1;for(let i=0;i<e.length;i+=1)if(!Nt(e[i],r[i]))return !1;return !0}let t=Object.keys(e),n=Object.keys(r);if(t.length!==n.length)return !1;for(let i of t)if(!Object.prototype.hasOwnProperty.call(r,i)||!Nt(e[i],r[i]))return !1;return !0}function Hl(e){return e===null?"null":Array.isArray(e)?"array":typeof e}function Bl(e,r){return r==="integer"?Number.isInteger(e):r==="number"?typeof e=="number"&&Number.isFinite(e):r==="null"?e===null:r==="array"?Array.isArray(e):r==="object"?e!==null&&typeof e=="object"&&!Array.isArray(e):typeof e===r}function Ge(e,r){return typeof r=="number"?`${e}[${r}]`:/^[a-zA-Z0-9_]+$/.test(String(r))?`${e}.${r}`:`${e}[${JSON.stringify(r)}]`}function ye(e,r){return r==null?e:`${e}/${r}`}function se(e,r,t,n,i){e.push({code:r,path:t,schemaPath:n,message:i});}function qi(e,r){if(e==null||typeof e!="object")return {schema:e,schemaPath:r.schemaPath};if(e.$ref==null)return {schema:e,schemaPath:r.schemaPath};let t=Wl(r.rootSchema,e.$ref);return t==null?{schema:e,schemaPath:r.schemaPath}:{schema:t,schemaPath:e.$ref}}function Ul(e,r,t){let{schema:n,schemaPath:i}=qi(r,t),a=[];if(n==null||typeof n!="object")return a;if(Array.isArray(n.allOf))for(let s=0;s<n.allOf.length;s+=1){let l=n.allOf[s],c=ye(i,`allOf/${s}`);a.push(...be(e,l,{...t,schemaPath:c}));}if(n.if!=null){let s=n.then,l=n.else,c={...t,schemaPath:ye(i,"if")},p=be(e,n.if,c).length===0;p&&s!=null&&a.push(...be(e,s,{...t,schemaPath:ye(i,"then")})),!p&&l!=null&&a.push(...be(e,l,{...t,schemaPath:ye(i,"else")}));}if(n.oneOf!=null){if(!Array.isArray(n.oneOf))return se(a,"SCHEMA_ONE_OF",t.path,i,"'oneOf' must be an array."),a;let s=[];for(let c=0;c<n.oneOf.length;c+=1){let p=n.oneOf[c],d={...t,schemaPath:ye(i,`oneOf/${c}`)},u=be(e,p,d);s.push({candidate:p,index:c,candidateErrors:u});}let l=s.reduce((c,p)=>c+(p.candidateErrors.length===0?1:0),0);if(l!==1){let p=t.path==="$"&&e!=null&&typeof e=="object"&&!Array.isArray(e)?e.documentType:void 0;if(typeof p=="string")for(let d of s){let{schema:u}=qi(d.candidate,{rootSchema:t.rootSchema,path:t.path,schemaPath:d.candidate?.$ref==null?ye(i,`oneOf/${d.index}`):d.candidate.$ref});if(u?.properties?.documentType?.const===p)return a.push(...d.candidateErrors),a}se(a,"SCHEMA_ONE_OF",t.path,i,`Value at ${t.path} must match exactly one schema in oneOf, but matched ${l}.`);}if(l!==1)return a}if(n.anyOf!=null){if(!Array.isArray(n.anyOf))return se(a,"SCHEMA_ANY_OF",t.path,i,"'anyOf' must be an array."),a;n.anyOf.some(l=>be(e,l,{...t,schemaPath:ye(i,"anyOf/*")}).length===0)||se(a,"SCHEMA_ANY_OF",t.path,i,`Value at ${t.path} must match at least one schema in anyOf.`);}if(n.const!==void 0&&!Nt(e,n.const)&&se(a,"SCHEMA_CONST",t.path,i,`Value at ${t.path} must exactly equal constant ${JSON.stringify(n.const)}.`),n.enum!=null&&(Array.isArray(n.enum)?n.enum.some(s=>Nt(e,s))||se(a,"SCHEMA_ENUM",t.path,i,`Value at ${t.path} is not one of the allowed enum values.`):se(a,"SCHEMA_ENUM",t.path,i,"'enum' must be an array.")),n.type!=null){let s=Array.isArray(n.type)?n.type:[n.type],l=Hl(e);if(!s.some(p=>Bl(e,p)))return se(a,"SCHEMA_TYPE",t.path,i,`Expected ${s.join(" | ")}, got ${l} at ${t.path}.`),a}if(n.required!=null&&n.type==="object"&&(e==null||typeof e!="object"||Array.isArray(e)))return se(a,"SCHEMA_REQUIRED",t.path,i,`Expected object at ${t.path} to validate required properties, but value is not an object.`),a;if(Array.isArray(n.required)&&e!=null&&typeof e=="object"&&!Array.isArray(e)){let s=e;for(let l of n.required)Object.prototype.hasOwnProperty.call(s,l)||se(a,"SCHEMA_REQUIRED",Ge(t.path,l),i,`Missing required property "${l}" at ${Ge(t.path,l)}.`);}if(n.properties!=null&&e!=null&&typeof e=="object"&&!Array.isArray(e)){let s=e,l=n.properties;for(let[c,p]of Object.entries(l))if(Object.prototype.hasOwnProperty.call(s,c)){let d=Ge(t.path,c);a.push(...be(s[c],p,{rootSchema:t.rootSchema,path:d,schemaPath:ye(i,`properties/${c}`)}));}if(n.additionalProperties===!1)for(let c of Object.keys(s))Object.prototype.hasOwnProperty.call(l,c)||se(a,"SCHEMA_ADDITIONAL_PROPERTIES",Ge(t.path,c),i,`Property "${c}" is not allowed at ${t.path}.`);else if(n.additionalProperties!=null&&typeof n.additionalProperties=="object"){let c=n.additionalProperties;for(let[p,d]of Object.entries(s))Object.prototype.hasOwnProperty.call(l,p)||a.push(...be(d,c,{rootSchema:t.rootSchema,path:Ge(t.path,p),schemaPath:ye(i,"additionalProperties")}));}}if(n.items!=null&&e!=null&&Array.isArray(e)){let s=n.items;for(let l=0;l<e.length;l+=1)a.push(...be(e[l],s,{rootSchema:t.rootSchema,path:Ge(t.path,l),schemaPath:ye(i,"items")}));}return Array.isArray(e)&&Array.isArray(n.minItems)===!1&&n.minItems!=null&&e.length<n.minItems&&se(a,"SCHEMA_MIN_ITEMS",t.path,i,`Expected at least ${n.minItems} items at ${t.path}, got ${e.length}.`),Array.isArray(e)&&Array.isArray(n.maxItems)===!1&&n.maxItems!=null&&e.length>n.maxItems&&se(a,"SCHEMA_MAX_ITEMS",t.path,i,`Expected at most ${n.maxItems} items at ${t.path}, got ${e.length}.`),typeof e=="string"&&n.pattern!=null&&(new RegExp(n.pattern).test(e)||se(a,"SCHEMA_PATTERN",t.path,i,`String at ${t.path} does not match pattern ${n.pattern}.`)),typeof e=="number"&&n.minimum!=null&&e<n.minimum&&se(a,"SCHEMA_MINIMUM",t.path,i,`Value at ${t.path} is below minimum ${n.minimum}.`),a}function be(e,r,t){return Ul(e,r,t)}function Vl(e,r){let t=Ll();return be(e,t,{rootSchema:t,path:"$",schemaPath:"#"}).map(i=>({...i,filePath:r}))}Wi.exports={validateDocumentAgainstSchema:Vl};});var Ir=R((Og,Ui)=>{"use strict";var{PRIMITIVES:Kl}=Ee(),{validateDocumentAgainstSchema:Yl}=Hi(),Gl=/^[a-z][a-z0-9_]*$/,Xl=(e,r)=>Object.prototype.hasOwnProperty.call(e,r),dt=e=>e!=null&&typeof e=="object"&&!Array.isArray(e);function Jl(e){return e?.manifest?.manifest||e?.manifest||{}}function Bi(){return Kl.flatMap(e=>[e.name,...(e.props?.variant?.enum||[]).map(r=>`${e.name}.${r}`)])}function Zl(e,{schema:r=!0}={}){let t=e?.manifest||e||{};if(t.designSystem===void 0)return [];let n=r?Yl(e,"manifest"):[],i=(d,u,g)=>n.push({code:d,path:u,message:g}),a="$.manifest.designSystem";(e?.specVersion!=="1.2"||t.schemaVersion!=="1.2")&&i("SKIN_VERSION",a,"Named skins require manifest specVersion and schemaVersion 1.2.");let s=t.designSystem;if(!dt(s))return n;let l=dt(s.skins)?s.skins:{},c=new Set(Bi());for(let[d,u]of Object.entries(l)){let g=`${a}.skins[${JSON.stringify(d)}]`;if((!Gl.test(d)||d==="wireframe")&&i("SKIN_ID",g,"Skin IDs must start with a lowercase letter and use lowercase letters, digits or underscores; wireframe is reserved."),!!dt(u)){typeof u.name=="string"&&u.name.trim()===""&&i("SKIN_NAME",`${g}.name`,"A skin needs a display name.");for(let w of Object.keys(dt(u.roles)?u.roles:{}))c.has(w)||i("SKIN_ROLE",`${g}.roles[${JSON.stringify(w)}]`,`Unknown standard appearance role "${w}".`);}}let p=s.activeSkin??"wireframe";return (typeof p!="string"||p!=="wireframe"&&!Xl(l,p))&&i("SKIN_MISSING",`${a}.activeSkin`,`Selected skin "${String(p)}" does not exist.`),n}Ui.exports={manifestData:Jl,roleNames:Bi,validateDesignSystem:Zl,isObject:dt};});var qe=R((Rg,Gi)=>{"use strict";var{getPrimitive:Ql,resolvePrimitiveName:ep}=Ee(),{isObject:zt,manifestData:tp}=Ir();function rp(e){if(!zt(e))return {};let r={},t=e.border;zt(t)&&(r.border={},["solid","dashed"].includes(t.style)&&(r.border.style=t.style),["thin","medium"].includes(t.width)&&(r.border.width=t.width));let n=e.corner;if(zt(n)&&(r.corner={},["sharp","rounded","pill"].includes(n.style)&&(r.corner.style=n.style),Number.isFinite(n.radius)&&n.radius>=0&&(r.corner.radius=n.radius)),zt(e.colors)){r.colors={};for(let i of ["text","background","border","accent"]){let a=e.colors[i];typeof a=="string"&&(/^#[0-9a-f]{6}$/i.test(a)||i==="background"&&a==="transparent")&&(r.colors[i]=a);}}return r}function Cr(...e){let r={};for(let t of e){let n=rp(t);for(let i of ["border","corner","colors"])n[i]&&(r[i]={...r[i],...n[i]});}return r}function Vi(e){let r=e?.designSystem,t=r?.activeSkin??"wireframe";return t!=="wireframe"&&Object.prototype.hasOwnProperty.call(r?.skins||{},t)?r.skins[t]:null}function Ki(e,r){let t=Vi(e);return {skin:t,pageStyle:t?Cr(e.defaultWireframeStyle,t.defaults,r):r||e.defaultWireframeStyle||{}}}function np(e,r){return Ki(tp(e),r)}function Yi(e){let r=ep(e?.component),t=Ql(r||""),n=t?.name||"",a=(t?.props?.variant?.enum||[]).includes(e?.props?.variant)?e.props.variant:t?.defaultVariant;return {component:n,variant:a||null,role:a?`${n}.${a}`:n}}function ip(e,r={}){if(!r.skin)return null;let{component:t,variant:n,role:i}=Yi(e),a=r.skin.roles?.[t],s=n?r.skin.roles?.[i]:null,l=Cr(r.skin.defaults,r.pageStyle,a,s,e.wireframeStyle);l.colors={...l.colors};let c=e.props||{};if(t==="button"&&n==="danger"||t==="alert"&&n!=="neutral"){for(let d of ["text","border","accent"])s?.colors?.[d]===void 0&&delete l.colors[d];t==="button"&&s?.colors?.background===void 0&&delete l.colors.background;}return c.tone&&["info","success","warning","danger"].includes(c.tone)&&(delete l.colors.text,delete l.colors.border,delete l.colors.accent),c.error&&delete l.colors.border,l.role=i,l}Gi.exports={mergeAppearance:Cr,activeSkin:Vi,pageAppearance:Ki,documentAppearance:np,standardRole:Yi,resolveAppearance:ip};});var Or=R((Ng,Zi)=>{"use strict";var Ji=new Set(["web","ios","android"]);function op(e,r){let t=typeof e=="string"?e.trim().toLowerCase():"";return Ji.has(t)?t:r==="mobile"||r==="tablet"?"ios":"web"}function ap(e){return e==="ios"||e==="android"}var Xi={web:{titleAlign:"start",backGlyph:"arrow-left",tabLabels:!0,statusBar:!1,homeIndicator:!1},ios:{titleAlign:"center",backGlyph:"chevron-left",tabLabels:!0,statusBar:!0,homeIndicator:!0},android:{titleAlign:"start",backGlyph:"arrow-left",tabLabels:!0,statusBar:!0,homeIndicator:!1}};function Er(e){return Xi[e]||Xi.web}function sp(e){return Er(e).statusBar?`<div class="wf-status-bar" aria-hidden="true"><span class="wf-status-time">9:41</span>${e==="ios"?'<span class="wf-status-right"><span class="wf-status-glyph"></span><span class="wf-status-glyph"></span><span class="wf-status-battery"></span></span>':'<span class="wf-status-right"><span class="wf-status-glyph"></span><span class="wf-status-battery"></span></span>'}</div>`:""}function lp(e){return Er(e).homeIndicator?'<div class="wf-home-indicator" aria-hidden="true"><span></span></div>':""}Zi.exports={PLATFORMS:Ji,normalizePlatform:op,isNative:ap,chrome:Er,statusBarMarkup:sp,homeIndicatorMarkup:lp};});var zr=R((zg,ro)=>{"use strict";function ee(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}var pp=/\{\{\s*props\.([a-zA-Z0-9_.]+)\s*\}\}/g;function $e(e){if(Array.isArray(e))return e.map(t=>$e(t));if(!ee(e))return e;let r={};for(let[t,n]of Object.entries(e))r[t]=$e(n);return r}function Qi(e,r){if(!ee(e)||typeof r!="string"||r.trim()==="")return;let t=r.split("."),n=e;for(let i of t){if(!ee(n)||!Object.prototype.hasOwnProperty.call(n,i))return;n=n[i];}return n}function cp(e,r){if(typeof e!="string"||!e.includes("{{"))return e;let t=e.match(/^\{\{\s*props\.([a-zA-Z0-9_.]+)\s*\}\}$/);if(t){let n=Qi(r,t[1]);return n===void 0?"":$e(n)}return e.replace(pp,(n,i)=>{let a=Qi(r,i);return a===void 0||a==null?"":String(a)})}function Nr(e,r){if(Array.isArray(e))return e.map(t=>Nr(t,r));if(ee(e)){let t={};for(let[n,i]of Object.entries(e))t[n]=Nr(i,r);return t}return cp(e,r)}function fp(e,r){if(!Array.isArray(e)||typeof r!="string"||!r.trim())return new Map;let t=new Map;function n(i){if(ee(i)){if(typeof i.id=="string"&&i.id.trim()!==""){let a=i.id,s=`${r}__${a}`;i.id=s,t.set(a,s);}if(Array.isArray(i.children))for(let a of i.children)n(a);}}for(let i of e)n(i);return t}function dp(e,r){if(!Array.isArray(e)||!(r instanceof Map)||r.size===0)return;function t(n){if(ee(n)){if(Array.isArray(n.interaction))for(let i of n.interaction)ee(i)&&typeof i.formId=="string"&&r.has(i.formId)&&(i.formId=r.get(i.formId));if(Array.isArray(n.children))for(let i of n.children)t(i);}}for(let n of e)t(n);}function eo(e,r){let t=new Map;if(!Array.isArray(e))return t;for(let n of e)!ee(n)||typeof n[r]!="string"||t.set(n[r],Array.isArray(n.content)?n.content:[]);return t}function Rr(e,r){let t=ee(r)?r:{},n=ee(e)?e:{};return {...t,...n}}function up(e,r,t){return {...Rr(t,{}),...Rr(r,{}),...Rr(e,{})}}function to(e,r,t,n){if(!ee(e))return {ok:!0,nodes:[$e(e)]};if(e.injectable===!0&&typeof e.id=="string")return {ok:!1,error:"Component resolution cannot process injectables directly."};if(!e.use){let g=$e(e);if(Array.isArray(g.children)){let w=ut(g.children,n,r,t);if(!w.ok)return w;g.children=w.nodes;}return {ok:!0,nodes:[g]}}if(!ee(r))return {ok:!1,error:`Component resolution requires components data for "${e.use}".`};let i=r[e.use];if(!ee(i)||!ee(i.root))return {ok:!1,error:`Unknown component reference "${e.use}".`};if(t.has(e.use))return {ok:!1,error:`Circular component reference detected for "${e.use}".`};let{use:a,props:s,id:l}=e,c=$e({...e});delete c.use,delete c.props;let p={...$e(i.root),...c,id:l},d=up(s,p.props,i.propDefaults);Object.keys(d).length>0&&(p.props=d);let u=Nr(p,d);for(let[g,w]of Object.entries(u))p[g]=w;if(Array.isArray(p.children)&&typeof l=="string"&&l.trim()!==""){let g=fp(p.children,l);dp(p.children,g);}if(t.add(e.use),Array.isArray(p.children)){let g=ut(p.children,n,r,t);if(!g.ok)return t.delete(e.use),g;p.children=g.nodes;}if(p.use){let g=to(p,r,t,n);return t.delete(e.use),g.ok,g}return t.delete(e.use),{ok:!0,nodes:[p]}}function ut(e,r,t,n){if(!Array.isArray(e))return {ok:!0,nodes:[]};let i=[];for(let a of e){if(!ee(a)){i.push($e(a));continue}if(a.injectable===!0&&typeof a.id=="string"){let l=r.get(a.id);if(Array.isArray(l)&&l.length>0){let c=ut(l,r,t,n);if(!c.ok)return c;i.push(...c.nodes);}continue}let s=to(a,t,n,r);if(!s.ok)return s;for(let l of s.nodes){if(!ee(l)){i.push(l);continue}if(Array.isArray(l.children)){let c=ut(l.children,r,t,n);if(!c.ok)return c;l.children=c.nodes;}i.push(l);}}return {ok:!0,nodes:i}}function mp(e,r,t,n,i){if(!ee(e)||typeof e.id!="string"||typeof e.kind!="string")return {ok:!1,error:"Invalid region entry in template."};let a=$e(e),s=r.get(e.id),l=e.kind==="slot"?Array.isArray(s)?s:Array.isArray(e.children)?e.children:[]:Array.isArray(e.children)?e.children:[],c=ut(l,t,n,i);return c.ok?(a.children=c.nodes,{ok:!0,region:a}):c}function gp({template:e,page:r}){let t=ee(arguments[0]?.components)?arguments[0].components:null;if(!ee(e))return {ok:!1,error:"Template document must be an object."};let n=Array.isArray(e.regions)?e.regions:[],i=ee(r)?r:{},a=eo(Array.isArray(i.slots)?i.slots:[],"slotId"),s=eo(Array.isArray(i.injectables)?i.injectables:[],"injectableId"),l=[],c=new Set;for(let p of n){let d=mp(p,a,s,t,c);if(!d.ok)return d;d.region&&l.push(d.region);}return {ok:!0,roots:l,slots:a,injectables:s}}ro.exports={resolveTemplatePage:gp};});var oo=R((Mg,io)=>{"use strict";var{resolveTemplatePage:hp}=zr(),Mt=e=>e!=null&&typeof e=="object"&&!Array.isArray(e);function no(e,r){let t={regions:[{id:"__tree_root__",kind:"slot"}]},n={slots:[{slotId:"__tree_root__",content:Array.isArray(e)?e:[]}]},i=hp({template:t,page:n,components:r});if(!i.ok)return i;let a=Array.isArray(i.roots)&&i.roots.length>0?i.roots[0]:null;return {ok:!0,nodes:Array.isArray(a?.nodes)?a.nodes:Array.isArray(a?.children)?a.children:[]}}function wp(e,r,t){let n=[];if(!Array.isArray(e))return {ok:!0,roots:n};for(let i of e){if(!Mt(i)||typeof i.id!="string"||i.id.trim()==="")continue;let a=no(i.content,r);if(!a.ok)return {ok:!1,error:a.error,target:i.id};n.push({id:i.id,kind:"overlay",type:i.type,trigger:i.trigger,placement:i.placement,dismissOn:i.dismissOn,size:Mt(i.size)?i.size:void 0,props:Mt(i.props)?i.props:void 0,source:t,nodes:a.nodes,wireframeStyle:Mt(i.wireframeStyle)?i.wireframeStyle:void 0});}return {ok:!0,roots:n}}io.exports={resolveNodes:no,buildOverlayRoots:wp};});var lo=R((Dg,so)=>{"use strict";var{resolveTemplatePage:yp}=zr(),{buildOverlayRoots:ao}=oo(),Se=e=>e!=null&&typeof e=="object"&&!Array.isArray(e);function bp(e,r){let t=e.pages instanceof Map?e.pages.get(r):e.pages?.[r];if(!Se(t))return {ok:!1,error:`Page "${r}" not found in document map.`};let n=Se(t.page)?t.page:null;if(!n)return {ok:!1,error:`Page "${r}" has no page payload.`};let i=n.template;if(typeof i!="string"||i.trim()==="")return {ok:!1,error:`Page "${r}" does not define a template.`};let s=(Se(e.templates?.templates)?e.templates.templates:Se(e.templates)?e.templates:{})[i];if(!Se(s))return {ok:!1,error:`Page "${r}" references missing template "${i}".`};let l=e.componentRegistriesByPage?.get(r),c=Se(l)?l:Se(e.components?.components)?e.components.components:Se(e.components)?e.components:{},p=yp({template:s,page:n,components:c});if(!p.ok)return {ok:!1,error:p.error};let d=ao(s.overlays,c,"template");if(!d.ok)return d;let u=ao(n.overlays,c,"page");if(!u.ok)return u;let g=Se(s.layout)?s.layout:{},w=g.type==="row"?"row":"stack";return {ok:!0,roots:[...Array.isArray(p.roots)?p.roots:[],...d.roots,...u.roots],bodyLayoutType:w,bodyLayout:g,page:n,templateId:i}}so.exports={resolvePageTree:bp};});var fo=R((Fg,co)=>{"use strict";function mt(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function xp(e){return typeof e.id=="string"&&e.id.trim()!==""&&(e.component!=null||e.use!=null||e.kind!=null||Array.isArray(e.children))}function gt(e,r){if(Array.isArray(e))return e.map(n=>gt(n,r));if(!mt(e))return e;let t={};for(let[n,i]of Object.entries(e))t[n]=n==="props"?i:gt(i,r);return xp(e)&&(t.__source=`${r}#${e.id}`),t}function vp(e){return e instanceof Map?new Map([...e].map(([r,t])=>[r,gt(t,`page:${r}`)])):Object.fromEntries(Object.entries(e||{}).map(([r,t])=>[r,gt(t,`page:${r}`)]))}function Mr(e,r){return Object.fromEntries(Object.entries(e).map(([t,n])=>{let i=gt(n,`${r}:${t}`);return r==="component"&&mt(i)&&mt(i.root)&&(i.root={...i.root,__definition:`component:${t}`}),[t,i]}))}function po(e,r,t){return mt(e)?mt(e[r])?{...e,[r]:Mr(e[r],t)}:Mr(e,t):e}function kp(e){return {...e,pages:vp(e.pages),templates:po(e.templates,"templates","template"),components:po(e.components,"components","component"),...e.componentRegistriesByPage instanceof Map?{componentRegistriesByPage:new Map([...e.componentRegistriesByPage].map(([r,t])=>[r,Mr(t,"component")]))}:{}}}co.exports={stampDocumentSources:kp};});var Oe=R((Lg,go)=>{"use strict";var Dr="comfortable",Dt={comfortable:1,compact:.65},$p=new Set(["auto","gutters","divide","none"]);function xe(e){return typeof e=="number"&&Number.isFinite(e)?`${e}px`:typeof e=="string"&&e.trim()!==""?e.trim():null}function uo(e){let r=typeof e=="string"?e.trim().toLowerCase():Dr;return Object.prototype.hasOwnProperty.call(Dt,r)?Dt[r]:Dt[Dr]}function Fr(e,r){return typeof e!="number"||!Number.isFinite(e)||!Number.isFinite(r)||r===1?e:Math.max(0,Math.round(e*r))}function mo(e={}){if(!Xe(e))return "none";let r=Number(e.gap);if(Number.isFinite(r)&&r>0)return "gutters";let t=typeof e.separatorPolicy=="string"?e.separatorPolicy.trim().toLowerCase():"";return $p.has(t)?t==="auto"?"divide":t:e.separators==="between"?"divide":"none"}function Sp(e={}){return mo(e)==="divide"}function Ap(e={},r={},t={}){if(!Xe(e))return "";let n=Xe(r)?r:{},i=Xe(t)?t:{},a=Number.isInteger(i.defaultGridColumns)?i.defaultGridColumns:12,s=uo(i.density),l=[],c=e.type||"stack";if(c!=="none")if(c==="stack")l.push("display:flex","flex-direction:column");else if(c==="row")l.push("display:flex","flex-direction:row");else if(c==="grid"){let p=Number.isInteger(e.columns)&&e.columns>0?e.columns:a;l.push("display:grid",`grid-template-columns:repeat(${p},1fr)`);}else (c==="absolute"||c==="overlay")&&l.push("position:relative");if(e.gap!=null){let p=xe(Fr(e.gap,s));p&&l.push(`gap:${p}`);}if(e.padding!=null){let p=xe(Fr(e.padding,s));p&&l.push(`padding:${p}`);}if(e.align&&l.push(`align-items:${e.align}`),e.justify&&l.push(`justify-content:${e.justify}`),(e.separatorStyle==="dashed"||e.separatorStyle==="solid")&&l.push(`--wf-divider-style:${e.separatorStyle}`),n.width!=null){let p=xe(n.width);p&&l.push(`width:${p}`);}if(n.height!=null){let p=xe(n.height);p&&l.push(`height:${p}`);}if(n.minWidth!=null){let p=xe(n.minWidth);p&&l.push(`min-width:${p}`);}if(n.maxWidth!=null){let p=xe(n.maxWidth);p&&l.push(`max-width:${p}`);}if(n.minHeight!=null){let p=xe(n.minHeight);p&&l.push(`min-height:${p}`);}if(n.maxHeight!=null){let p=xe(n.maxHeight);p&&l.push(`max-height:${p}`);}return l.join(";")}function _p(e={}){if(!Xe(e))return "";let r=[];if(e.span!=null&&r.push(`grid-column:span ${Number(e.span)}`),e.offset!=null){let t=Number(e.offset);Number.isFinite(t)&&r.push(`grid-column-start:${t+1}`);}return e.row!=null&&r.push(`grid-row:${e.row}`),e.column!=null&&r.push(`grid-column:${e.column}`),r.join(";")}function Pp(e,r){if(r!=="absolute")return "";let t=[];if(!Xe(e))return t.push("position:absolute","top:0px","left:0px"),t.join(";");let n={top:e.top,left:e.left,right:e.right,bottom:e.bottom},i=!1;for(let[a,s]of Object.entries(n)){let l=xe(s);l&&(t.push(`${a}:${l}`),i=!0);}return i?t.push("position:absolute"):t.push("position:absolute","top:0px","left:0px"),t.join(";")}function Xe(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}go.exports={DEFAULT_GRID_COLUMNS:12,DEFAULT_DENSITY:Dr,DENSITY_FACTORS:Dt,toPx:xe,resolveDensityFactor:uo,resolveSeparatorPolicy:mo,scaleSpacingValue:Fr,shouldRenderParentSeparators:Sp,layoutToCss:Ap,layoutItemCss:_p,absoluteChildStyle:Pp};});var We=R((qg,ko)=>{"use strict";var{toPx:Lr}=Oe(),Tp=new Set(["left","right","center"]),Ft=/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z0-9_.]+)\s*\}\}/g;function re(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function jp(e){return typeof e=="string"||typeof e=="number"||typeof e=="boolean"}function Ip(e){try{return JSON.stringify(e)}catch{return ""}}function ho(e){try{return JSON.parse(JSON.stringify(e))}catch{return e}}function wo(e,r){if(!re(e))return;typeof e.id=="string"&&e.id.trim()!==""&&(e.id=`${e.id}_${r}`);let t=["children","content","nodes"];for(let n of t)if(Array.isArray(e[n]))for(let i of e[n])wo(i,r);}function yo(e,r={}){if(!re(e)||typeof e.source!="string"||e.source.trim()==="")return {items:[],primaryKey:null};let t=e.source.trim(),i=(re(r.dataSources)?r.dataSources:{})[t];if(Array.isArray(i))return {items:i,primaryKey:null};if(re(i)&&Array.isArray(i.items)){let a=typeof i.primaryKey=="string"?i.primaryKey.trim():"",s=a||null;return {items:i.items,primaryKey:s}}return {items:[],primaryKey:null}}function bo(e,r={}){let t=e&&typeof e.itemVar=="string"?e.itemVar.trim():"";return t||(typeof r.itemVar=="string"&&r.itemVar.trim()!==""?r.itemVar.trim():"item")}function Cp(e,r={}){if(!re(e)||!re(e.binding)||typeof e.binding.source!="string")return null;let t=yo(e.binding,r),n=Array.isArray(t.items)?t.items:[];if(!Array.isArray(n)||n.length===0)return null;let i=ho(e);return !re(i)||!re(i.binding)?null:(delete i.binding,{items:n,primaryKey:t.primaryKey,cloned:i,bindingItemVar:bo(e.binding,r)})}function qr(e,r){if(!re(e)||typeof r!="string"||r==="")return;let t=r.split("."),n=e;for(let i of t)if(!re(n)||(n=n[i],n===void 0))return;return n}function Wr(e,r,t={}){if(e==="route")return r==="id"?t.routeId||"":void 0;if(e==="props")return qr(t.props,r);let n=typeof t.itemVar=="string"&&t.itemVar.trim()!==""?t.itemVar.trim():"item";if(e==="item"||e===n)return qr(t.item,r)}function xo(e){let r=typeof e=="number"&&Number.isFinite(e)?`${e}ch`:String(e||"8ch");return `<span class="wf-bar" style="width:${Hr(r)}"></span>`}function Ep(e,r={}){let t=typeof e=="string"?e:"";if(t==="")return "";if(!t.includes("{{"))return Je(t);let n=[],i=!1,a=0;Ft.lastIndex=0;let s=Ft.exec(t);for(;s;){i=!0;let c=t.slice(a,s.index);c&&n.push(Je(c));let p=s[1],d=s[2];if(p==="state"||p==="appState")n.push(`<span data-bind="${Hr(`${p}.${d}`)}"></span>`);else {let u=Wr(p,d,r),g=u==null?"":String(u);n.push(g===""?xo(8):Je(g));}a=s.index+s[0].length,s=Ft.exec(t);}let l=t.slice(a);return l&&n.push(Je(l)),i?n.join(""):Je(t)}function Op(e,r={},t=null,n=""){let i=typeof e=="string"?e:"";return i===""||!i.includes("{{")?i:i.replace(Ft,(a,s,l)=>{if(s==="state"||s==="appState")return re(t)&&n&&(t[n]=`{{${s}.${l}}}`),"";if(s==="route")return l==="id"&&r.routeId||"";let c=Wr(s,l,r);return c==null?"":String(c)})}function Rp(e){return re(e)?[...Array.isArray(e.children)?e.children:[],...Array.isArray(e.content)?e.content:[],...Array.isArray(e.nodes)?e.nodes:[]]:[]}function vo(e){let r=typeof e=="string"?e.trim():"";return Tp.has(r)?r:"left"}function Np(e,r="stack"){if(!re(e))return null;let t=re(e.state)?e.state:null;return {side:vo(e.side),axis:r==="row"?"width":"height",defaultSize:Number.isFinite(e.defaultSize)?e.defaultSize:null,minSize:Number.isFinite(e.minSize)?e.minSize:null,maxSize:Number.isFinite(e.maxSize)?e.maxSize:null,collapsedSize:Number.isFinite(e.collapsedSize)?e.collapsedSize:0,resizable:e.resizable===!0,collapsible:e.collapsible===!0,state:re(t)&&typeof t.scope=="string"&&t.scope.trim()!==""&&typeof t.sizeKey=="string"&&t.sizeKey.trim()!==""&&typeof t.collapsedKey=="string"&&t.collapsedKey.trim()!==""?{scope:t.scope.trim(),sizeKey:t.sizeKey.trim(),collapsedKey:t.collapsedKey.trim()}:null}}function zp(e){if(!re(e))return "";let r=[],t=e.axis==="width"?"width":"height",n=Lr(e.defaultSize);e.side==="center"?r.push("flex:1 1 auto","min-width:0"):r.push("flex:0 0 auto"),e.side==="right"&&r.push("margin-left:auto"),e.resizable&&r.push(`resize:${t==="width"?"horizontal":"vertical"}`,"overflow:auto"),n&&e.side!=="center"&&r.push(`${t}:${n}`);let i=Lr(e.minSize);i&&r.push(`min-${t}:${i}`);let a=Lr(e.maxSize);return a&&r.push(`max-${t}:${a}`),r.join(";")}function Je(e){return String(e??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")}function Hr(e){return String(e??"").replaceAll('"',"&quot;")}function Mp(e){return String(e||"node").toLowerCase().replace(/[^a-z0-9_-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"")}function Dp(e){return typeof e.component=="string"?e.component:typeof e.use=="string"?`use:${e.use}`:"node"}ko.exports={isObject:re,isBoundSelectionValue:jp,serializeSelectionValue:Ip,cloneNode:ho,suffixNodeIds:wo,resolveCollectionItems:yo,getBindingItemVar:bo,renderCollectionNode:Cp,getPathValue:qr,resolveTemplateToken:Wr,renderSkeleton:xo,renderBoundText:Ep,resolveAttributeValue:Op,normalizeChildren:Rp,normalizePaneSide:vo,normalizePane:Np,paneMetaToStyle:zp,escapeHtml:Je,escapeAttr:Hr,toSafeClass:Mp,nodeComponent:Dp};});var Ze=R((Wg,Ao)=>{"use strict";var{toPx:Lt}=Oe(),Fp={0:"none",1:"0 1px 3px rgba(0,0,0,0.08)",2:"0 6px 16px rgba(0,0,0,0.12)",3:"0 12px 28px rgba(0,0,0,0.16)"};function ht(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function Lp(e={}){let r=e.border||{},t=r.style||"solid",n=r.width==="medium"?2:1,i=Lt(n),a=e.corner||{},s=Number.isFinite(a.radius)?`${a.radius}px`:a.radius!=null?Lt(a.radius):"0px",l=a.style==="sharp"?"0px":a.style==="pill"?"9999px":s;return `border:${i} ${t} #333; border-radius:${l}`}function Br(e={}){return e?.mode==="line"?"line":"card"}function qp(e,r){if(r!=="line")return e;let t=Number.parseFloat(String(e||"0"));return Number.isFinite(t)?`${Number((t/3).toFixed(2))}px`:e}function Ur(e,r={}){if(Br(r)!=="card")return "none";let n=Number.isInteger(e)?e:Number.isFinite(Number(e))?Math.round(Number(e)):1,i=Math.max(0,Math.min(3,n));return Fp[i]}function qt(e={},r={}){let t=ht(e.border)?e.border:{},n=ht(e.corner)?e.corner:{},i=Br(r),a=t.style==="dashed"?"dashed":"solid",s=t.width==="medium"?"2px":t.width==="thin"?"1px":Number.isFinite(t.width)?`${t.width}px`:Lt(t.width)||"1px",l=["rounded","pill"].includes(n.style)?n.style:"sharp",c=Number.isFinite(n.radius)?`${n.radius}px`:n.radius!=null&&Lt(n.radius)||"0px",p=l==="sharp"?"0px":l==="pill"?"9999px":c;return {borderStyle:a,borderWidth:s,cornerStyle:l,cornerRadius:p,surfaceRadius:l==="sharp"?"0px":l==="pill"?"9999px":qp(p,i),surfaceShadow:Ur(1,r)}}function Wp(e={},r={},t={}){let n=qt(e,t),i=$o(r,e,t);return [[`--wf-border-width:${n.borderWidth}`,`--wf-border-style:${n.borderStyle}`,`--wf-corner-radius:${n.cornerRadius}`,`--wf-surface-radius:${n.surfaceRadius}`,`--wf-surface-shadow:${n.surfaceShadow}`].join(";"),i].filter(Boolean).join(";")}function Hp(e,r={}){return e==null?"":`--wf-surface-shadow:${Ur(e,r)}`}function $o(e={},r={},t={}){if(!ht(e))return "";let n=qt(r,t),i=qt(So(r,e),t),a={};return i.borderStyle!==n.borderStyle&&(a["--wf-border-style"]=i.borderStyle),i.borderWidth!==n.borderWidth&&(a["--wf-border-width"]=i.borderWidth),i.cornerStyle!=="pill"&&i.cornerRadius!==n.cornerRadius&&(a["--wf-corner-radius"]=i.cornerRadius),i.cornerStyle!=="pill"&&i.surfaceRadius!==n.surfaceRadius&&(a["--wf-surface-radius"]=i.surfaceRadius),Object.entries(a).map(([s,l])=>`${s}:${l}`).join(";")}function So(e,r){let t=ht(e)?e:{},n=ht(r)?r:{};return {border:{style:n.border?.style||t.border?.style||"solid",width:n.border?.width||t.border?.width||"thin"},corner:{style:n.corner?.style||t.corner?.style||"sharp",radius:n.corner?.radius!=null?n.corner.radius:t.corner?.radius}}}function Bp(e){if(typeof e!="string")return "";let r=e.trim();if(!r)return "";let t=r.startsWith("/")?r:`/${r}`;return t.endsWith("/")?t:`${t}/`}function Up(e){let r=e.lastIndexOf(".");return r===-1||r===e.length-1?"":e.slice(r)}function Vp(e,r,t={}){if(typeof r!="string")return null;let n=r.trim();if(!n)return null;if(/^[a-z][a-z0-9+.-]*:/i.test(n))return n;let i=Bp(t.assetUrlPrefix);return i?`${i}${n.replace(/^\/+/,"")}`:typeof t.imageResolver=="function"?t.imageResolver(e,n):null}Ao.exports={wireframeBorderCss:Lp,wireframeNodeStyleOverrides:$o,wireframeRootStyle:Wp,resolveRenderingMode:Br,resolveSurfaceShadow:Ur,resolveWireframeStyle:qt,mergeWireframeStyle:So,surfaceElevationOverride:Hp,readLocalImage:Vp,extname:Up};});var wt=R((Hg,To)=>{"use strict";var{resolveAppearance:Kp}=qe(),{escapeHtml:_o}=We(),{wireframeRootStyle:Yp}=Ze(),Gp=new Set(["wf-control","wf-otp-box","wf-color","wf-numstepper","wf-badge-body","wf-avatar-chip","wf-avatar-img","wf-image-placeholder","wf-check-mark","wf-radio-mark","wf-toggle-track","wf-progress-track","wf-bar","wf-skeleton-avatar","wf-tag","wf-picker-window"]),Xp=new Set(["wf-control","wf-otp-box","wf-color","wf-numstepper","wf-badge-body","wf-image-placeholder","wf-progress-track","wf-tag"]),Jp=new Set(["wf-check-on","wf-toggle-on","wf-range-fill","wf-progress-fill","wf-dot-on"]),Zp=new Set(["wf-segment-on","wf-tab-on","wf-nav-on","wf-menu-on","wf-pagenum-on","wf-step-on","wf-step-done","wf-picker-on","wf-star-on"]),Qp=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),Wt=(e,r)=>[...r].some(t=>e.has(t)),ec=e=>["input","select","textarea","button","a"].includes(e);function Vr(e){let r=e?.corner;return r?r.style==="pill"?"border-radius:9999px!important":r.style==="sharp"?"border-radius:0!important":Number.isFinite(r.radius)?`border-radius:${r.radius}px!important`:"":""}function Kr(e,r=!1){let t=e?.border;return !t||r?"":[t.style?`border-style:${t.style}`:"",t.width?`border-width:${t.width==="medium"?2:1}px`:""].filter(Boolean).join(";")}function Po(e,{text:r=!1,box:t=!1,edge:n=!1}={}){return [r&&e?.text?`color:${e.text}`:"",t&&e?.background?`background-color:${e.background}`:"",(t||n)&&e?.border?`border-color:${e.border}`:""].filter(Boolean).join(";")}function tc(e,r,t,n){if(!r)return "";let i=t==="surface",a=i||e.component==="segmented";return [Yp(r,{},n.rendering),`color:${r.colors?.text||"var(--wf-ink-2)"}`,Po(r.colors,{box:i,edge:t==="edge"}),a?Vr(r):"",a&&e.component!=="alert"?Kr(r):"",i&&r.colors?.border?"outline-color:"+r.colors.border:""].filter(Boolean).join(";")}function rc(e,r){return r?(r=_o(r),/\sstyle="/.test(e)?e.replace(/\sstyle="([^"]*)"/,(t,n)=>` style="${n};${r}"`):e.replace(/\s*\/?\>$/,t=>` style="${r}"${t}`)):e}function nc(e,r){let t=[...e].find(n=>/^wf-button-(primary|secondary|ghost|danger|link)$/.test(n))?.slice(10)||"secondary";return Kp({component:"button",props:{variant:t}},r)}function ic(e,r,t,n){if(!t||!e)return e;let i=[],a=r.component;return e.replace(/<\/?([a-z][a-z0-9:-]*)\b[^>]*>/gi,(s,l)=>{let c=l.toLowerCase();if(s.startsWith("</")){for(;i.length&&i.pop().tag!==c;);return s}let p=new Set((s.match(/\sclass="([^"]*)"/)?.[1]||"").split(/\s+/)),d=i[i.length-1],u=p.has("wf-act")?nc(p,n):d?.action,g=u||t,w=g.colors||{},_=!!r.props?.error,j=a==="input"&&r.props?.variant==="plain",T=p.has("wf-act"),O=T||a==="button"&&(c==="button"||p.has("wf-button-link")),z=O||Wt(p,Gp)||c==="textarea"||a==="image"&&c==="img",q=p.has("wf-rule"),F=p.has("wf-field-error")||p.has("wf-menu-danger")||d?.error,I=Wt(p,Zp)||d?.accented,N=[];return F||N.push(Po(w,{text:!["svg","path","circle","polyline","line"].includes(c),box:z&&!j||p.has("wf-image-caption"),edge:q})),z&&!j&&(N.push(Kr(g,_)),(O||c==="textarea"||Wt(p,Xp))&&N.push(Vr(g))),q&&w.border&&N.push(`background-color:${w.border}`),w.accent&&!F&&((Wt(p,Jp)||p.has("wf-check-mark")&&d?.checked)&&N.push(`background-color:${w.accent};border-color:${w.accent}`),p.has("wf-radio-mark")&&N.push(`--wf-ink:${w.accent}`),I&&N.push(`color:${w.accent}`),p.has("wf-pagenum-on")&&N.push("background-color:"+(w.background||"#ffffff")),p.has("wf-step-marker")&&I&&N.push("background-color:"+w.accent+";color:#ffffff;border-color:"+w.accent),p.has("wf-ring-value")&&N.push(`stroke:${w.accent}`),p.has("wf-spinner")&&N.push(`border-top-color:${w.accent}`),ec(c)&&(N.push(`--wf-skin-focus:${w.accent}`),s=s.replace(/\s*\/?\>$/,B=>` data-wf-skin-focus${B}`))),T&&g.role==="button.danger"&&N.push(`background-color:${w.background||"#ffffff"};color:${w.text||"var(--wf-danger)"};border:1px solid ${w.border||"var(--wf-danger)"}`),T&&(s=s.replace(/\s*\/?\>$/,B=>` data-wf-skin-role="${_o(g.role)}"${B}`)),!Qp.has(c)&&!s.endsWith("/>")&&i.push({tag:c,action:u,error:F,accented:I,checked:p.has("wf-choice-on")||d?.checked}),rc(s,N.filter(Boolean).join(";"))})}var oc="[data-wf-skin-focus]:focus-visible{outline:2px solid var(--wf-skin-focus);outline-offset:2px}";To.exports={skinShellStyle:tc,paintMarkup:ic,cornerCss:Vr,borderCss:Kr,skinPaintStyles:oc};});var Qe=R((Bg,Co)=>{"use strict";var{toPx:jo}=Oe(),{readLocalImage:ac}=Ze(),{isObject:Re,isBoundSelectionValue:sc,serializeSelectionValue:lc,escapeHtml:Yr,escapeAttr:X,toSafeClass:yt,nodeComponent:pc,renderBoundText:cc,resolveAttributeValue:Io}=We();function fc(e,r,t,n){let i=[];return (e.sticky==="top"||e.sticky==="bottom")&&i.push(`data-sticky="${e.sticky}"`),Array.isArray(e.interaction)&&e.interaction.length>0&&i.push(`data-wf-interactions="${X(JSON.stringify(e.interaction))}"`),Re(e.visibility)&&i.push(`data-wf-visibility="${X(JSON.stringify(e.visibility))}"`),Re(r)&&i.push(`data-wf-state-bindings="${X(JSON.stringify(r))}"`),e.kind==="overlay"&&typeof e.type=="string"&&e.type.trim()!==""&&i.push(`data-wf-overlay-type="${X(e.type)}"`),e.kind==="overlay"&&typeof e.trigger=="string"&&e.trigger.trim()!==""&&i.push(`data-wf-overlay-trigger="${X(e.trigger)}"`),e.kind==="overlay"&&typeof e.placement=="string"&&e.placement.trim()!==""&&i.push(`data-wf-overlay-placement="${X(e.placement)}"`),e.kind==="overlay"&&Array.isArray(e.dismissOn)&&e.dismissOn.length>0&&i.push(`data-wf-overlay-dismiss="${X(JSON.stringify(e.dismissOn))}"`),e.selection&&typeof e.selection.stateKey=="string"&&e.selection.stateKey.trim()!==""&&i.push(`data-selection-key="${X(e.selection.stateKey)}"`),e.selection&&typeof e.selection.scope=="string"&&e.selection.scope.trim()!==""&&i.push(`data-selection-scope="${X(e.selection.scope)}"`),e.selection&&sc(t)&&i.push(`data-selection-value="${X(lc(t))}"`),e.selection&&e.selection.selectable===!1&&i.push('data-selection-selectable="false"'),Re(n)&&i.push(`data-wf-pane="${X(JSON.stringify(n))}"`),typeof e.role=="string"&&e.role.trim()!==""&&i.push(`data-wf-role="${X(e.role.trim())}"`),i.length>0?` ${i.join(" ")}`:""}function dc(e,r,t=null,n=null,i=null){let a=["wf-node"],s=typeof e?.surface=="boolean"?e.surface:null;if(r==="heading")a.push("wf-heading"),t&&Number.isInteger(t)&&t>=1&&t<=6&&a.push(`wf-heading-${t}`);else if(r==="text"){a.push("wf-text");let l=e?.props?.variant==="meta"?"meta":"body";a.push(`wf-text-${l}`);}else if(r==="button"){a.push("wf-button");let c=new Set(["primary","secondary","ghost","danger"]).has(e?.props?.variant)?e.props.variant:"secondary";a.push(`wf-button-${c}`);}else r==="table"?(a.push("wf-table"),(i===!0||i==null&&s!==!1)&&a.push("wf-surface")):r==="section"?(a.push("wf-section"),i===!0||i==null&&s!==!1?a.push("wf-surface"):a.push("wf-group")):r==="tab_bar"?a.push("wf-tab-bar","wf-surface"):r==="bottom_tab_bar"?a.push("wf-bottom-tab-bar","wf-surface"):r?a.push(`wf-${yt(r)}`):e.kind==="overlay"?(a.push("wf-overlay"),typeof e.type=="string"&&e.type.trim()!==""&&a.push(`wf-overlay-${yt(e.type)}`)):a.push(`wf-${yt(pc(e))}`);return Array.isArray(e.interaction)&&e.interaction.length>0&&a.push("wf-interactive"),e.selection&&typeof e.selection=="object"&&a.push("wf-selectable"),typeof n=="string"&&n.trim()!==""&&a.push("wf-pane",`wf-pane-${yt(n)}`),typeof e?.role=="string"&&e.role.trim()!==""&&a.push(`wf-role-${yt(e.role.trim())}`),s===!0&&!a.includes("wf-surface")&&a.push("wf-surface"),a.join(" ")}function uc(e,r){if(r?.annotateSource!==!0||!Re(e))return "";let t=[];return typeof e.__source=="string"&&t.push(`data-wf-source="${X(e.__source)}"`),typeof e.__definition=="string"&&t.push(`data-wf-definition="${X(e.__definition)}"`),Number.isInteger(r.rowIndex)&&t.push(`data-wf-row="${r.rowIndex}"`),t.length>0?` ${t.join(" ")}`:""}function mc(e,r,t,n=[]){let i=[];if(typeof e=="string"&&e.trim()!==""&&i.push(`id="${X(e)}"`),r&&r.length>0&&i.push(`class="${X(r)}"`),t&&i.push(`style="${X(t)}"`),Array.isArray(n))for(let a of n)typeof a=="string"&&a.trim()!==""&&i.push(a.trim());return i.length>0?` ${i.join(" ")}`:""}function gc(e,r={}){let t=Array.isArray(e?.interaction)?e.interaction:[],n=e?.component==="button"&&typeof e.props?.route=="string"?e.props.route:"";if(t.length!==1&&!(t.length===0&&n))return null;let i=t[0]||{type:"navigation",targetRoute:n};if(!Re(i)||i.type!=="navigation"||i.condition||typeof i.targetRoute!="string")return null;let a=i.targetRoute.trim();if(!a)return null;let s=Re(r.routeTable)?r.routeTable:{},l=typeof s[a]=="string"&&s[a].trim()!==""?s[a].trim():null;return l?{routeId:a,href:l}:null}function hc(e){return e?[`href="${X(e.href)}"`,`data-wf-route-target="${X(e.routeId)}"`]:[]}function wc(e,r,t={}){let n=Io(typeof r.src=="string"?r.src.trim():"",t),i=Io(typeof r.alt=="string"?r.alt:"Image",t)||"Image",a=jo(r.width),s=jo(r.height),l=ac(e,n,{assetUrlPrefix:t&&typeof t.assetUrlPrefix=="string"?t.assetUrlPrefix:"",imageResolver:t?.imageResolver})||n||null;if(!l)return `<div class="wf-image wf-image-placeholder">${Yr(i)}</div>`;let c=[`src="${X(l)}"`,`alt="${X(i)}"`];return a&&c.push(`width="${X(a)}"`),s&&c.push(`height="${X(s)}"`),`<img ${c.join(" ")} />`}function yc(e,r={}){let t=Re(e)&&typeof e.title=="string"&&e.title.trim()!==""?e.title:"";return t?`<div class="wf-section-title">${cc(t,r)}</div>`:""}function bc(e){return !Array.isArray(e)||e.length===0?"":e.map(r=>{if(r==null)return "";if(typeof r=="string"||typeof r=="number"||typeof r=="boolean"){let t=String(r),n=String(r);return `<option value="${X(n)}">${Yr(t)}</option>`}if(Re(r)){let t=String(r.label||r.value||"").trim(),n=String(r.value??r.label??"").trim();return `<option value="${X(n)}">${Yr(t||n||"Option")}</option>`}return ""}).filter(Boolean).join("")}Co.exports={buildNodeDataAttributes:fc,buildNodeClasses:dc,joinAttrs:mc,sourceAttrs:uc,primaryNavigationTarget:gc,navigationAttrs:hc,renderImageElement:wc,renderSectionTitle:yc,renderSelectOptions:bc};});var bt=R((Ug,Mo)=>{"use strict";var Gr={"sidebar.width":{web:256,tablet:220,mobile:280},"sidebar.collapsedWidth":{web:64,tablet:64,mobile:64},"sidebar.minWidth":{web:200,tablet:180,mobile:200},"aside.width":{web:320,tablet:280,mobile:280},"header.height":{web:56,tablet:56,mobile:56},"tabbar.height":{web:48,tablet:48,mobile:56},"footer.minHeight":{web:64,tablet:64,mobile:56},"page.gutter":{web:24,tablet:20,mobile:16},"content.narrowWidth":{web:720,tablet:680,mobile:0},"card.padding":{web:16,tablet:16,mobile:12},"card.gap":{web:16,tablet:16,mobile:12},"grid.gap":{web:16,tablet:16,mobile:12},"control.height":{web:36,tablet:40,mobile:44},"control.minWidth":{web:88,tablet:88,mobile:88},"row.height":{web:44,tablet:44,mobile:48},"modal.width":{web:560,tablet:520,mobile:0},"drawer.width":{web:360,tablet:320,mobile:0},"sheet.maxHeight":{web:0,tablet:0,mobile:70},"chart.height":{web:160,tablet:160,mobile:140},"stat.minHeight":{web:96,tablet:96,mobile:88},"statusbar.height":{web:0,tablet:28,mobile:28},"homeindicator.height":{web:0,tablet:0,mobile:0}},Eo={avatar:{xs:20,sm:28,md:36,lg:48,xl:64},icon:{xs:12,sm:14,md:16,lg:20,xl:24},control:{sm:32,md:36,lg:44},modal:{sm:400,md:560,lg:800}},Xr={sidebar:{axis:"width",token:"sidebar.width",min:"sidebar.minWidth"},nav:{axis:"width",token:"sidebar.width",min:"sidebar.minWidth"},aside:{axis:"width",token:"aside.width"},header:{axis:"height",token:"header.height"},app_bar:{axis:"height",token:"header.height"},footer:{axis:"minHeight",token:"footer.minHeight"},tabbar:{axis:"height",token:"tabbar.height"}},xc=["header","app_bar","sidebar","nav","main","aside","footer","toolbar","tabbar","form","dialog","sheet","drawer","content"];function Oo(e){let r=typeof e=="string"?e:e?.device;return r==="mobile"?"mobile":r==="tablet"?"tablet":"web"}var Ro={ios:{"header.height":44,"tabbar.height":49,"control.height":44,"row.height":44,"card.padding":16,"page.gutter":16,"statusbar.height":44,"homeindicator.height":24},android:{"header.height":56,"tabbar.height":64,"control.height":48,"row.height":56,"card.padding":16,"page.gutter":16,"statusbar.height":28,"homeindicator.height":0}};function No(e){let r=typeof e=="object"&&e?e.platform:null;return r==="ios"||r==="android"?r:"web"}function zo(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function et(e,r,t){if(zo(t)&&Number.isFinite(Number(t[e])))return Number(t[e]);let n=Ro[No(r)];if(n&&Number.isFinite(n[e]))return n[e]>0?n[e]:null;let i=Gr[e];if(!i)return null;let a=i[Oo(r)];return Number.isFinite(a)&&a>0?a:null}function vc(e,r,t="md"){let n=Eo[e];if(!n)return null;let i=n[r]??n[t];return Number.isFinite(i)?i:null}function kc(e,r,t,n){let i=Xr[typeof e=="string"?e.trim():""];if(!i)return "";let a=zo(r)?r:{},s=[];if(i.axis==="width"){if(a.width==null){let l=et(i.token,t,n);l&&s.push(`width:${l}px`);}if(a.minWidth==null&&i.min){let l=et(i.min,t,n);l&&s.push(`min-width:${l}px`);}s.push("flex:0 0 auto");}else if(i.axis==="height"){if(a.height==null&&a.minHeight==null){let l=et(i.token,t,n);l&&s.push(`min-height:${l}px`);}s.push("flex:0 0 auto");}else if(i.axis==="minHeight"){if(a.minHeight==null){let l=et(i.token,t,n);l&&s.push(`min-height:${l}px`);}s.push("flex:0 0 auto");}return s.join(";")}function $c(e,r,t){let n=Xr[typeof e=="string"?e.trim():""];return n?[n.token,n.min].filter(Boolean).map(a=>({name:a,value:et(a,r,t)})).filter(a=>a.value!=null):[]}function Sc(){return Object.keys(Gr)}Mo.exports={TOKENS:Gr,PLATFORM_TOKENS:Ro,platformOf:No,SIZE_SCALES:Eo,ROLES:xc,ROLE_SIZING:Xr,deviceClass:Oo,token:et,scale:vc,regionSizingCss:kc,regionSizingTokens:$c,tokenNames:Sc};});var Uo=R((Vg,Bo)=>{"use strict";var{resolveAppearance:Ac}=qe(),{paintMarkup:_c,skinShellStyle:Pc}=wt(),{toPx:tt}=Oe(),{sourceAttrs:Tc}=Qe(),Do=new Set(["modal","alert","dropdown","popover","menu","drawer_left","drawer_right","bottom_sheet","toast","tooltip"]),Fo=new Set(["modal","alert","drawer_left","drawer_right","bottom_sheet"]),Zr={dropdown:100,popover:100,menu:100,tooltip:100,modal:200,drawer_left:200,drawer_right:200,bottom_sheet:200,toast:400,alert:400},Lo=new Set(["top","bottom","left","right","center"]);function xt(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function qo(e){return Fo.has(e)}function Wo(e,r){let t=Lo.has(r)?r:"bottom",n=Object.prototype.hasOwnProperty.call(Zr,e)?Zr[e]:100;if(e==="modal"||e==="alert")return ["position:fixed","inset:0","display:none","align-items:center","justify-content:center",`z-index:${n}`].join(";");if(e==="drawer_left")return ["position:fixed","top:0","left:0","bottom:0","width:280px","display:none","overflow:auto",`z-index:${n}`].join(";");if(e==="drawer_right")return ["position:fixed","top:0","right:0","bottom:0","width:280px","display:none","overflow:auto",`z-index:${n}`].join(";");if(e==="bottom_sheet")return ["position:fixed","left:0","right:0","bottom:0","display:none","overflow:auto",`z-index:${n}`].join(";");if(e==="toast"){let i=["position:fixed","left:16px","min-width:220px","display:none",`z-index:${n}`];return t==="bottom"?i.push("bottom:16px"):i.push("top:16px"),i.join(";")}return e==="dropdown"||e==="popover"||e==="menu"||e==="tooltip"?["position:fixed","display:none","z-index:"+n].join(";"):["position:fixed","display:none",`z-index:${n}`].join(";")}function Ho(e){if(!xt(e))return "";let r=[];return e.width!=null&&r.push(`width:${tt(e.width)}`),e.height!=null&&r.push(`height:${tt(e.height)}`),e.minWidth!=null&&r.push(`min-width:${tt(e.minWidth)}`),e.maxWidth!=null&&r.push(`max-width:${tt(e.maxWidth)}`),e.minHeight!=null&&r.push(`min-height:${tt(e.minHeight)}`),e.maxHeight!=null&&r.push(`max-height:${tt(e.maxHeight)}`),r.join(";")}function jc(e,r,t,n){let i=typeof e.type=="string"&&Do.has(e.type)?e.type:"overlay",a=typeof e.placement=="string"?e.placement:"",s=["wf-overlay",`wf-overlay-${n.toSafeClass(i)}`,...n.buildNodeClasses(e).split(" ").filter(Boolean)],l=Array.from(new Set(s.filter(I=>I!=="wf-node"))).join(" "),c=[t,Wo(i,a)].filter(Boolean).join(";"),p=xt(e.stateBindings)?{...e.stateBindings}:{},d=n.buildNodeDataAttributes(e,p)+Tc(e,r),u=n.renderChildren(e,{...r,surfaceDepth:1,isOverlayChild:!0}),g=qo(i)?'<div class="wf-overlay-backdrop" aria-hidden="true" style="position:absolute;inset:0;background:rgba(17,24,39,0.35);display:none;"></div>':"",w=xt(e.props)?e.props:{},_=typeof w.title=="string"&&w.title.trim()!==""?w.title.trim():"",j=_?`<header class="wf-overlay-head"><div class="wf-overlay-title">${n.escapeHtml(_)}</div>${e.dismissOn?'<button class="wf-overlay-close">\xD7</button>':""}</header>`:"",T=Array.isArray(w.actions)&&w.actions.length>0?`<footer class="wf-overlay-foot">${w.actions.map(I=>{let N=xt(I)?I:{label:String(I)},B=typeof N.variant=="string"?N.variant:"secondary";return `<button class="wf-act wf-button-${n.toSafeClass(B)}">${n.escapeHtml(String(N.label??""))}</button>`}).join("")}</footer>`:"",O=Ac(e,r),z=I=>_c(I,e,O,r),q=[Pc(e,O,"surface",r),Ho(e.size),Ic(i,e.size,r)].filter(Boolean).join(";"),F=q?` style="${n.escapeAttr(q)}"`:"";return `<div${n.joinAttrs(e.id,l,c)}${d}>${g}<div class="wf-overlay-content" data-wf-frame="surface"${F}>${z(j)}${u}${z(T)}</div></div>`}var{token:Jr}=bt();function Ic(e,r,t){if(xt(r)&&r.width!=null)return "";let n=t?.viewport;if(e==="modal"||e==="alert"){let i=Jr("modal.width",n,t?.sizing);return i?`width:min(${i}px, calc(100% - 32px))`:"width:calc(100% - 32px)"}if(e==="drawer_left"||e==="drawer_right"){let i=Jr("drawer.width",n,t?.sizing);return i?`width:min(${i}px, 85vw)`:""}if(e==="bottom_sheet"){let i=Jr("sheet.maxHeight",n,t?.sizing);return i?`max-height:${i}vh`:"max-height:70vh"}return ""}Bo.exports={OVERLAY_TYPES:Do,OVERLAY_BACKDROP_TYPES:Fo,OVERLAY_Z_INDEX:Zr,OVERLAY_PLACEMENTS:Lo,overlayTypeNeedsBackdrop:qo,overlayTypeStyle:Wo,overlaySizeStyle:Ho,renderOverlay:jc};});var Go=R((Kg,Yo)=>{"use strict";function Cc(e,r,t){let n=Math.max(1,Math.min(6,t.num(e.props?.level,3))),i=t.textProp(e.props),a=i==null?t.renderSkeleton(12):t.bound(i,r);return {inner:`<h${n}>${r.link(a)}</h${n}>`,className:`wf-heading-${n}`}}function Ec(e,r,t){let n=t.textProp(e.props);if(n!=null)return {inner:`<p>${r.link(t.bound(n,r))}</p>`};let i=Math.max(1,Math.min(8,t.num(e.props?.lines,2))),a=["100%","92%","96%","70%"];return {inner:`<p>${Array.from({length:i},(l,c)=>t.renderSkeleton(c===i-1?"60%":a[c%a.length])).join("<br />")}</p>`}}function Oc(e,r,t){let n=t.str(e.props?.variant)||"body",i=t.textProp(e.props),a=i==null?t.renderSkeleton(8):t.bound(i,r);return {tag:"span",inner:r.link(a),className:`wf-text-${t.toSafeClass(n)}`}}function Rc(e,r,t){let n=t.textProp(e.props),i=n==null?t.renderSkeleton(24):t.escapeHtml(n);if(e.props?.inline===!0)return {tag:"span",inner:`<code>${i}</code>`,className:"wf-code-inline"};let a=t.str(e.props?.language);return {inner:`${a?`<span class="wf-code-lang">${t.escapeHtml(a)}</span>`:""}<pre><code>${i}</code></pre>`}}var Nc=new Set(["info","success","warning","danger"]);function zc(e,r,t){let n=t.str(e.props?.variant)||"neutral",i=t.str(e.props?.tone),a=t.textProp(e.props),s=n==="dot"?'<span class="wf-dot-mark"></span>':"",l=t.iconSpan(e.props?.icon),c=a==null?t.renderSkeleton(5):t.bound(a,r);return {tag:"span",inner:`<span class="wf-badge-body">${s}${l}${c}</span>`,className:`wf-badge-${t.toSafeClass(n)}${Nc.has(i)?` wf-tone-${i}`:""}`}}function Vo(e,r,t,n){let i=n.scale("avatar",r)||36,a=n.initials(e)||"?";return `<span class="wf-avatar-chip" style="width:${i}px;height:${i}px;border-radius:${t==="square"?"4px":"50%"};font-size:${Math.round(i*.38)}px">${n.escapeHtml(a)}</span>`}function Mc(e,r,t){let n=t.str(e.props?.size)||"md",i=t.str(e.props?.shape)||"circle",a=Array.isArray(e.props?.group)?e.props.group:null;if(a&&a.length>0){let l=a.slice(0,5).map(d=>Vo(d,n,i,t)).join(""),c=t.num(e.props?.overflow,a.length-5),p=c>0?`<span class="wf-avatar-more">+${t.escapeHtml(String(c))}</span>`:"";return {tag:"span",inner:`${l}${p}`,className:"wf-avatar-group"}}let s=t.str(e.props?.src);if(s){let l=t.scale("avatar",n)||36,c=i==="square"?"4px":"50%",p=t.renderImageElement(r.projectPath,{src:s,alt:e.props?.name||"Avatar"},r.imageOptions);return {tag:"span",inner:`<span class="wf-avatar-img" style="width:${l}px;height:${l}px;border-radius:${c}">${p}</span>`}}return {tag:"span",inner:Vo(e.props?.name,n,i,t)}}function Dc(e,r,t){let n=t.str(e.props?.name)||"circle-question";return {tag:"span",inner:`<span role="img" aria-label="${t.escapeAttr(e.accessibility?.label||n.replace(/-/g," "))}">${t.icon(n,{style:e.props?.style,size:e.props?.size})}</span>`}}var Fc={video:"play",map:"location-dot",embed:"code",logo:"shapes",image:"image"};function Lc(e,r,t){let n=t.str(e.props?.src),i=t.str(e.props?.kind)||"image",a=t.str(e.props?.ratio),s=/^\d+\s*:\s*\d+$/.test(a)?`aspect-ratio:${a.replace(/\s+/g,"").replace(":"," / ")}`:"";if(n)return {inner:t.renderImageElement(r.projectPath,e.props,r.imageOptions),style:s,className:`wf-image-${t.toSafeClass(i)}`};let l=t.str(e.props?.alt),c=t.icon(Fc[i]||"image",{size:"xl"}),p=l?`<span class="wf-image-caption">${t.bound(l,r)}</span>`:"";return {inner:`<div class="wf-image-placeholder" role="img" aria-label="${t.escapeAttr(l||i)}" title="${t.escapeAttr(l||i)}"${s?` style="${s}"`:""}>${c}${p}</div>`,className:`wf-image-${t.toSafeClass(i)}`}}function qc(e,r,t){let n=Math.max(1,Math.min(10,t.num(e.props?.max,5))),i=Math.max(0,Math.min(n,t.num(e.props?.value,0))),a=Array.from({length:n},(l,c)=>`<span class="wf-star${c<Math.round(i)?" wf-star-on":""}">${c<Math.round(i)?"\u2605":"\u2606"}</span>`).join(""),s=e.props?.count!=null?`<span class="wf-rating-count">(${t.escapeHtml(String(e.props.count))})</span>`:"";return {tag:"span",inner:`${a}${s}`}}var Wc={up:"\u2191",down:"\u2193",flat:"\u2192"};function Hc(e,r,t){let n=t.str(e.props?.label),i=e.props?.value,s=`<div class="wf-stat-head">${t.iconSpan(e.props?.icon,{size:"lg"})}<span class="wf-stat-label">${n?t.bound(n,r):t.renderSkeleton(9)}</span></div>`,l=i==null||i===""?t.renderSkeleton(6):t.bound(String(i),r),c=t.str(e.props?.trend),p=t.str(e.props?.delta),d=p?`<span class="wf-stat-delta wf-trend-${t.toSafeClass(c||"flat")}">${Wc[c]||""} ${t.escapeHtml(p)}</span>`:"",u=e.props?.sparkline===!0?`<svg class="wf-stat-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline points="${Array.from({length:12},(g,w)=>`${w/11*100},${24-t.seeded(e.id||"stat",w)*20-2}`).join(" ")}" /></svg>`:"";return {inner:`${s}<div class="wf-stat-value">${l}${d}</div>${u}`}}function Bc(e,r,t){let n=t.str(e.props?.kind)||"bar",i=t.str(e.props?.label),a=e.props?.indeterminate===!0,s=Math.max(0,Math.min(100,t.num(e.props?.value,a?35:0))),l=i?`<span class="wf-progress-label">${t.bound(i,r)}</span>`:"";if(n==="spinner")return {tag:"span",inner:`<span class="wf-spinner" aria-hidden="true"></span>${l}`};if(n==="circle")return {inner:`<svg class="wf-progress-ring" viewBox="0 0 40 40" aria-hidden="true"><circle class="wf-ring-track" cx="20" cy="20" r="16" /><circle class="wf-ring-value" cx="20" cy="20" r="16" stroke-dasharray="${Math.round(s/100*100)} 100" /></svg>${l}`};let c=`<span class="wf-progress-fill${a?" wf-progress-indeterminate":""}" style="width:${s}%"></span>`;return {inner:`${l}<span class="wf-progress-track">${c}</span>`}}function Uc(e,r,t){let n=Math.max(1,Math.min(12,t.num(e.props?.lines,3))),i=e.props?.width,a=Array.from({length:n},(l,c)=>`<span class="wf-skeleton-row">${t.renderSkeleton(c===n-1?"55%":i||"100%")}</span>`).join("");return {inner:`${e.props?.avatar===!0?'<span class="wf-skeleton-avatar"></span>':""}<span class="wf-skeleton-lines">${a}</span>`}}function Vc(e,r,t){let n=t.textProp(e.props,"label","text"),i=t.str(e.props?.orientation)==="vertical";return n?{inner:`<span class="wf-rule"></span><span class="wf-divider-label">${t.bound(n,r)}</span><span class="wf-rule"></span>`,className:"wf-divider-labelled"}:{inner:'<span class="wf-rule"></span>',className:i?"wf-divider-vertical":""}}function Kc(e,r,t){let n=e.props?.size;if(typeof n=="string"&&/^\d+(\.\d+)?%$/.test(n.trim())&&["row","stack"].includes(r.parentLayoutType))return {inner:"",style:"flex:1 1 auto"};let a=t.num(n,16);return {inner:"",style:`${r.parentLayoutType==="row"?"width":"height"}:${a}px;flex:0 0 auto`}}var Ko={empty:{icon:"inbox",title:"Nothing here yet"},error:{icon:"triangle-exclamation",title:"Something went wrong"},404:{icon:"compass",title:"Page not found"},offline:{icon:"plug-circle-xmark",title:"You are offline"}};function Yc(e,r,t){let n=t.str(e.props?.variant)||"empty",i=Ko[n]||Ko.empty,a=t.icon(t.str(e.props?.icon)||i.icon,{size:"xl"}),s=t.str(e.props?.title)||i.title,l=t.str(e.props?.text),c=t.str(e.props?.action),p=l?`<p class="wf-empty-text">${t.bound(l,r)}</p>`:"",d=c?`<button class="wf-act wf-button-primary">${t.escapeHtml(c)}</button>`:"";return {inner:`<span class="wf-empty-glyph">${a}</span><div class="wf-empty-title">${t.bound(s,r)}</div>${p}${d}`,className:`wf-empty-${t.toSafeClass(String(n))}`}}Yo.exports={textRenderers:{heading:Cc,paragraph:Ec,text:Oc,code:Rc,badge:zc,avatar:Mc,icon:Dc,image:Lc,rating:qc,stat:Hc,progress:Bc,skeleton:Uc,divider:Vc,spacer:Kc,empty_state:Yc}};});var Qo=R((Yg,Zo)=>{"use strict";var Gc=new Set(["primary","secondary","ghost","danger","link"]),Xc=new Set(["text","password","email","number","search","tel","url","date","time","datetime","color","range","otp","stepper"]),Jc={search:"magnifying-glass",email:"envelope",tel:"phone",url:"link"},Zc={date:"calendar",time:"clock",datetime:"calendar",password:"eye",number:"sort"};function Qc(e,r,t){let n=e.props||{},i=Gc.has(n.variant)?n.variant:"secondary",a=t.str(n.size)||"md",s=t.str(n.label),l=t.str(n.icon)||(i==="danger"?"triangle-exclamation":""),c=n.iconOnly===!0||n.fab===!0||n.iconPosition==="center"&&l!==""||!s&&l!=="",p=l?t.icon(l,{style:n.iconStyle,size:n.iconSize||(n.fab?"lg":null)}):"",d=c?p:[n.iconPosition==="end"?"":p,s?t.bound(s,r):t.renderSkeleton(6),n.iconPosition==="end"?p:""].filter(Boolean).join(" "),u=n.loading===!0?'<span class="wf-spinner wf-spinner-sm"></span> ':"",g=n.disabled===!0?" disabled":"",w=[`wf-button-${i}`,`wf-button-${t.toSafeClass(a)}`,c?"wf-button-icon":"",n.fab===!0?"wf-button-fab":"",n.disabled===!0?"wf-button-disabled":""].filter(Boolean).join(" "),_=c?` aria-label="${t.escapeAttr(s||l.replace(/-/g," "))}"`:"";return {inner:r.navigationTarget?`<a class="wf-button-link"${_}${r.navAttrs()}>${u}${d}</a>`:`<button${g}${_}>${u}${d}</button>`,className:w}}function ef(e,r,t){let n=t.items(e.props?.options),i=t.str(e.props?.value),a=t.str(e.props?.size)||"md";return {inner:(n.length>0?n:[{label:""},{label:""}]).map(l=>{let c=t.str(l.label),p=c!==""&&c===i?" wf-segment-on":"",d=t.iconSpan(l.icon);return `<button class="wf-segment${p}">${d}${c?t.escapeHtml(c):t.renderSkeleton(5)}</button>`}).join(""),className:`wf-segmented-${t.toSafeClass(a)}`}}function Ne(e,r,t,n){let i=t.str(e?.label);if(!i)return "";let a=e.required===!0?'<span class="wf-req">*</span>':"";return `<label class="wf-field-label"${n?` for="${t.escapeAttr(n)}"`:""}>${t.bound(i,r)}${a}</label>`}function Ht(e,r,t){let n=t.str(e?.error);if(n)return `<span class="wf-field-error">${t.bound(n,r)}</span>`;let i=t.str(e?.help);return i?`<span class="wf-field-help">${t.bound(i,r)}</span>`:""}function Xo(e,r,t){let n=t.str(e);if(!n)return "";let i=/^[a-z0-9-]+$/.test(n)&&n.length>2?t.icon(n):t.escapeHtml(n);return `<span class="wf-affix wf-affix-${r}">${i}</span>`}function tf(e,r,t){let n=e.props||{},i=Xc.has(n.inputType)?n.inputType:"text",a=t.resolveAttributeValue(t.str(n.placeholder),r.bindingContext||{},r.stateBindings,"placeholder"),s=String(e.id)+"__input",l=Ne(n,r,t,["stepper","otp","range","color"].includes(i)?null:s),c=Ht(n,r,t),p=t.str(n.error)?" wf-field-invalid":"",d=n.disabled===!0?" disabled":"";if(i==="stepper")return {inner:df(e,r,t),className:"wf-field"};if(i==="otp"){let F=Math.max(2,Math.min(8,t.num(n.length,6))),I=Array.from({length:F},()=>'<span class="wf-otp-box"></span>').join("");return {inner:`${l}<div class="wf-otp">${I}</div>${c}`,className:`wf-field${p}`}}if(i==="range"){let F=Math.max(0,Math.min(100,t.num(n.value,40)));return {inner:`${l}<span class="wf-range"><span class="wf-range-track"><span class="wf-range-fill" style="width:${F}%"></span></span><span class="wf-range-thumb" style="left:${F}%"></span></span>${c}`,className:`wf-field${p}`}}if(i==="color")return {inner:`${l}<span class="wf-color"><span class="wf-color-swatch"></span><input type="text" placeholder="${t.escapeAttr(a||"#6b7280")}"${d} /></span>${c}`,className:`wf-field${p}`};let u=["date","time","datetime"].includes(i)?"text":i,g=t.str(n.icon),w=["end","center"].includes(n.iconPosition)?n.iconPosition:"start",_=Xo(n.prefix||(g?"":Jc[i]),"start",t),j=Xo(n.suffix||(g?"":Zc[i]),"end",t),T=g?t.icon(g,{style:n.iconStyle}):"",O=T&&w==="center",z=T?`<span class="wf-affix wf-affix-${w}" aria-hidden="true">${T}${O?`<span class="wf-input-placeholder">${t.escapeHtml(a)}</span>`:""}</span>`:"",q=`<span class="wf-control${O?" wf-control-center":""}">${_}${w==="start"?z:""}<input id="${t.escapeAttr(s)}" type="${u}" placeholder="${t.escapeAttr(O&&!a?" ":a)}"${n.label?"":` aria-label="${t.escapeAttr(a||"Text field")}"`}${n.value!=null?` value="${t.escapeAttr(String(n.value))}"`:""}${d} />${w!=="start"?z:""}${j}</span>`;return {inner:`${l}${q}${c}`,className:`wf-field${p}${n.variant==="plain"?" wf-input-plain":""}`}}function rf(e,r,t){let n=e.props||{},i=Math.max(1,Math.min(20,t.num(n.rows,3))),a=t.resolveAttributeValue(t.str(n.placeholder),r.bindingContext||{},r.stateBindings,"placeholder"),s=n.maxLength!=null?`<span class="wf-field-count">0 / ${t.escapeHtml(String(n.maxLength))}</span>`:"",l=t.str(n.error)?" wf-field-invalid":"";return {inner:`${Ne(n,r,t)}<textarea rows="${i}" placeholder="${t.escapeAttr(a)}"${n.disabled===!0?" disabled":""}></textarea>${Ht(n,r,t)}${s}`,className:`wf-field${l}`}}function nf(e,r,t){let n=e.props||{},i=t.resolveAttributeValue(t.str(n.placeholder)||"Select",r.bindingContext||{},r.stateBindings,"placeholder"),a=t.renderSelectOptions(Array.isArray(n.options)?n.options:[]),s=t.str(n.error)?" wf-field-invalid":"",c=`<span class="wf-control">${n.searchable===!0?`<span class="wf-affix wf-affix-start">${t.icon("magnifying-glass")}</span>`:""}<select${n.multiple===!0?" multiple":""}${n.disabled===!0?" disabled":""}><option value="">${t.escapeHtml(i)}</option>${a}</select></span>`;return {inner:`${Ne(n,r,t)}${c}${Ht(n,r,t)}`,className:`wf-field${s}${n.searchable===!0?" wf-select-searchable":""}`}}function Jo(e,r){return e==="radio"?'<span class="wf-radio-mark"></span>':'<span class="wf-check-mark"></span>'}function Qr(e){return function(t,n,i){let a=t.props||{},s=i.str(a.label)||(e==="radio"?"Option":"Checkbox"),l=i.str(a.description),c=e==="toggle"?`<span class="wf-toggle-track${a.checked===!0?" wf-toggle-on":""}"><span class="wf-toggle-thumb"></span></span>`:Jo(e,i),p=a.checked===!0?" wf-choice-on":"",d=`<span class="wf-choice-text"><span class="wf-choice-label">${i.bound(s,n)}</span>${l?`<span class="wf-choice-desc">${i.bound(l,n)}</span>`:""}</span>`;return {inner:`<label class="wf-choice${p}${a.disabled===!0?" wf-choice-disabled":""}">${c}${d}</label>`}}}function of(e,r,t){let n=e.props||{},i=n.kind==="radio"?"radio":"checkbox",a=t.str(n.value),s=t.items(n.options),l=(s.length>0?s:[{label:""},{label:""}]).map(c=>{let p=t.str(c.label);return `<label class="wf-choice${p!==""&&p===a?` wf-${i}-on`:""}">${Jo(i,t)}<span class="wf-choice-text"><span class="wf-choice-label">${p?t.escapeHtml(p):t.renderSkeleton(8)}</span>${c.description?`<span class="wf-choice-desc">${t.escapeHtml(c.description)}</span>`:""}</span></label>`}).join("");return {inner:`${Ne(n,r,t)}<div class="wf-choice-list${n.inline===!0?" wf-choice-inline":""}">${l}</div>`,className:`wf-field wf-choice-group-${i}`}}function af(e,r,t){let n=e.props||{},i=t.items(n.tags).map(s=>`<span class="wf-tag">${t.escapeHtml(t.str(s.label))}<span class="wf-tag-x">\xD7</span></span>`).join(""),a=t.str(n.placeholder);return {inner:`${Ne(n,r,t)}<span class="wf-control wf-tags">${i}<input type="text" placeholder="${t.escapeAttr(a)}" /></span>${Ht(n,r,t)}`,className:"wf-field"}}function sf(e,r,t){let n=e.props||{},i=t.str(n.label)||"Drop files here",a=t.str(n.hint),s=t.items(n.files,"name").map(l=>`<span class="wf-upload-file">${t.icon("file")}<span>${t.escapeHtml(t.str(l.name)||t.str(l.label))}</span></span>`).join("");return n.variant==="button"?{inner:`<button class="wf-act wf-button-secondary">${t.icon("arrow-up-from-bracket")} ${t.escapeHtml(i)}</button>${s}`,className:"wf-upload-button"}:{inner:`<span class="wf-upload-glyph">${t.icon("cloud-arrow-up",{size:"xl"})}</span><div class="wf-upload-label">${t.bound(i,r)}</div>${a?`<div class="wf-upload-hint">${t.bound(a,r)}</div>`:""}${s?`<div class="wf-upload-files">${s}</div>`:""}`}}var lf=["bold","italic","list-ul","link","image","code"];function pf(e,r,t){let n=e.props||{},i=Math.max(2,Math.min(24,t.num(n.rows,6))),a=n.toolbar===!1?"":`<div class="wf-editor-toolbar">${lf.map(l=>`<span class="wf-editor-tool">${t.icon(l,{size:"sm"})}</span>`).join("")}</div>`,s=Array.from({length:Math.min(i,5)},(l,c)=>`<span class="wf-skeleton-row">${t.renderSkeleton(c===4?"45%":"100%")}</span>`).join("");return {inner:`${Ne(n,r,t)}${a}<div class="wf-editor-body" style="min-height:${i*22}px">${s}</div>`}}var cf=5;function ff(e,r,t){let n=e.props||{},i=t.items(n.options),a=t.str(n.value),s=Math.max(0,i.findIndex(c=>t.str(c.label)===a)),l=Array.from({length:cf},(c,p)=>{let d=s-2+p,u=i[d],g=u?t.str(u.label):"";return `<span class="wf-picker-row${p===2?" wf-picker-on":""}">${g?t.escapeHtml(g):""}</span>`}).join("");return {inner:`${Ne(n,r,t)}<div class="wf-picker-wheel">${l}<span class="wf-picker-window"></span></div>`}}function df(e,r,t){let n=e.props||{},i=n.value!=null?String(n.value):"1";return `${Ne(n,r,t)}<span class="wf-numstepper"><button class="wf-numstepper-btn">\u2212</button><span class="wf-numstepper-value">${t.escapeHtml(i)}</span><button class="wf-numstepper-btn">+</button></span>`}Zo.exports={controlRenderers:{picker:ff,button:Qc,segmented:ef,input:tf,textarea:rf,select:nf,checkbox:Qr("checkbox"),radio:Qr("radio"),toggle:Qr("toggle"),choice_group:of,tags_input:af,upload:sf,editor:pf}};});var na=R((Gg,ra)=>{"use strict";function uf(e,r,t){let n=t.str(e);if(!n||!t.isObject(r.routeTable))return null;let i=r.routeTable[n];return typeof i=="string"&&i.trim()!==""?{href:i.trim(),routeId:n}:null}function He(e,r,t,n,i){let a=uf(e,n,i);return a?`<a class="${r}" ${i.navigationAttrs(a).join(" ")}>${t}</a>`:`<span class="${r}">${t}</span>`}function ea(e,r,t){return t.items(e.props?.tabs)}function mf(e,r,t){let n=ea(e,r,t);if(n.length===0)return {inner:"",useChildren:!0,className:`wf-tabs-${t.toSafeClass(t.str(e.props?.variant)||"underline")}`};let i=t.str(e.props?.variant)||"underline";return {inner:n.map(s=>{let l=t.iconSpan(s.icon),c=t.str(s.label),p=`${l}${c?t.escapeHtml(c):t.renderSkeleton(6)}`,d=s.active===!0?" wf-tab-on":"",u=s.badge!=null?`<span class="wf-tab-badge">${t.escapeHtml(String(s.badge))}</span>`:"";return He(s.route,`wf-tab${d}`,`${p}${u}`,r,t)}).join(""),className:`wf-tabs-${t.toSafeClass(i)}`}}function gf(e,r,t){let n=ea(e,r,t);return n.length===0?{inner:"",useChildren:!0}:{inner:n.map(a=>{let s=t.icon(t.str(a.icon)||"circle",{size:"lg"}),l=t.str(a.label),c=a.active===!0?" wf-tab-on":"",p=`<span class="wf-btab-glyph">${s}</span><span class="wf-btab-label">${l?t.escapeHtml(l):t.renderSkeleton(4)}</span>`;return He(a.route,`wf-btab${c}`,p,r,t)}).join("")}}function hf(e,r,t){let n=t.items(e.props?.items),i=t.str(e.props?.separator)||"/";return {tag:"nav",inner:n.map((s,l)=>{let c=t.str(s.label),p=l===n.length-1,d=c?t.escapeHtml(c):t.renderSkeleton(6),u=p?`<span class="wf-crumb wf-crumb-current">${d}</span>`:He(s.route,"wf-crumb",d,r,t),g=p?"":`<span class="wf-crumb-sep">${t.escapeHtml(i)}</span>`;return `${u}${g}`}).join("")}}function wf(e,r,t){let n=t.str(e.props?.variant)||"numbers",i=Math.max(1,t.num(e.props?.pages,5)),a=Math.max(1,Math.min(i,t.num(e.props?.page,1)));if(n==="dots")return {tag:"nav",inner:Array.from({length:i},(u,g)=>`<span class="wf-dot${g+1===a?" wf-dot-on":""}"></span>`).join(""),className:"wf-pagination-dots"};let s='<button class="wf-page-step">\u2039</button>',l='<button class="wf-page-step">\u203A</button>';if(n==="simple")return {tag:"nav",inner:`${s}<span class="wf-page-label">${a} of ${i}</span>${l}`,className:"wf-pagination-simple"};let c=[];for(let d=1;d<=i;d+=1)d===1||d===i||Math.abs(d-a)<=1?c.push(d):c[c.length-1]!=="\u2026"&&c.push("\u2026");let p=c.map(d=>d==="\u2026"?'<span class="wf-page-gap">\u2026</span>':`<button class="wf-pagenum${d===a?" wf-pagenum-on":""}">${d}</button>`).join("");return {tag:"nav",inner:`${s}${p}${l}`,className:"wf-pagination-numbers"}}function yf(e,r,t){let n=t.items(e.props?.steps),i=Math.max(1,t.num(e.props?.current,1)),a=t.str(e.props?.orientation)==="stack";return {inner:n.map((l,c)=>{let p=c+1,d=p<i?"done":p===i?"on":"next",u=d==="done"?"\u2713":String(p),g=t.str(l.label),w=c<n.length-1?'<span class="wf-step-line"></span>':"";return `<span class="wf-step wf-step-${d}"><span class="wf-step-marker">${u}</span><span class="wf-step-label">${g?t.escapeHtml(g):t.renderSkeleton(7)}</span>${w}</span>`}).join(""),className:a?"wf-stepper-stack":"wf-stepper-row"}}function ta(e,r,t,n=0){let i=t.str(e.label),a=t.iconSpan(e.icon),s=e.badge!=null?`<span class="wf-nav-badge">${t.escapeHtml(String(e.badge))}</span>`:"",l=`${a}<span class="wf-nav-label">${i?t.escapeHtml(i):t.renderSkeleton(8)}</span>${s}`,c=e.route!=null&&String(e.route)===r.currentRoute,p=e.active===!0||c?" wf-nav-on":"",d=He(e.route,`wf-nav-item${p}${n>0?" wf-nav-child":""}`,l,r,t),u=Array.isArray(e.children)&&e.children.length>0?`<span class="wf-nav-children">${t.items(e.children).map(g=>ta(g,r,t,n+1)).join("")}</span>`:"";return `${d}${u}`}function bf(e,r,t){let n=t.items(e.props?.items),i=e.props?.collapsed===!0;return {tag:"nav",inner:n.map(s=>{if(s.group!=null||s.heading!=null){let l=t.str(s.group||s.heading);return `<span class="wf-nav-group">${t.escapeHtml(l)}</span>`}return ta(s,r,t)}).join(""),className:i?"wf-nav-collapsed":""}}function xf(e,r,t){return {inner:t.items(e.props?.items).map(a=>{if(a.divider===!0)return '<span class="wf-menu-sep"></span>';let s=t.iconSpan(a.icon),l=t.str(a.label),c=t.str(a.shortcut),p=`${s}<span class="wf-menu-label">${l?t.escapeHtml(l):t.renderSkeleton(8)}</span>${c?`<span class="wf-menu-shortcut">${t.escapeHtml(c)}</span>`:""}`;return He(a.route,`wf-menu-item${a.danger===!0?" wf-menu-danger":""}`,p,r,t)}).join("")}}function vf(e,r,t){let n=e.props||{},i=t.str(n.leading)?`<span class="wf-appbar-leading">${t.icon(n.leading,{size:"lg"})}</span>`:"",a=t.str(n.title),s=t.str(n.subtitle),l=`<span class="wf-appbar-title">${a?t.bound(a,r):t.renderSkeleton(10)}${s?`<span class="wf-appbar-sub">${t.bound(s,r)}</span>`:""}</span>`,c=t.items(n.actions).map(p=>`<span class="wf-appbar-action">${t.icon(t.str(p.icon)||t.str(p.label)||"ellipsis",{size:"lg"})}</span>`).join("");return {tag:"header",inner:`${i}${l}<span class="wf-appbar-actions">${c}</span>`,useChildren:!0}}function kf(e,r,t){let n=e.props||{},i=t.items(n.breadcrumb),a=i.length>0?`<nav class="wf-breadcrumb wf-ph-crumbs">${i.map((g,w)=>{let _=t.str(g.label),j=w===i.length-1,T=_?t.escapeHtml(_):t.renderSkeleton(6);return `${j?`<span class="wf-crumb wf-crumb-current">${T}</span>`:He(g.route,"wf-crumb",T,r,t)}${j?"":'<span class="wf-crumb-sep">/</span>'}`}).join("")}</nav>`:"",s=t.str(n.title),l=t.str(n.subtitle),c=`<div class="wf-ph-text"><h1 class="wf-ph-title">${s?t.bound(s,r):t.renderSkeleton(14)}</h1>${l?`<p class="wf-ph-sub">${t.bound(l,r)}</p>`:""}</div>`,p=t.actionButtons(n.actions,r),d=t.items(n.tabs),u=d.length>0?`<div class="wf-tab-bar wf-ph-tabs" data-wf-frame="edge">${d.map(g=>{let w=t.str(g.label),_=w?t.escapeHtml(w):t.renderSkeleton(6);return He(g.route,`wf-tab${g.active===!0?" wf-tab-on":""}`,_,r,t)}).join("")}</div>`:"";return {tag:"header",inner:`${a}<div class="wf-ph-main">${c}${p}</div>${u}`}}function $f(e,r,t){let n=e.props||{},i=t.str(n.title),a=i?`<div class="wf-sheet-title">${t.bound(i,r)}</div>`:"",s=t.items(n.items).map(c=>{let p=t.str(c.label),d=t.iconSpan(c.icon);return `<button class="wf-sheet-row${c.danger===!0?" wf-sheet-danger":""}">${d}${p?t.escapeHtml(p):t.renderSkeleton(8)}</button>`}).join(""),l=n.cancel===!1?"":`<button class="wf-sheet-row wf-sheet-cancel">${t.escapeHtml(t.str(n.cancel)||"Cancel")}</button>`;return {inner:`<div class="wf-sheet-group">${a}${s}</div>${l}`}}ra.exports={navigationRenderers:{action_sheet:$f,tab_bar:mf,bottom_tab_bar:gf,breadcrumb:hf,pagination:wf,stepper:yf,nav:bf,menu:xf,app_bar:vf,page_header:kf}};});var aa=R((Xg,oa)=>{"use strict";function Sf(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function ia(e){return e.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"")}function Af(e){return Array.isArray(e?.columns)?e.columns.map((r,t)=>{if(typeof r=="string"&&r.trim()!==""){let s=r.trim();return {key:s,label:s,width:"",index:t,kind:"text",align:"",sortable:!1}}if(!Sf(r))return null;let n=typeof r.key=="string"&&r.key.trim()!==""?r.key.trim():"";if(!n&&typeof r.label=="string"&&r.label.trim()!==""&&(n=ia(r.label)),!n)return null;let i=typeof r.label=="string"&&r.label.trim()!==""?r.label.trim():n,a=typeof r.width=="number"&&Number.isFinite(r.width)?`${r.width}px`:typeof r.width=="string"&&r.width.trim()!==""?r.width.trim():"";return {key:n,label:i,width:a,index:t,kind:typeof r.kind=="string"?r.kind.trim():"text",align:typeof r.align=="string"?r.align.trim():"",sortable:r.sortable===!0,actions:Array.isArray(r.actions)?r.actions:null}}).filter(Boolean):[]}function _f(e){return !Array.isArray(e)||e.length===0?"":e.map(r=>r.width||"minmax(0,1fr)").join(" ")}oa.exports={deriveKeyFromLabel:ia,normalizeTableColumns:Af,tableGridTemplate:_f};});var la=R((Jg,sa)=>{"use strict";var{deriveKeyFromLabel:Pf,normalizeTableColumns:Tf,tableGridTemplate:jf}=aa(),If=new Set(["text","badge","avatar","actions","check","link"]);function Cf(e,r,t,n){let i=If.has(e.kind)?e.kind:"text";if(r==null||r==="")return i==="actions"?"":n.renderSkeleton(7);if(i==="link"&&n.isObject(r)){let s=typeof r.text=="string"||typeof r.text=="number"?String(r.text):"",l=n.str(r.route).trim(),c=t.routeTable,p=n.isObject(c)&&Object.prototype.hasOwnProperty.call(c,l)?c[l]:null,d=typeof p=="string"&&p!==""&&!/[\s\\\u0000-\u001f\u007f]/.test(p)&&!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(p),u=n.escapeHtml(s);return typeof r.text=="string"&&s.trim()&&l&&d?`<a class="wf-inline-link wf-table-link" ${n.navigationAttrs({href:p,routeId:l}).join(" ")}>${u}</a>`:`<span class="wf-inline-link">${u}</span>`}let a=String(r);return i==="badge"?`<span class="wf-badge wf-badge-outline"><span class="wf-badge-body">${n.escapeHtml(a)}</span></span>`:i==="avatar"?`<span class="wf-cell-avatar"><span class="wf-avatar-chip" style="width:24px;height:24px;border-radius:50%;font-size:10px">${n.escapeHtml(n.initials(a)||"?")}</span><span>${n.escapeHtml(a)}</span></span>`:i==="check"?`<span class="wf-check-mark${/^(true|yes|on|1)$/i.test(a)?" wf-check-on":""}"></span>`:i==="link"?`<span class="wf-inline-link">${n.escapeHtml(a)}</span>`:n.bound(a,t)}function Ef(e,r){return `<span class="wf-cell-actions">${(Array.isArray(e.actions)&&e.actions.length>0?e.actions:["pen","trash"]).map(n=>`<button class="wf-act wf-act-icon">${r.icon(String(n),{size:"sm"})}</button>`).join("")}</span>`}function Of(e,r,t){let n=e.sortable===!0?`<span class="wf-sort">${t.icon("sort",{size:"xs"})}</span>`:"";return `<div class="wf-table-cell wf-table-header-cell${e.align?` wf-align-${t.toSafeClass(e.align)}`:""}" data-wf-table-column="${e.index}">${t.bound(e.label,r)}${n}</div>`}function Rf(e,r,t){let n=e.props||{},i=Tf(n),a=t.str(n.state)||"default",s=n.selectable===!0,l=a==="default"?r.tableRows(e,n):[],c=s?"32px ":"",p=jf(i),d=p?` style="${t.escapeAttr(`grid-template-columns:${c}${p}`)}"`:"",u=s?'<div class="wf-table-cell wf-table-check"><span class="wf-check-mark"></span></div>':"",g=i.length>0?i.map(T=>Of(T,r,t)).join(""):'<div class="wf-table-cell wf-table-header-cell">Table</div>',w;if(a==="loading")w=Array.from({length:4},()=>`<div class="wf-table-row wf-table-grid"${d}>${u?'<div class="wf-table-cell"></div>':""}${(i.length>0?i:[{}]).map(()=>`<div class="wf-table-cell">${t.renderSkeleton("70%")}</div>`).join("")}</div>`).join("");else if(a==="empty"||l.length===0){let T=t.str(n.emptyText)||"No rows";w=`<div class="wf-table-row wf-table-row-empty"><div class="wf-table-cell">${t.escapeHtml(T)}</div></div>`;}else w=l.map((T,O)=>{let z=t.isObject(T)&&Object.hasOwn(T,"_links")&&t.isObject(T._links)?T._links:{},q=i.map(I=>{let N=I.align?` wf-align-${t.toSafeClass(I.align)}`:"",B=r.cellValue(T,I),V=I.kind==="link"&&typeof B=="string"&&Object.hasOwn(z,I.key)?{text:B,route:z[I.key]}:B,K=I.kind==="actions"?Ef(I,t):Cf(I,V,r,t);return `<div class="wf-table-cell${N}" data-wf-table-column="${I.index}">${K}</div>`}).join("");return `<div class="wf-table-row wf-table-grid" data-wf-table-row="${O}"${d}>${s?'<div class="wf-table-cell wf-table-check"><span class="wf-check-mark"></span></div>':""}${q}</div>`}).join("");let _=t.str(n.caption)?`<div class="wf-table-caption">${t.bound(n.caption,r)}</div>`:"",j=n.pagination===!0?'<div class="wf-table-footer"><span class="wf-page-label">1 of 1</span><span class="wf-table-pager"><button class="wf-page-step">\u2039</button><button class="wf-page-step">\u203A</button></span></div>':"";return {inner:`${_}<div class="wf-table-header wf-table-grid"${d}>${u}${g}</div><div class="wf-table-body">${w}</div>${j}`,className:`${n.dense===!0?"wf-table-dense ":""}wf-table-state-${t.toSafeClass(a)}`}}function Nf(e,r,t,n){let i=n.str(e.title)||n.str(e.label),a=n.str(e.text),s=n.str(e.meta),l="";r==="avatar"?l=`<span class="wf-list-lead"><span class="wf-avatar-chip" style="width:36px;height:36px;border-radius:50%;font-size:13px">${n.escapeHtml(n.initials(e.avatar||i)||"?")}</span></span>`:r==="file"?l=`<span class="wf-list-lead">${n.icon(n.str(e.icon)||"file",{size:"lg"})}</span>`:r==="timeline"?l='<span class="wf-list-lead wf-timeline-rail"><span class="wf-timeline-dot"></span></span>':n.str(e.icon)&&(l=`<span class="wf-list-lead">${n.icon(e.icon,{size:"lg"})}</span>`);let c=e.badge!=null?`<span class="wf-badge wf-badge-outline"><span class="wf-badge-body">${n.escapeHtml(String(e.badge))}</span></span>`:"",p=`<span class="wf-list-body"><span class="wf-list-title">${i?n.bound(i,t):n.renderSkeleton(12)}${c}</span>${a?`<span class="wf-list-text">${n.bound(a,t)}</span>`:""}</span>`,d=r==="action"||Array.isArray(e.actions)?`<span class="wf-list-trail">${(Array.isArray(e.actions)&&e.actions.length>0?e.actions:["ellipsis"]).map(w=>`<button class="wf-act wf-act-icon">${n.icon(String(w.icon||w),{size:"sm"})}</button>`).join("")}</span>`:s?`<span class="wf-list-meta">${n.bound(s,t)}</span>`:"",u=e.selected!=null?`<span class="wf-list-lead"><span class="wf-check-mark${e.selected===!0?" wf-check-on":""}"></span></span>`:"";return `<div class="wf-list-row${r==="chat"?` wf-chat-${n.toSafeClass(n.str(e.side)||"start")}`:""}">${u}${l}${p}${d}</div>`}function zf(e,r,t){let n=e.props||{},i=t.str(n.kind)||"plain",a=t.items(n.items,"title"),s=a.length>0?a:Array.from({length:3},()=>({}));return {inner:`${n.refreshable===!0?'<div class="wf-list-refresh">\u21BB</div>':""}${s.map(c=>Nf(c,i,r,t)).join("")}`,className:`wf-list-${t.toSafeClass(i)}${n.divided===!1?"":" wf-list-divided"}`}}sa.exports={tableRenderers:{table:Rf,list:zf},deriveKeyFromLabel:Pf};});var da=R((Zg,fa)=>{"use strict";var Mf=new Set(["bar","vertical","horizontal","line","area","pie","donut","gauge","sparkline","heatmap"]),ve=320,le=120;function Bt(e,r,t=7){let n=Array.isArray(e.props?.data)?e.props.data.map(a=>r.num(r.isObject(a)?a.value:a,null)).filter(a=>a!=null):[];if(n.length>0){let a=Math.max(...n,1);return n.map(s=>s/a)}let i=e.id||"chart";return Array.from({length:t},(a,s)=>.25+r.seeded(i,s)*.7)}function pa(e,r,t){let n=Bt(e,r,t?5:7),i=6;if(t){let s=(le-i*(n.length-1))/n.length;return n.map((l,c)=>`<rect class="wf-chart-bar" x="0" y="${(s+i)*c}" width="${(l*ve).toFixed(1)}" height="${s.toFixed(1)}" />`).join("")}let a=(ve-i*(n.length-1))/n.length;return n.map((s,l)=>{let c=s*le;return `<rect class="wf-chart-bar" x="${((a+i)*l).toFixed(1)}" y="${(le-c).toFixed(1)}" width="${a.toFixed(1)}" height="${c.toFixed(1)}" />`}).join("")}function Df(e){return e.map((r,t)=>`${(t/(e.length-1)*ve).toFixed(1)},${(le-r*le).toFixed(1)}`).join(" ")}function en(e,r,t,n){let i=Math.max(1,Math.min(4,n));return Array.from({length:i},(a,s)=>{let l=Bt({...e,id:`${e.id||"chart"}#${s}`},r,9),c=Df(l);return `${t?`<polygon class="wf-chart-area" points="0,${le} ${c} ${ve},${le}" />`:""}<polyline class="wf-chart-line wf-series-${s}" points="${c}" />`}).join("")}function Ff(e,r,t,n,i){let a=u=>[(e+t*Math.cos((u-90)*(Math.PI/180))).toFixed(2),(r+t*Math.sin((u-90)*(Math.PI/180))).toFixed(2)],[s,l]=a(n),[c,p]=a(i),d=i-n>180?1:0;return `M ${e} ${r} L ${s} ${l} A ${t} ${t} 0 ${d} 1 ${c} ${p} Z`}function ca(e,r,t){let n=Bt(e,r,4),i=n.reduce((u,g)=>u+g,0)||1,a=ve/2,s=le/2,l=Math.min(a,s)-4,c=0,p=n.map((u,g)=>{let w=u/i*360,_=Ff(a,s,l,c,c+w);return c+=w,`<path class="wf-chart-slice wf-series-${g}" d="${_}" />`}).join(""),d=t?`<circle class="wf-chart-hole" cx="${a}" cy="${s}" r="${(l*.55).toFixed(1)}" />`:"";return `${p}${d}`}function Lf(e,r){let t=Math.max(0,Math.min(1,Bt(e,r,1)[0])),n=ve/2,i=le-10,a=Math.min(n,i)-10,s=j=>{let T=Math.PI*(1-j);return [(n+a*Math.cos(T)).toFixed(2),(i-a*Math.sin(T)).toFixed(2)]},[l,c]=s(0),[p,d]=s(1),[u,g]=s(t),w=`<path class="wf-chart-gauge-track" d="M ${l} ${c} A ${a} ${a} 0 0 1 ${p} ${d}" />`,_=t<=0?"":`<path class="wf-chart-gauge-value" d="M ${l} ${c} A ${a} ${a} 0 0 1 ${u} ${g}" />`;return `${w}${_}`}function qf(e,r){let i=ve/12,a=le/5,s=e.id||"chart",l=[];for(let c=0;c<5;c+=1)for(let p=0;p<12;p+=1){let d=Math.round(r.seeded(s,c*12+p)*4);l.push(`<rect class="wf-heat wf-heat-${d}" x="${(p*i).toFixed(1)}" y="${(c*a).toFixed(1)}" width="${(i-2).toFixed(1)}" height="${(a-2).toFixed(1)}" />`);}return l.join("")}function Wf(){return `<line class="wf-chart-axis" x1="0" y1="${le}" x2="${ve}" y2="${le}" /><line class="wf-chart-axis" x1="0" y1="0" x2="0" y2="${le}" />`}function Hf(e,r,t){let n=e.props||{},i=Mf.has(n.chartType)?n.chartType:"bar",a=t.num(n.series,1),s;i==="bar"||i==="vertical"?s=pa(e,t,!1):i==="horizontal"?s=pa(e,t,!0):i==="line"?s=en(e,t,!1,a):i==="area"?s=en(e,t,!0,a):i==="pie"?s=ca(e,t,!1):i==="donut"?s=ca(e,t,!0):i==="gauge"?s=Lf(e,t):i==="heatmap"?s=qf(e,t):s=en(e,t,!1,1);let c=n.axes!==!1&&["bar","vertical","horizontal","line","area"].includes(i)?Wf():"";if(i==="sparkline")return {inner:`<svg class="wf-chart-svg wf-chart-sparkline" viewBox="0 0 ${ve} ${le}" preserveAspectRatio="none" aria-hidden="true">${s}</svg>`,className:"wf-chart-sparkline-wrap"};let p=t.textProp(n,"title","label"),d=p?`<div class="wf-chart-title">${t.bound(p,r)}</div>`:"",u=n.legend===!0?`<div class="wf-chart-legend">${Array.from({length:Math.max(1,Math.min(4,a))},(_,j)=>`<span class="wf-legend-key"><span class="wf-legend-swatch wf-series-${j}"></span>${t.renderSkeleton(5)}</span>`).join("")}</div>`:"",g=t.num(n.height,null),w=g?` style="height:${g}px"`:"";return {inner:`${d}<svg class="wf-chart-svg" viewBox="0 0 ${ve} ${le}" preserveAspectRatio="none" aria-hidden="true"${w}>${c}${s}</svg>${u}`,className:`wf-chart-${t.toSafeClass(i)}`}}fa.exports={chartRenderers:{chart:Hf}};});var ga=R((Qg,ma)=>{"use strict";var Bf=["Mo","Tu","We","Th","Fr","Sa","Su"];function Uf(e,r,t){let n=e.props||{},i=t.str(n.view)||"month",a=t.str(n.date)||"This month",s=`<div class="wf-cal-head"><button class="wf-page-step">\u2039</button><span class="wf-cal-title">${t.bound(a,r)}</span><button class="wf-page-step">\u203A</button></div>`,l=`<div class="wf-cal-row wf-cal-names">${Bf.map(d=>`<span class="wf-cal-name">${d}</span>`).join("")}</div>`;if(i==="day"||i==="week"){let d=i==="day"?1:7,u=Array.from({length:8},(g,w)=>`<div class="wf-cal-slot-row">${Array.from({length:d},(_,j)=>`<span class="wf-cal-slot">${t.seeded(e.id||"cal",w*d+j)>.72?'<span class="wf-cal-event"></span>':""}</span>`).join("")}</div>`).join("");return {inner:`${s}${i==="week"?l:""}<div class="wf-cal-slots" style="--wf-cal-cols:${d}">${u}</div>`,className:`wf-cal-${t.toSafeClass(i)}`}}let c=t.items(n.events,"title"),p=Array.from({length:35},(d,u)=>{let g=u-2,w=g>=1&&g<=31,_=w&&c.length>0&&t.seeded(e.id||"cal",u)>.78?'<span class="wf-cal-event"></span>':"";return `<span class="wf-cal-cell${w?"":" wf-cal-out"}">${w?g:""}${_}</span>`}).join("");return {inner:`${s}${l}<div class="wf-cal-grid">${p}</div>`,className:i==="picker"?"wf-cal-picker":"wf-cal-month"}}function Vf(e,r,t){let n=t.items(e.props?.columns,"title");return {inner:(n.length>0?n:[{title:""},{title:""},{title:""}]).map(s=>{let l=t.items(s.cards,"title"),c=(l.length>0?l:[{},{}]).map(d=>`<div class="wf-kanban-card"><span class="wf-kanban-card-title">${t.str(d.title)?t.bound(d.title,r):t.renderSkeleton(10)}</span>${t.str(d.meta)?`<span class="wf-kanban-card-meta">${t.bound(d.meta,r)}</span>`:""}</div>`).join(""),p=s.count!=null?`<span class="wf-kanban-count">${t.escapeHtml(String(s.count))}</span>`:"";return `<div class="wf-kanban-col" data-wf-frame="surface"><div class="wf-kanban-head">${t.str(s.title)?t.bound(s.title,r):t.renderSkeleton(8)}${p}</div><div class="wf-kanban-cards">${c}</div></div>`}).join("")}}function ua(e,r,t,n){let i=t.str(e.label)||t.str(e.title),a=t.items(e.children),s=a.length>0,l=e.open!==!1,c=s?`<span class="wf-tree-caret">${l?"\u25BE":"\u25B8"}</span>`:'<span class="wf-tree-caret wf-tree-leaf"></span>',p=t.iconSpan(e.icon||(s?"folder":"file"),{size:"sm"}),d=`<div class="wf-tree-row" style="padding-left:${n*16}px">${c}${p}<span class="wf-tree-label">${i?t.bound(i,r):t.renderSkeleton(9)}</span></div>`,u=s&&l?a.map(g=>ua(g,r,t,n+1)).join(""):"";return `${d}${u}`}function Kf(e,r,t){let n=t.items(e.props?.items);return {inner:(n.length>0?n:[{label:"",children:[{label:""}]}]).map(a=>ua(a,r,t,0)).join("")}}function Yf(e,r,t){let n=t.items(e.props?.items,"title");return {inner:(n.length>0?n:[{},{},{}]).map(s=>{let l=s.open===!0,c=t.str(s.title),p=t.str(s.text),d=l?`<div class="wf-accordion-body">${p?t.bound(p,r):t.renderSkeleton("80%")}</div>`:"";return `<div class="wf-accordion-item${l?" wf-accordion-open":""}"><div class="wf-accordion-head"><span class="wf-accordion-title">${c?t.bound(c,r):t.renderSkeleton(12)}</span><span class="wf-accordion-caret">${l?"\u2212":"+"}</span></div>${d}</div>`}).join("")}}ma.exports={structureRenderers:{calendar:Uf,kanban:Vf,tree:Kf,accordion:Yf}};});var ya=R((eh,wa)=>{"use strict";function Gf(e,r,t,n={}){return {inner:t.titleBlock(e.props,r,n),useChildren:!0}}function Xf(e,r,t){return Gf(e,r,t,{titleClass:"wf-section-title"})}function Jf(e,r,t){let n=t.str(e.props?.media),i=n?`<div class="wf-card-media">${t.renderImageElement(r.projectPath,{src:n,alt:e.props?.title||"Media"},r.imageOptions)}</div>`:"",a=t.titleBlock(e.props,r,{titleClass:"wf-card-title"});return {inner:`${i}${a}`,useChildren:!0}}function Ut(e,r,t){return {inner:"",useChildren:!0}}function Zf(e,r,t){let n=t.titleBlock(e.props,r,{titleClass:"wf-form-title"}),i=t.str(e.props?.submit),a=i?`<div class="wf-form-actions"><button class="wf-act wf-button-primary">${t.escapeHtml(i)}</button></div>`:"";return {inner:n,after:a,useChildren:!0,tag:"form"}}function Qf(e,r,t){let n=t.items(e.props?.items,"title"),i=e.props?.arrows===!1?"":'<button class="wf-carousel-arrow wf-carousel-prev">\u2039</button><button class="wf-carousel-arrow wf-carousel-next">\u203A</button>',a=e.props?.dots===!1?"":`<div class="wf-pagination wf-pagination-dots">${Array.from({length:Math.max(3,n.length)},(s,l)=>`<span class="wf-dot${l===0?" wf-dot-on":""}"></span>`).join("")}</div>`;return n.length>0?{inner:`<div class="wf-carousel-track">${n.map(l=>`<div class="wf-slide">${t.str(l.title)?t.bound(l.title,r):t.renderSkeleton(14)}</div>`).join("")}</div>${i}${a}`,after:""}:{inner:"",useChildren:!0,after:`${i}${a}`}}var ha={info:"circle-info",success:"circle-check",warning:"triangle-exclamation",error:"circle-exclamation",neutral:"circle-dot"};function ed(e,r,t){let n=e.props||{},i=t.str(n.variant)||"info",a=t.icon(t.str(n.icon)||ha[i]||ha.info,{size:"lg"}),s=t.str(n.title),l=t.str(n.text),c=`<div class="wf-alert-body">${s?`<div class="wf-alert-title">${t.bound(s,r)}</div>`:""}${l?`<div class="wf-alert-text">${t.bound(l,r)}</div>`:s?"":t.renderSkeleton("70%")}</div>`,p=n.dismissible===!0?'<button class="wf-alert-close">\xD7</button>':"";return {inner:`<span class="wf-alert-glyph">${a}</span>${c}${p}`,className:`wf-alert-${t.toSafeClass(i)}${n.inline===!0?" wf-alert-inline":""}`}}wa.exports={containerRenderers:{section:Xf,card:Jf,stack:Ut,row:Ut,grid:Ut,split:Ut,form:Zf,carousel:Qf,alert:ed}};});var xa=R((th,ba)=>{"use strict";var{textRenderers:td}=Go(),{controlRenderers:rd}=Qo(),{navigationRenderers:nd}=na(),{tableRenderers:id}=la(),{chartRenderers:od}=da(),{structureRenderers:ad}=ga(),{containerRenderers:sd}=ya(),ld={...sd,...td,...rd,...nd,...id,...od,...ad};ba.exports={PRIMITIVE_RENDERERS:ld};});var tn=R((rh,ka)=>{"use strict";var{frameClass:pd}=Ee(),va=new Set(["header","app_bar","sidebar","nav","footer","toolbar","tabbar","aside"]),cd=new Set(["button","segmented","input","textarea","select","checkbox","radio","toggle","choice_group","tags_input"]),fd=new Set(["table","list","tree","accordion","kanban"]);function Vt(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function te(e,r,t){return {frame:e,rule:r,reason:t}}function dd(e){return cd.has(e)?"control":e==="stack"||e==="row"||e==="grid"||e==="split"||e==="form"?"group":"content"}function ud(e,r={}){let t=typeof r.element=="string"?r.element:"",n=Number.isInteger(r.surfaceDepth)&&r.surfaceDepth>0?r.surfaceDepth:0;if(e&&e.surface===!0)return te("surface",1,"explicit:true");if(e&&e.surface===!1)return te("group",1,"explicit:false");if(Vt(e?.wireframeStyle)&&Vt(e.wireframeStyle.border))return te("surface",2,"explicit:style");let i=r.isRegionRoot?null:pd(t);if(i==="S")return te("surface",3,`element:${t}`);if(i==="E")return te("edge",3,`element:${t}`);if(i==="N")return te(dd(t),3,`element:${t}`);if(r.isOverlayRoot===!0)return te("surface",4,"overlay-root");if(r.isOverlayChild===!0&&n>0)return te("group",4,"overlay-chrome");if(r.isRegionRoot===!0){if(r.regionKind==="slot")return te("group",5,"region:slot");let a=typeof r.role=="string"&&r.role.trim()!==""?r.role.trim():null;return a&&!va.has(a)&&a!=="main"&&a!=="content"?te("surface",5,`region:${a}`):a==="main"||a==="content"?te("group",5,`region:${a}`):te("surface",5,a?`region:${a}`:"region:persistent")}if(r.hasPane===!0)return te("surface",6,"pane");if(r.parentDivides===!0)return te("group",7,"divided-child");if(r.parentIsGrid===!0)return te("surface",8,"grid-tile");if(n>0)return fd.has(t)?te("group",9,"nested:self-stroked"):te("group",9,"nested");if(t==="section"||t===""){let a=Vt(e?.layout)?e.layout.type:void 0,s=typeof e?.props?.title=="string"&&e.props.title.trim()!=="";if(a==="row"&&!s)return te("group",10,"row-group");if(r.role==="toolbar")return te("group",10,"role:toolbar")}return te("surface",10,"top-level")}var md={1:"the node sets `surface:` explicitly",2:"the node sets a border in `wireframeStyle`",3:"the element type always renders this way",4:"overlay chrome owns the frame",5:"template region kind and role",6:"the node is a pane",7:"the parent draws separators between its children",8:"the parent is a grid, so children are tiles",9:"already inside a framed container",10:"top level of the page"};function gd(e){return Vt(e)&&(md[e.rule]||e.reason)||""}ka.exports={decideFrame:ud,explainFrame:gd,CONTAINER_ROLES:va};});var Pa=R((nh,_a)=>{"use strict";var{resolveAppearance:hd}=qe(),{skinShellStyle:wd}=wt(),{layoutToCss:rn,layoutItemCss:yd,absoluteChildStyle:bd}=Oe(),{surfaceElevationOverride:xd,wireframeNodeStyleOverrides:vd}=Ze(),{decideFrame:kd}=tn(),{token:Kt,scale:$d}=bt(),{buildNodeDataAttributes:Sd,joinAttrs:Ad,navigationAttrs:_d,sourceAttrs:Pd}=Qe(),{isObject:ie,toSafeClass:nn,paneMetaToStyle:Td,escapeHtml:jd}=We(),{frameClass:Id,resolvePrimitiveName:$a}=Ee(),Cd={stat:(e,r)=>{let t=Kt("stat.minHeight",e,r);return t?`min-height:${t}px`:""},chart:(e,r)=>{let t=Kt("chart.height",e,r);return t?`min-height:${t}px`:""}},Sa={grid:{type:"grid",gapToken:"grid.gap"},row:{type:"row",gapToken:"card.gap",align:"center"},stack:{type:"stack",gapToken:"card.gap"},split:{type:"row",gapToken:"card.gap",align:"stretch"},form:{type:"stack",gapToken:"card.gap"},card:{type:"stack",gapToken:"card.gap"},section:{type:"stack",gapToken:"card.gap"},kanban:{type:"row",gapToken:"card.gap",align:"stretch"},carousel:{type:"row",gapToken:"card.gap",align:"stretch"}};function Ed(e){return Array.isArray(e.children)&&e.children.length>0}function Aa(e,r,t,n){let i=Sa[e],a=ie(r.layout)?r.layout:{};if(!i)return a;let s=ie(r.props)?r.props:{},l={type:i.type,...a};return l.gap==null&&(l.gap=s.gap!=null?s.gap:Kt(i.gapToken,t,n)||16),s.padding!=null&&l.padding==null&&(l.padding=s.padding),s.align!=null&&l.align==null?l.align=s.align:i.align&&l.align==null&&(l.align=i.align),s.justify!=null&&l.justify==null&&(l.justify=s.justify),e==="grid"&&l.columns==null&&s.columns!=null&&(l.columns=s.columns),e==="split"&&s.orientation!=null&&(l.type=s.orientation),e==="form"&&s.columns!=null&&(l.type="grid",l.columns=s.columns),l}var Od=new Set(["heading","text","badge","avatar","icon","button","rating","progress","breadcrumb","pagination","segmented","checkbox","radio","toggle","divider"]),Rd=new Set(["input","select","textarea","tags_input","search"]);function Nd(e,r,t){return t.parentLayoutType!=="row"||(ie(r.size)?r.size:{}).width!=null||ie(r.gridItem)?"":Od.has(e)?"flex:0 0 auto":Rd.has(e)?"flex:1 1 auto;min-width:0;max-width:320px":""}var zd=new Set(["section","card","stack","row","grid","split","form","carousel","table","list","chart","calendar","kanban","tree","accordion","editor","upload","picker","image","empty_state","code","skeleton"]);function Md(e){let r=Array.isArray(e.children)?e.children:[];return r.length<2?!1:r.every(t=>{if(!ie(t)||t.use||t.injectable)return !1;let n=$a(String(t.component||""))||String(t.component||"");return n==="spacer"?!0:ie(t.pane)||ie(t.size)||ie(t.gridItem)?!1:n!==""&&!zd.has(n)})}function Dd(e,r,t,n){let i=[],a=ie(r.props)?r.props:{},s=Nd(e,r,n);if(s&&i.push(s),(ie(r.layout)?r.layout.type:e==="row"?"row":null)==="row"&&a.nowrap!==!0&&(a.wrap===!0||Md(r))&&i.push("flex-wrap:wrap"),e==="grid"&&a.minItemWidth!=null){let d=Number(a.minItemWidth);Number.isFinite(d)&&i.push(`grid-template-columns:repeat(auto-fit,minmax(${d}px,1fr))`);}let c=new Set(["table","list","calendar","accordion","tree","code","carousel","alert","upload","editor","empty_state","stat"]);if(t.frame==="surface"&&!c.has(e)&&(ie(r.layout)?r.layout.padding:a.padding)==null){let u=Kt("card.padding",n.viewport,n.sizing);u&&i.push(`padding:${u}px`);}let p=Cd[e];if(p){let d=p(n.viewport,n.sizing);d&&i.push(d);}return i.join(";")}function Fd(e,r,t){let n=Aa(r,e,t.viewport,t.sizing),i=ie(e.size)?e.size:{},a=t.paneData,s=kd(e,{element:r,surfaceDepth:t.surfaceDepth,parentLayoutType:t.parentLayoutType,parentIsGrid:t.parentIsGrid,parentDivides:t.parentDivides,hasPane:a!=null,isOverlayChild:t.isOverlayChild,role:typeof e.role=="string"?e.role.trim():void 0}),c=Ed(e)&&r!=="app_bar"||ie(e.layout)||Sa[r]!=null?rn(n,i,{defaultGridColumns:t.defaultGridColumns,density:t.density}):rn({type:"none"},i,{defaultGridColumns:t.defaultGridColumns,density:t.density}),p=hd(e,t),d=[yd(ie(e.gridItem)?e.gridItem:{}),bd(e.position,t.parentLayoutType),Td(a),xd(e.elevation,t.rendering),Dd(r,e,s,t),p?wd(e,p,s.frame,t):vd(ie(e.wireframeStyle)?e.wireframeStyle:{},t.pageStyle,t.rendering)].filter(Boolean).join(";"),u=[c,d].filter(Boolean).join(";"),g=n.gap!=null?Number(n.gap):null,w=[`display:flex;flex-direction:column;gap:${Number.isFinite(g)?Math.min(g,16):12}px`,rn({type:"none"},i,{}),d].filter(Boolean).join(";"),_=["wf-node",`wf-${nn(r||"container")}`];s.frame==="surface"?_.push("wf-surface"):s.frame==="group"&&_.push("wf-group"),Array.isArray(e.interaction)&&e.interaction.length>0&&_.push("wf-interactive"),ie(e.selection)&&_.push("wf-selectable"),a&&typeof a.side=="string"&&_.push("wf-pane",`wf-pane-${nn(a.side)}`),typeof e.role=="string"&&e.role.trim()!==""&&_.push(`wf-role-${nn(e.role.trim())}`);let j=[`data-wf-frame="${s.frame}"`];(p?.corner?.style||e.wireframeStyle?.corner?.style||t.pageStyle?.corner?.style)==="pill"&&j.push('data-wf-corner="pill"'),p&&j.push('data-wf-skin-role="'+jd(p.role)+'"'),t.explain===!0&&j.push(`data-wf-why="${s.rule}:${s.reason}"`),t.parentDivides===!0&&j.push('data-wf-edge="after"');let O=Pd(e,t).trim();return O&&j.push(O),{decision:s,layout:n,layoutCss:c,style:u,stackStyle:w,classes:_,attrs:j}}function Ld(e,r,t,n,i,a,s){let l=n?`${t.classes.join(" ")} ${n}`:t.classes.join(" "),c=[s||t.style,i].filter(Boolean).join(";");return `<${e}${Ad(r.id,l,c,t.attrs)}${a}>`}_a.exports={buildShell:Fd,openTag:Ld,elementLayout:Aa,frameClass:Id,resolvePrimitiveName:$a,buildNodeDataAttributes:Sd,navigationAttrs:_d,scale:$d};});var Da=R((ih,Ma)=>{"use strict";var{isObject:an,escapeHtml:sn,escapeAttr:on,renderSkeleton:ln,renderBoundText:Ta,resolveAttributeValue:ja,normalizeChildren:qd,toSafeClass:Ia}=We(),{renderImageElement:Wd,renderSelectOptions:Hd,navigationAttrs:Ca}=Qe(),{scale:Ea,token:Bd}=bt();function Ud(e,...r){let t=r.length>0?r:["text","label"];for(let n of t){let i=e?.[n];if(typeof i=="string"&&i.trim()!=="")return i;if(typeof i=="number")return String(i)}return null}function ke(e){return typeof e=="string"&&e.trim()!==""?e.trim():""}function Vd(e,r=null){let t=Number(e);return Number.isFinite(t)?t:r}function vt(e,r){return Ta(typeof e=="string"?e:String(e??""),r.bindingContext||{})}function Kd(e,r,t=8){let n=typeof e=="string"&&e.trim()!==""?e:null;return n==null?ln(t):vt(n,r)}var Yd={solid:"fa-solid",regular:"fa-regular",brands:"fa-brands"};function Oa(e,r={}){let t=ke(e);if(!t)return "";let n=Yd[ke(r.style)]||"fa-solid",i=ke(r.size),a=i?Ea("icon",i):null,s=i?` fa-${on(i)}`:"",l=a?` style="font-size:${a}px;width:${a}px"`:"",c=sn(t.charAt(0).toUpperCase());return `<i aria-hidden="true" class="wf-icon-glyph ${n} fa-${on(t)}${s}" data-wf-glyph="${c}"${l}></i>`}function Ra(e,r){let t=Oa(e,r);return t?`<span class="wf-ico">${t}</span>`:""}function Na(e,r="label"){return Array.isArray(e)?e.map(t=>t==null?null:typeof t=="string"||typeof t=="number"?{[r]:String(t)}:an(t)?t:null).filter(Boolean):[]}function za(e,r){let t=Na(e);return t.length===0?"":`<div class="wf-actions">${t.map(i=>{let a=ke(i.variant)||"secondary",s=ke(i.label),l=Ra(i.icon),c=s?`${l}${sn(s)}`:l||ln(5),p=ke(i.route),d=p&&an(r.routeTable)&&typeof r.routeTable[p]=="string"?r.routeTable[p]:"",u=`wf-act wf-button-${Ia(a)}${s?"":" wf-act-icon"}`;return d?`<a class="${u}" ${Ca({href:d,routeId:p}).join(" ")}>${c}</a>`:`<button class="${u}">${c}</button>`}).join("")}</div>`}function Gd(e,r,{titleClass:t="wf-block-title",level:n=null}={}){let i=ke(e?.title),a=ke(e?.description),s=za(e?.actions,r);if(!i&&!a&&!s)return "";let l=i?ja(i,r.bindingContext||{},r.stateBindings,"title"):"",c=l?n?`<h${n} class="${t}">${vt(l,r)}</h${n}>`:`<div class="${t}">${vt(l,r)}</div>`:"",p=a?`<div class="wf-block-desc">${vt(a,r)}</div>`:"";return `<header class="wf-block-head">${c||p?`<div class="wf-block-text">${c}${p}</div>`:""}${s}</header>`}function Xd(e,r){let t=2166136261,n=`${e}:${r}`;for(let i=0;i<n.length;i+=1)t^=n.charCodeAt(i),t=Math.imul(t,16777619);return (t>>>0)%1e3/1e3}function Jd(e){let r=ke(e).split(/\s+/).filter(Boolean);return r.length===0?"":r.length===1?r[0].slice(0,2).toUpperCase():(r[0][0]+r[r.length-1][0]).toUpperCase()}var Zd={isObject:an,escapeHtml:sn,escapeAttr:on,renderSkeleton:ln,renderBoundText:Ta,resolveAttributeValue:ja,normalizeChildren:qd,toSafeClass:Ia,renderImageElement:Wd,renderSelectOptions:Hd,navigationAttrs:Ca,textProp:Ud,str:ke,num:Vd,bound:vt,boundOrSkeleton:Kd,icon:Oa,iconSpan:Ra,items:Na,actionButtons:za,titleBlock:Gd,seeded:Xd,initials:Jd,scale:Ea,token:Bd};Ma.exports=Zd;});var Ya=R((oh,Ka)=>{"use strict";var{resolveAppearance:Qd}=qe(),{paintMarkup:Fa}=wt(),{shouldRenderParentSeparators:La}=Oe(),{readLocalImage:eu}=Ze(),{PRIMITIVE_COMPONENTS:tu}=Ar(),{resolvePrimitiveName:ru,getPrimitive:nu}=Ee(),{renderOverlay:iu}=Uo(),{PRIMITIVE_RENDERERS:ou}=xa(),{buildShell:au,openTag:su}=Pa(),rt=Da(),{isObject:me,isBoundSelectionValue:lu,cloneNode:pu,suffixNodeIds:cu,renderCollectionNode:fu,normalizeChildren:du,normalizePane:uu,getPathValue:qa,resolveCollectionItems:Wa,escapeAttr:Ha,nodeComponent:mu}=We(),{buildNodeDataAttributes:Ba,buildNodeClasses:gu,joinAttrs:hu,primaryNavigationTarget:wu,navigationAttrs:pn,renderImageElement:yu,renderSectionTitle:bu,renderSelectOptions:xu}=Qe(),vu=new Set(["tab_bar","bottom_tab_bar","nav","menu","breadcrumb","pagination","stepper","app_bar","page_header","table","list","chart","calendar","kanban","tree","accordion","alert","stat","empty_state","upload","editor"]);function ku(e){return Number.isInteger(e.surfaceDepth)&&e.surfaceDepth>0?e.surfaceDepth:0}function Ua(e,r,t,n){let i=du(e);if(i.length===0)return "";let a=me(t)?t:me(e.layout)?e.layout:{},s=a.type||"stack",l=n?` style="${Ha(n)}"`:"",c=La(a)?` data-wf-divides="${s==="row"?"row":"stack"}"`:"";return `<div class="wf-node-children"${l}${c}>${Va(i,{...r,parentLayoutType:s,parentLayoutIsGrid:s==="grid",parentDivides:La(a)})}</div>`}var $u={buildNodeClasses:gu,buildNodeDataAttributes:Ba,joinAttrs:hu,escapeAttr:Ha,escapeHtml:rt.escapeHtml,renderChildren:(e,r)=>Ua(e,r),renderBoundText:rt.renderBoundText,renderSkeleton:rt.renderSkeleton,getPathValue:qa,resolveCollectionItems:Wa,resolveAttributeValue:rt.resolveAttributeValue,navigationAttrs:pn,renderImageElement:yu,renderSectionTitle:bu,renderSelectOptions:xu,paneMetaToStyle:We().paneMetaToStyle,isObject:me,toSafeClass:rt.toSafeClass};function cn(e,r={}){if(!me(e))return "";let t=String(e.component||""),n=ru(t)||t,i=nu(n)?.defaultVariant;i&&e.props?.variant==null&&(e={...e,props:{...e.props,variant:i}});let a=me(e.props)?e.props:{},s=r.parentLayoutType||"stack",l=uu(e.pane,s),c=n==="table"?null:fu(e,r);if(c)return c.items.map((U,L)=>{let G=pu(c.cloned);if(!me(G))return "";cu(G,String(L));let Y=c.primaryKey,fe=lu(me(U)?U[Y]:void 0)?U[Y]:r.selectionValue;return cn(G,{...r,selectionValue:fe,itemContext:me(U)?U:{},itemVar:c.bindingItemVar,rowIndex:L})}).join(`
`);if(e.kind==="overlay")return iu(e,{...r,surfaceDepth:0},"",$u);let p={surfaceDepth:ku(r),parentLayoutType:s,parentIsGrid:r.parentLayoutIsGrid===!0,parentDivides:r.parentDivides===!0,isOverlayChild:r.isOverlayChild===!0,paneData:l,defaultGridColumns:Number.isInteger(r.defaultGridColumns)?r.defaultGridColumns:void 0,density:r.density,rendering:r.rendering,pageStyle:r.pageStyle,skin:r.skin,viewport:r.viewport,sizing:r.sizing,explain:r.explain===!0,annotateSource:r.annotateSource===!0,rowIndex:r.rowIndex},d=au(e,n,p),u=me(e.stateBindings)?{...e.stateBindings}:{},g=wu(e,r),w={...r,isOverlayChild:!1,surfaceDepth:p.surfaceDepth+(d.decision.frame==="surface"?1:0)},_={bindingContext:{routeId:r.routeId||"",props:a,item:r.itemContext||{},itemVar:r.itemVar||"item"},stateBindings:u,routeTable:me(r.routeTable)?r.routeTable:{},currentRoute:r.routeId||"",projectPath:r.projectPath||"",imageOptions:{assetUrlPrefix:typeof r.assetUrlPrefix=="string"?r.assetUrlPrefix:"",imageResolver:r.imageResolver},parentLayoutType:s,navigationTarget:g,navAttrs:()=>g?` ${pn(g).join(" ")}`:"",link:U=>g?`<a class="wf-inline-link"${g?` ${pn(g).join(" ")}`:""}>${U}</a>`:U,tableRows:(U,L)=>{let G=Wa(U.binding,r);return Array.isArray(G.items)&&G.items.length>0?G.items:Array.isArray(L?.rows)?L.rows:[]},cellValue:(U,L)=>Array.isArray(U)?U[L.index]??null:qa(me(U)?U:{},L.key)},j=tu.has(n)?ou[n]:null,T=j?j(e,_,rt):{inner:"",useChildren:!0},O=typeof T=="string"?{inner:T}:T||{},z=Qd(e,r);z&&(O.inner=Fa(O.inner,e,z,r),O.after=Fa(O.after,e,z,r));let q=O.tag||"div",F=O.useChildren===!0||!j,N=((O.inner||"")!==""||(O.after||"")!=="")&&F&&n!=="app_bar",B=F||!vu.has(n)?Ua(e,w,d.layout,N?d.layoutCss:null):"",V=N?d.stackStyle:null,K=Ba(e,u,r.selectionValue,l);return `${su(q,e,d,O.className,O.style,K,V)}${O.inner||""}${B}${O.after||""}</${q}>`}function Va(e,r={}){return !Array.isArray(e)||e.length===0?"":e.map(t=>cn(t,r)).join(`
`)}Ka.exports={renderNode:cn,renderNodes:Va,readLocalImage:eu,nodeComponent:mu};});var Xa=R((ah,Ga)=>{"use strict";function Su(){return `function paneState(scope, key) {
  if (typeof key !== 'string' || !key.trim()) return undefined;
  var state = scope === 'app' ? WF_APP_STATE : WF_PAGE_STATE;
  return getAtPath(state, key);
}
function paneStateAt(scope, key) {
  var value = paneState(scope, key);
  if (typeof value === 'number' && isFinite(value)) return value;
  if (typeof value === 'string') {
    var parsed = parseFloat(value);
    return isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}
function clampPaneSize(value, minSize, maxSize) {
  if (!isFinite(value)) return value;
  if (isFinite(minSize) && value < minSize) return minSize;
  if (isFinite(maxSize) && value > maxSize) return maxSize;
  return value;
}
function applyPaneState(node, config, setPersistenceMarker) {
  if (!node || !isObj(config)) return;
  var axis = config.axis === 'height' ? 'height' : 'width';
  var stateSet = false;
  var size = undefined;
  if (config.state && isObj(config.state)) {
    var collapsed = paneState(config.state.scope, config.state.collapsedKey);
    var collapsedBoolean = !!(collapsed === true || collapsed === 1 || collapsed === 'true');
    stateSet = true;
    node.setAttribute('data-wf-pane-collapsed', collapsedBoolean ? 'true' : 'false');
    if (collapsedBoolean && isFinite(config.collapsedSize)) {
      size = config.collapsedSize;
    } else if (!collapsedBoolean && config.state.sizeKey) {
      size = paneStateAt(config.state.scope, config.state.sizeKey);
      if (!isFinite(size) && isFinite(config.defaultSize)) {
        size = config.defaultSize;
      }
    }
  }

  if (!stateSet && isFinite(config.defaultSize)) {
    size = config.defaultSize;
  }

  if (config.collapsible === true && !stateSet && isFinite(config.collapsedSize)) {
    node.setAttribute('data-wf-pane-collapsed', 'false');
  }
  if (isFinite(size) && axis === 'width') {
    if (config.state && config.collapsedSize === size) node.style.width = Math.max(0, Math.round(size)) + 'px';
    else node.style.width = clampPaneSize(Math.round(size), config.minSize, config.maxSize) + 'px';
  } else if (isFinite(size) && axis === 'height') {
    if (config.state && config.collapsedSize === size) node.style.height = Math.max(0, Math.round(size)) + 'px';
    else node.style.height = clampPaneSize(Math.round(size), config.minSize, config.maxSize) + 'px';
  }
  if (setPersistenceMarker && isFinite(size)) {
    if (config.state && config.collapsedSize === size) {
      node._wfPanePersistedSize = Math.max(0, Math.round(size));
    } else {
      node._wfPanePersistedSize = clampPaneSize(Math.round(size), config.minSize, config.maxSize);
    }
  }
}
function refreshPanes() {
  if (!WF_PANES.length) return;
  for (var i = 0; i < WF_PANES.length; i++) {
    applyPaneState(WF_PANES[i].node, WF_PANES[i].config, false);
  }
}
function parsePane(node) {
  if (!node) return null;
  var raw = node.getAttribute('data-wf-pane');
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return isObj(parsed) ? parsed : null;
  } catch (_err) {
    return null;
  }
}
function bindPaneResizePersistence(entry) {
  if (!entry || !entry.config || !entry.config.state || !entry.config.state.sizeKey) return;
  if (typeof ResizeObserver === 'undefined') return;
  if (entry._wfPaneObserver) return;
  var axis = entry.config.axis === 'height' ? 'height' : 'width';
  var scope = entry.config.state.scope;
  var key = entry.config.state.sizeKey;
  entry._wfPaneObserver = new ResizeObserver(function (entries) {
    var candidate = entries && entries[0];
    if (!candidate || !candidate.contentRect) return;
    var value = axis === 'height' ? candidate.contentRect.height : candidate.contentRect.width;
    if (!isFinite(value)) return;
    var nextSize = clampPaneSize(Math.round(value), entry.config.minSize, entry.config.maxSize);
    if (entry._wfPanePersistedSize === nextSize) return;
    entry._wfPanePersistedSize = nextSize;
    setState(scope, key, nextSize);
  });
  entry._wfPaneObserver.observe(entry.node);
}
function initPanes() {
  var nodes = document.querySelectorAll('[data-wf-pane]');
  WF_PANES = [];
  for (var i = 0; i < nodes.length; i++) {
    var node = nodes[i];
    var config = parsePane(node);
    if (!isObj(config)) continue;
    WF_PANES.push({ node: node, config: config, _wfPanePersistedSize: undefined });
    bindPaneResizePersistence(WF_PANES[WF_PANES.length - 1]);
    applyPaneState(node, config, true);
  }
}`}Ga.exports={buildPaneRuntimeCode:Su};});var Za=R((sh,Ja)=>{"use strict";function Au(){return `function overlayDismissList(node) {
  if (!node) return [];
  try {
    var d = JSON.parse(node.getAttribute('data-wf-overlay-dismiss') || '[]');
    return Array.isArray(d) ? d : [];
  } catch (_err) { return []; }
}
function overlayType(node) {
  return node && node.getAttribute ? String(node.getAttribute('data-wf-overlay-type') || '') : '';
}
function overlayPlacement(node) {
  return node && node.getAttribute ? String(node.getAttribute('data-wf-overlay-placement') || '') : '';
}
function overlayTriggerNode(node) {
  if (!node || !node.getAttribute) return null;
  var triggerId = String(node.getAttribute('data-wf-overlay-trigger') || '');
  return triggerId ? document.getElementById(triggerId) : null;
}
function isAnchoredOverlayType(type) {
  return type === 'dropdown' || type === 'popover' || type === 'menu' || type === 'tooltip';
}
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function positionAnchoredOverlay(node) {
  if (!node) return;
  var type = overlayType(node);
  if (!isAnchoredOverlayType(type)) return;
  var trigger = overlayTriggerNode(node);
  if (!trigger) return;

  var prevVisibility = node.style.visibility;
  node.style.visibility = 'hidden';
  node.style.left = '0px';
  node.style.top = '0px';
  node.style.right = 'auto';
  node.style.bottom = 'auto';

  var triggerRect = trigger.getBoundingClientRect();
  // Match the trigger's width before measuring, or the clamp below works from a
  // stale width and the popup can still overflow the viewport.
  if (type === 'menu' || type === 'dropdown') {
    node.style.minWidth = Math.max(Math.round(triggerRect.width), 160) + 'px';
  }
  var overlayRect = node.getBoundingClientRect();
  var width = overlayRect.width || 0;
  var height = overlayRect.height || 0;
  var gap = 8;
  var placement = overlayPlacement(node) || 'bottom';
  var left = triggerRect.left;
  var top = triggerRect.bottom + gap;

  if (placement === 'top') {
    top = triggerRect.top - height - gap;
    if (top < gap) top = triggerRect.bottom + gap;
  } else if (placement === 'left') {
    left = triggerRect.left - width - gap;
    top = triggerRect.top;
    if (left < gap) left = triggerRect.right + gap;
  } else if (placement === 'right') {
    left = triggerRect.right + gap;
    top = triggerRect.top;
    if (left + width > window.innerWidth - gap) left = triggerRect.left - width - gap;
  } else if (placement === 'center') {
    left = triggerRect.left + ((triggerRect.width - width) / 2);
    top = triggerRect.top + ((triggerRect.height - height) / 2);
  } else {
    top = triggerRect.bottom + gap;
    left = triggerRect.left;
    if (top + height > window.innerHeight - gap) top = triggerRect.top - height - gap;
  }

  left = clamp(left, gap, Math.max(gap, window.innerWidth - width - gap));
  top = clamp(top, gap, Math.max(gap, window.innerHeight - height - gap));

  node.style.left = Math.round(left) + 'px';
  node.style.top = Math.round(top) + 'px';
  node.style.visibility = prevVisibility || '';
}
function setOverlayVisible(node, show) {
  if (!node) return;
  node.classList.toggle('wf-visible', !!show);
  var backdrop = node.querySelector('.wf-overlay-backdrop');
  if (backdrop) {
    backdrop.style.display = show ? 'block' : 'none';
    backdrop.style.pointerEvents = show ? 'auto' : 'none';
  }
}
function bindOverlayDismiss(node, overlayId, list) {
  if (list.indexOf('backdrop') >= 0) {
    var backdrop = node.querySelector('.wf-overlay-backdrop');
    if (backdrop && !node._wfBackdropHandler) {
      node._wfBackdropHandler = function (event) {
        event.stopPropagation();
        closeOverlay(overlayId);
      };
      backdrop.addEventListener('click', node._wfBackdropHandler);
    }
  }
  if (list.indexOf('escape') >= 0 && !node._wfEscHandler) {
    node._wfEscHandler = function (event) {
      if (event.key === 'Escape') closeOverlay(overlayId);
    };
    document.addEventListener('keydown', node._wfEscHandler);
  }
  if (list.indexOf('outside') >= 0 && !node._wfOutsideHandler) {
    node._wfOutsideHandler = function (event) {
      var trigger = overlayTriggerNode(node);
      var target = event && event.target ? event.target : null;
      if (!target) return;
      if (node.contains(target)) return;
      if (trigger && trigger.contains && trigger.contains(target)) return;
      closeOverlay(overlayId);
    };
    document.addEventListener('mousedown', node._wfOutsideHandler);
  }
  if (isAnchoredOverlayType(overlayType(node)) && !node._wfPositionHandler) {
    node._wfPositionHandler = function () {
      if (node.classList.contains('wf-visible')) positionAnchoredOverlay(node);
    };
    window.addEventListener('resize', node._wfPositionHandler);
    window.addEventListener('scroll', node._wfPositionHandler, true);
  }
}
function unbindOverlayDismiss(node, overlayId) {
  var backdrop = node ? node.querySelector('.wf-overlay-backdrop') : null;
  if (node._wfBackdropHandler && backdrop) {
    backdrop.removeEventListener('click', node._wfBackdropHandler);
    node._wfBackdropHandler = null;
  }
  if (node._wfEscHandler) {
    document.removeEventListener('keydown', node._wfEscHandler);
    node._wfEscHandler = null;
  }
  if (node._wfOutsideHandler) {
    document.removeEventListener('mousedown', node._wfOutsideHandler);
    node._wfOutsideHandler = null;
  }
  if (node._wfPositionHandler) {
    window.removeEventListener('resize', node._wfPositionHandler);
    window.removeEventListener('scroll', node._wfPositionHandler, true);
    node._wfPositionHandler = null;
  }
  if (node._wfDismissTimer) {
    clearTimeout(node._wfDismissTimer);
    node._wfDismissTimer = null;
  }
}
function openOverlay(id) {
  var node = document.getElementById(id);
  if (!node) { console.warn('Missing overlay:', id); return; }
  var dismiss = overlayDismissList(node);
  setOverlayVisible(node, true);
  positionAnchoredOverlay(node);
  if (dismiss.indexOf('timeout') >= 0) {
    node._wfDismissTimer = setTimeout(function () { closeOverlay(id); }, 3000);
  }
  bindOverlayDismiss(node, id, dismiss);
}
function closeOverlay(id) {
  var node = document.getElementById(id);
  if (!node) { console.warn('Missing overlay:', id); return; }
  setOverlayVisible(node, false);
  unbindOverlayDismiss(node, id);
}`}Ja.exports={buildOverlayRuntimeCode:Au};});var Yt=R((lh,Qa)=>{"use strict";var{buildPaneRuntimeCode:_u}=Xa(),{buildOverlayRuntimeCode:Pu}=Za();function fn({routeId:e="",routeTable:r={},appStateDefaults:t={},pageStateDefaults:n={},platform:i="web"}={}){let a=r&&typeof r=="object"&&!Array.isArray(r)?r:{},s=t&&typeof t=="object"&&!Array.isArray(t)?t:{},l=n&&typeof n=="object"&&!Array.isArray(n)?n:{};return {routeId:String(e||"").trim(),routeTable:a,appStateDefaults:s,pageStateDefaults:l,platform:i||"web"}}function Tu(e){return dn(fn(e))}function ju(e){return dn(fn(e))}function Iu(e){let r=fn(e);return r.useWindowContext=!0,dn(r)}function dn({routeId:e="",routeTable:r={},appStateDefaults:t={},pageStateDefaults:n={},platform:i="web",useWindowContext:a=!1}){let s=JSON.stringify({routeId:String(e||"").trim(),routeTable:r,appStateDefaults:t,pageStateDefaults:n,platform:i||"web"});return `(function () {
'use strict';
var WF_RUNTIME_CONTEXT = ${a?'(function () {var raw = typeof window !== "undefined" && window && window.WF_RUNTIME_CONTEXT ? window.WF_RUNTIME_CONTEXT : null;if (!raw || typeof raw !== "object" || Array.isArray(raw)) { return '+s+`; }return {routeId: typeof raw.routeId === 'string' ? String(raw.routeId).trim() : ${JSON.stringify(String(e||"").trim())},routeTable: raw.routeTable && typeof raw.routeTable === 'object' && !Array.isArray(raw.routeTable) ? raw.routeTable : ${JSON.stringify(r)},appStateDefaults: raw.appStateDefaults && typeof raw.appStateDefaults === 'object' && !Array.isArray(raw.appStateDefaults) ? raw.appStateDefaults : ${JSON.stringify(t)},pageStateDefaults: raw.pageStateDefaults && typeof raw.pageStateDefaults === 'object' && !Array.isArray(raw.pageStateDefaults) ? raw.pageStateDefaults : ${JSON.stringify(n)},platform: typeof raw.platform === 'string' ? String(raw.platform) : ${JSON.stringify(i||"web")}};}())`:s};
var WF_ROUTE_ID = String(WF_RUNTIME_CONTEXT.routeId || '');
var WF_ROUTES = (WF_RUNTIME_CONTEXT.routeTable && typeof WF_RUNTIME_CONTEXT.routeTable === 'object' && !Array.isArray(WF_RUNTIME_CONTEXT.routeTable))
  ? WF_RUNTIME_CONTEXT.routeTable
  : {};
var WF_APP_STATE_DEFAULTS = (WF_RUNTIME_CONTEXT.appStateDefaults && typeof WF_RUNTIME_CONTEXT.appStateDefaults === 'object' && !Array.isArray(WF_RUNTIME_CONTEXT.appStateDefaults))
  ? WF_RUNTIME_CONTEXT.appStateDefaults
  : {};
var WF_PAGE_STATE_DEFAULTS = (WF_RUNTIME_CONTEXT.pageStateDefaults && typeof WF_RUNTIME_CONTEXT.pageStateDefaults === 'object' && !Array.isArray(WF_RUNTIME_CONTEXT.pageStateDefaults))
  ? WF_RUNTIME_CONTEXT.pageStateDefaults
  : {};
var WF_PLATFORM = String(WF_RUNTIME_CONTEXT.platform || 'web');
var WF_APP_PREFIX = 'wf_app_';
var WF_PAGE_STATE = {};
var WF_APP_STATE = {};
function safeSessionStorage() {
  try {
    return typeof window !== 'undefined' && window && window.sessionStorage ? window.sessionStorage : null;
  } catch (_err) {
    return null;
  }
}
var WF_SESSION_STORAGE = safeSessionStorage();
var WF_HAS_SESSION = !!WF_SESSION_STORAGE;
var WF_PANES = [];

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function clone(v) { return isObj(v) ? JSON.parse(JSON.stringify(v)) : v; }
function keysOf(v) { return isObj(v) ? Object.keys(v) : []; }
function eachLeaf(obj, visit, prefix) {
  var keys = keysOf(obj).sort();
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var next = prefix ? prefix + '.' + key : key;
    var value = obj[key];
    if (isObj(value)) eachLeaf(value, visit, next);
    else visit(next, value);
  }
}
`+_u()+`
function getAtPath(obj, path) {
  if (!isObj(obj) || typeof path !== 'string' || path === '') return undefined;
  var parts = path.split('.');
  var cursor = obj;
  for (var i = 0; i < parts.length; i++) {
    cursor = cursor && cursor[parts[i]];
    if (cursor === undefined) return undefined;
  }
  return cursor;
}
function setAtPath(obj, path, value) {
  if (!isObj(obj) || typeof path !== 'string' || path === '') return;
  var parts = path.split('.');
  var cursor = obj;
  for (var i = 0; i < parts.length - 1; i++) {
    if (!isObj(cursor[parts[i]])) cursor[parts[i]] = {};
    cursor = cursor[parts[i]];
  }
  cursor[parts[parts.length - 1]] = value;
}
function appStorageKey(path) { return WF_APP_PREFIX + String(path).replace(/[^a-z0-9_]/gi, '_'); }
function storageRead(path, fallback) {
  if (!WF_HAS_SESSION) return fallback;
  try {
    var raw = WF_SESSION_STORAGE.getItem(appStorageKey(path));
    return raw === null ? fallback : JSON.parse(raw);
  } catch (_err) { return fallback; }
}
function storageWrite(path, value) {
  if (!WF_HAS_SESSION) return;
  try { WF_SESSION_STORAGE.setItem(appStorageKey(path), JSON.stringify(value)); } catch (_err) {}
}
function resolveExpr(expr, eventContext, scopeState) {
  if (typeof expr !== 'string') return expr;
  var m = expr.match(/^\\{\\{\\s*(state|appState|route|event|props|item)\\.([a-zA-Z0-9_.]+)\\s*\\}\\}$/);
  if (!m) return expr;
  if (m[1] === 'state') return getAtPath(scopeState || WF_PAGE_STATE, m[2]);
  if (m[1] === 'appState') return getAtPath(WF_APP_STATE, m[2]);
  if (m[1] === 'route' && m[2] === 'id') return WF_ROUTE_ID;
  if (m[1] === 'event' && eventContext) return getAtPath(eventContext, m[2]);
  return undefined;
}
function evalCondition(condition, eventContext) {
  if (!isObj(condition) || typeof condition.type !== 'string') return false;
  if (condition.type === 'state_equals') {
    var eScope = condition.scope === 'app' || condition.scope === 'appState' ? 'appState' : 'state';
    return resolveExpr('{{' + eScope + '.' + condition.key + '}}', eventContext) === condition.equals;
  }
  if (condition.type === 'route_match') return String(condition.routeId || '') === String(WF_ROUTE_ID || '');
  if (condition.type === 'compare') {
    var left = resolveExpr(condition.left, eventContext, WF_PAGE_STATE);
    var right = resolveExpr(condition.right, eventContext, WF_PAGE_STATE);
    var op = condition.op;
    if (op === 'eq') return left === right;
    if (op === 'ne') return left !== right;
    if (left == null || right == null) return false;
    if (op === 'gt') return left > right;
    if (op === 'gte') return left >= right;
    if (op === 'lt') return left < right;
    if (op === 'lte') return left <= right;
    return false;
  }
  if (condition.type === 'and') {
    if (!Array.isArray(condition.conditions) || condition.conditions.length === 0) return false;
    for (var i = 0; i < condition.conditions.length; i++) if (!evalCondition(condition.conditions[i], eventContext)) return false;
    return true;
  }
  if (condition.type === 'or') {
    if (!Array.isArray(condition.conditions) || condition.conditions.length === 0) return false;
    for (var j = 0; j < condition.conditions.length; j++) if (evalCondition(condition.conditions[j], eventContext)) return true;
    return false;
  }
  if (condition.type === 'not') return !evalCondition(condition.condition, eventContext);
  return false;
}
function initState() {
  WF_PAGE_STATE = clone(WF_PAGE_STATE_DEFAULTS || {});
  WF_APP_STATE = clone(WF_APP_STATE_DEFAULTS || {});
  eachLeaf(WF_APP_STATE_DEFAULTS || {}, function(path, value) {
    var stored = storageRead(path);
    if (stored !== undefined) setAtPath(WF_APP_STATE, path, stored);
  }, '');
}
function each(selector, fn) {
  var nodes = document.querySelectorAll(selector);
  for (var i = 0; i < nodes.length; i++) fn(nodes[i], i);
}
function setState(scope, key, value) {
  if (typeof key !== 'string' || !key.trim()) return;
  if (scope === 'app') { setAtPath(WF_APP_STATE, key, value); storageWrite(key, value); }
  else setAtPath(WF_PAGE_STATE, key, value);
  refresh();
}

function selectionValueForNode(node) {
  var raw = node.getAttribute('data-selection-value');
  if (raw == null || raw === '') return node.getAttribute('id') || '';
  try {
    return JSON.parse(raw);
  } catch (_err) {
    return raw;
  }
}

function toggleState(scope, key) {
  var targetScope = scope === 'app' ? 'app' : 'page';
  var current = targetScope === 'app'
    ? getAtPath(WF_APP_STATE, key)
    : getAtPath(WF_PAGE_STATE, key);
  var toggled = !(current === true || current === 1 || current === 'true');
  setState(targetScope, key, toggled);
}
function showToast(message) {
  var t = document.createElement('div');
  t.className = 'wf-runtime-toast';
  t.textContent = String(message);
  document.body.appendChild(t);
  setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3000);
}
function refresh() {
  each('[data-bind]', function (node) {
    var expr = node.getAttribute('data-bind');
    if (expr) node.textContent = String(resolveExpr('{{' + expr + '}}', null, WF_PAGE_STATE) || '');
  });
  each('[data-wf-state-bindings]', function (node) {
    var bindings;
    try { bindings = JSON.parse(node.getAttribute('data-wf-state-bindings') || '{}'); } catch (_err) { return; }
    if (!isObj(bindings)) return;
    var names = Object.keys(bindings);
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var value = resolveExpr(bindings[name], null, WF_PAGE_STATE);
      if (name === 'text' || name === 'label') node.textContent = value == null ? '' : String(value);
      else if (name === 'placeholder') {
        var target = node.querySelector('input,textarea,select');
        if (target) target.setAttribute('placeholder', value == null ? '' : String(value));
      } else if (name === 'checked' || name === 'disabled') {
        var input = node.querySelector('input') || node;
        var bool = !!(value === true || value === 'true');
        if (bool) input.setAttribute(name, '');
        else input.removeAttribute(name);
        input[name] = bool;
      } else if (name === 'visibility') {
        node.style.display = value ? '' : 'none';
      } else if (name.slice(0, 6) === 'style.') {
        node.style[name.slice(6)] = value == null ? '' : String(value);
      } else {
        try { node[name] = value; } catch (_err) {}
      }
    }
  });
  refreshVisibility();
  refreshSelection();
  refreshPanes();
}
function refreshVisibility() {
  each('[data-wf-visibility]', function (node) {
    var raw = node.getAttribute('data-wf-visibility') || '{}';
    try {
      var c = JSON.parse(raw);
      node.style.display = evalCondition(c.condition || c, null) ? '' : 'none';
    } catch (_err) { node.style.display = ''; }
  });
}
`+Pu()+`
function wfNavigate(id) {
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'wf:navigate', routeId: id }, '*');
      return;
    }
  } catch (_err) {}
  var target = WF_ROUTES[id];
  if (!target) { console.warn('Missing target route:', id); return; }
  window.location.href = target;
}
function formValues(formId) {
  var root = document.getElementById(formId);
  if (!root) return null;
  var output = {};
  var fields = root.querySelectorAll('input,textarea,select');
  for (var i = 0; i < fields.length; i++) {
    var field = fields[i];
    var cursor = field;
    var key = null;
    while (cursor && cursor !== root) {
      if (cursor.getAttribute && cursor.getAttribute('id')) { key = cursor.getAttribute('id'); break; }
      cursor = cursor.parentNode;
    }
    if (key) output[key] = field.type === 'checkbox' ? !!field.checked : field.value;
  }
  return output;
}
function eventContext(event) {
  var t = event && event.target ? event.target : null;
  return { value: t && t.value !== undefined ? t.value : '', checked: !!(t && t.checked), targetId: t && t.getAttribute ? t.getAttribute('id') : '' };
}
function runInteraction(interaction, node, event) {
  if (!isObj(interaction) || typeof interaction.type !== 'string') return;
  if (interaction.condition && !evalCondition(interaction.condition, eventContext(event))) return;
  if (interaction.type === 'navigation') {
    if (!interaction.targetRoute) { console.warn('Missing targetRoute'); return; }
    wfNavigate(interaction.targetRoute); return;
  }
  if (interaction.type === 'open_overlay') {
    if (!interaction.targetOverlay) { console.warn('Missing targetOverlay'); return; }
    openOverlay(interaction.targetOverlay); return;
  }
  if (interaction.type === 'close_overlay') {
    if (!interaction.targetOverlay) { console.warn('Missing targetOverlay'); return; }
    closeOverlay(interaction.targetOverlay); return;
  }
  if (interaction.type === 'toggle') {
    toggleState(interaction.scope || 'page', interaction.stateKey); return;
  }
  if (interaction.type === 'set_state') {
    setState(interaction.scope || 'page', interaction.stateKey, resolveExpr(interaction.value, eventContext(event), WF_PAGE_STATE));
    return;
  }
  if (interaction.type === 'submit') {
    if (!interaction.formId) { console.warn('Missing formId'); showToast('Error: submit interaction missing formId'); return; }
    var payload = formValues(interaction.formId);
    if (!payload) { console.warn('Missing form:', interaction.formId); showToast('Error: form not found'); return; }
    showToast('Form submitted: ' + JSON.stringify(payload)); return;
  }
  if (interaction.type === 'action') {
    if (!interaction.actionId) { console.warn('Missing actionId'); showToast('Error: missing actionId'); return; }
    showToast('Action: ' + interaction.actionId + ' triggered');
    return;
  }
  if (interaction.type === 'gesture') {
    showToast('Gesture ' + interaction.gestureType + ' captured');
  }
}
function bindInteractions() {
  each('[data-wf-interactions]', function (node) {
    if (node._wfInteractionBound) return;
    var parsed;
    try { parsed = JSON.parse(node.getAttribute('data-wf-interactions') || '[]'); } catch (_err) { return; }
    if (!Array.isArray(parsed) || parsed.length === 0) return;
    node._wfInteractionBound = true;

    var nonGestures = [];
    var gestures = [];
    for (var i = 0; i < parsed.length; i++) {
      if (parsed[i] && parsed[i].type === 'gesture') gestures.push(parsed[i]);
      else nonGestures.push(parsed[i]);
    }
    node.addEventListener('click', function (event) {
      for (var j = 0; j < nonGestures.length; j++) runInteraction(nonGestures[j], node, event);
    });
    var tagName = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';
    var hasNativeTarget = tagName === 'a' || tagName === 'button' || tagName === 'input' || tagName === 'select' || tagName === 'textarea';
    if (!hasNativeTarget) {
      try {
        hasNativeTarget = !!node.querySelector('a,button,input,select,textarea');
      } catch (_err) {}
    }
    if (!hasNativeTarget) {
      if (node.getAttribute && !node.getAttribute('tabindex')) node.setAttribute('tabindex', '0');
      if (node.getAttribute && !node.getAttribute('role')) node.setAttribute('role', 'button');
      node.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.preventDefault) event.preventDefault();
        for (var k = 0; k < nonGestures.length; k++) runInteraction(nonGestures[k], node, event);
      });
    }
    bindGestures(node, gestures);
  });
}
function bindGestures(node, gestureInteractions) {
  if (WF_PLATFORM !== 'mobile' && WF_PLATFORM !== 'tablet') return;
  if (!gestureInteractions.length) return;
  var start = null, timer = null, pinch = null;
  var lastTap = 0, lastX = 0, lastY = 0;
  function trigger(type, event) {
    node.classList.add('wf-gesture-pulse');
    setTimeout(function () { node.classList.remove('wf-gesture-pulse'); }, 250);
    for (var i = 0; i < gestureInteractions.length; i++) if (gestureInteractions[i].gestureType === type) runInteraction(gestureInteractions[i], node, event);
  }
  node.addEventListener('touchstart', function (event) {
    var t = event.touches[0];
    start = t ? { x: t.clientX, y: t.clientY, time: Date.now() } : null;
    if (event.touches.length === 2) {
      var a = event.touches[0], b = event.touches[1];
      var dx = a.clientX - b.clientX, dy = a.clientY - b.clientY;
      pinch = Math.sqrt(dx * dx + dy * dy);
    }
    timer = setTimeout(function () { timer = null; trigger('long_press', event); }, 500);
  }, { passive: true });
  node.addEventListener('touchmove', function (event) {
    if (!start) return;
    if (event.touches.length === 2 && pinch !== null) {
      var a = event.touches[0], b = event.touches[1];
      var dx = a.clientX - b.clientX, dy = a.clientY - b.clientY;
      var next = Math.sqrt(dx * dx + dy * dy);
      if (Math.abs(next - pinch) > 30) { trigger('pinch', event); pinch = null; }
    }
  }, { passive: true });
  node.addEventListener('touchend', function (event) {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!start || !event.changedTouches.length) return;
    var e = event.changedTouches[0];
    var dx = e.clientX - start.x, dy = e.clientY - start.y;
    var adx = Math.abs(dx), ady = Math.abs(dy);
    if (adx > 50 && adx > ady) trigger(dx < 0 ? 'swipe_left' : 'swipe_right', event);
    else if (ady > 50 && ady >= adx) trigger(dy < 0 ? 'swipe_up' : 'swipe_down', event);
    var now = Date.now();
    if (now - lastTap < 300 && Math.abs(e.clientX - lastX) < 25 && Math.abs(e.clientY - lastY) < 25) trigger('double_tap', event);
    lastTap = now; lastX = e.clientX; lastY = e.clientY;
    start = null; pinch = null;
  }, { passive: true });
  node.addEventListener('touchcancel', function () {
    if (timer) { clearTimeout(timer); timer = null; }
    start = null; pinch = null;
  });
}
function refreshSelection() {
  each('.wf-selectable[data-selection-key]', function (node) {
    var scope = node.getAttribute('data-selection-scope') || 'page';
    var key = node.getAttribute('data-selection-key') || '';
    var exprScope = (scope === 'app' || scope === 'appState') ? 'appState' : 'state';
    var current = resolveExpr('{{' + exprScope + '.' + key + '}}', null, WF_PAGE_STATE);
    var expected = selectionValueForNode(node);
    if (current === expected) node.classList.add('wf-selected');
    else node.classList.remove('wf-selected');
  });
}
function bindSelection() {
  each('.wf-selectable[data-selection-key]', function (node) {
    if (node._wfSelectionBound) return;
    node._wfSelectionBound = true;
    node.addEventListener('click', function () {
      if (node.getAttribute('data-selection-selectable') === 'false') return;
      var scope = node.getAttribute('data-selection-scope') || 'page';
      var key = node.getAttribute('data-selection-key') || '';
      if (key) setState(scope, key, selectionValueForNode(node));
    });
  });
}
// Plain route links (nav items, tabs, breadcrumbs, button links) carry an href
// so a static build works without JavaScript. Route them through wfNavigate as
// well, so an embedded host can swap the page in memory instead of following
// the href to a file that is not there.
function bindRouteLinks() {
  if (!document || typeof document.addEventListener !== 'function') return;
  document.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== document) {
      if (node.getAttribute && node.getAttribute('data-wf-route-target')) {
        if (node.hasAttribute('data-wf-interactions')) return;
        event.preventDefault();
        wfNavigate(node.getAttribute('data-wf-route-target'));
        return;
      }
      node = node.parentNode;
    }
  });
}
function init() {
  initState();
  initPanes();
  refresh();
  bindSelection();
  bindInteractions();
  bindRouteLinks();
}
var _wfInitDone = false;
function safeInit() { if (_wfInitDone) return; _wfInitDone = true; init(); }
safeInit();
window.addEventListener('load', safeInit);
})();`}Qa.exports={buildInteractionRuntime:Tu,buildInteractionRuntimeFromContext:ju,buildInteractionRuntimeFromWindowContext:Iu};});var ts=R((ph,es)=>{"use strict";var Cu=['.wf-icon-glyph.fa-solid{font-family:"Font Awesome 7 Free","Font Awesome 7 Brands"}',"*{box-sizing:border-box}",'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#374151}',":root{--wf-ink:#111827;--wf-ink-2:#374151;--wf-ink-3:#6b7280;--wf-ink-4:#9ca3af;--wf-line:#d1d5db;--wf-line-2:#e5e7eb;--wf-line-strong:#4b5563;--wf-fill:#f3f4f6;--wf-fill-2:#f9fafb;--wf-info:#2f6fd0;--wf-success:#2f8f55;--wf-warning:#c07817;--wf-danger:#c0443c}",".wf-tone-info{--wf-tone:var(--wf-info)}",".wf-tone-success{--wf-tone:var(--wf-success)}",".wf-tone-warning{--wf-tone:var(--wf-warning)}",".wf-tone-danger{--wf-tone:var(--wf-danger)}",".wf-mode-line{background:#ffffff}",".wf-mode-card{background:var(--wf-fill)}",".wf-page{display:flex;flex-direction:column;margin:0 auto;min-width:0}",".wf-mode-card .wf-page{padding:16px;gap:16px}",".wf-body-row{flex:1;display:flex;flex-direction:row;align-items:stretch;min-height:0;min-width:0}",".wf-body-column{flex:1;display:flex;flex-direction:column;min-height:0;min-width:0}",".wf-mode-card .wf-body-row,.wf-mode-card .wf-body-column{gap:16px}",'.wf-root[data-sticky="top"],.wf-node[data-sticky="top"]{position:sticky;top:0;z-index:10;flex-shrink:0}','.wf-root[data-sticky="bottom"],.wf-node[data-sticky="bottom"]{position:sticky;bottom:0;z-index:10;flex-shrink:0}',".wf-root{border:none;margin:0;min-width:0}",".wf-root-slot{flex:1 1 auto;min-width:0}",".wf-root-title{display:none}",".wf-root-body{display:block;min-width:0}",".wf-node-children{display:contents}",".wf-node,.wf-root{background:transparent;border:none;min-width:0}",'.wf-mode-line [data-wf-frame="surface"]{background:transparent;outline:var(--wf-border-width,1px) var(--wf-border-style,dashed) var(--wf-line-strong);outline-offset:-1px;border-radius:var(--wf-surface-radius,0px)}','.wf-mode-card [data-wf-frame="surface"]{background:#ffffff;border:var(--wf-border-width,1px) var(--wf-border-style,solid) var(--wf-line-2);box-shadow:var(--wf-surface-shadow,0 1px 2px rgba(17,24,39,0.06));border-radius:var(--wf-surface-radius,6px)}','[data-wf-frame="group"],[data-wf-frame="content"],[data-wf-frame="control"]{background:transparent;border:none;box-shadow:none;outline:none}','[data-wf-frame="edge"]{background:transparent;border:none;box-shadow:none;outline:none}','.wf-mode-line [data-wf-divides]>[data-wf-edge="after"]{border-bottom:var(--wf-divider-width,1px) var(--wf-divider-style,dashed) var(--wf-divider-color,#4b5563)}','.wf-mode-card [data-wf-divides]>[data-wf-edge="after"]{border-bottom:var(--wf-divider-width,1px) var(--wf-divider-style,solid) var(--wf-divider-color,#e5e7eb)}','[data-wf-divides="row"]>[data-wf-edge="after"]{border-bottom:none}','.wf-mode-line [data-wf-divides="row"]>[data-wf-edge="after"]{border-right:var(--wf-divider-width,1px) var(--wf-divider-style,dashed) var(--wf-divider-color,#4b5563)}','.wf-mode-card [data-wf-divides="row"]>[data-wf-edge="after"]{border-right:var(--wf-divider-width,1px) var(--wf-divider-style,solid) var(--wf-divider-color,#e5e7eb)}',".wf-heading h1,.wf-heading h2,.wf-heading h3,.wf-heading h4,.wf-heading h5,.wf-heading h6{margin:0;color:var(--wf-ink)}",".wf-heading h1{font-size:26px;font-weight:650;line-height:1.2}",".wf-heading h2{font-size:21px;font-weight:620;line-height:1.25}",".wf-heading h3{font-size:17px;font-weight:600;line-height:1.3}",".wf-heading h4{font-size:15px;font-weight:600;line-height:1.35}",".wf-heading h5{font-size:13px;font-weight:600;line-height:1.35}",".wf-heading h6{font-size:12px;font-weight:600;line-height:1.35;text-transform:uppercase;letter-spacing:.04em;color:var(--wf-ink-3)}",".wf-paragraph p{margin:0;font-size:14px;line-height:1.6;color:var(--wf-ink-2);max-width:68ch}",".wf-text{font-size:14px;line-height:1.45;color:var(--wf-ink-2)}",".wf-text-meta,.wf-text-caption{font-size:12px;color:var(--wf-ink-3)}",".wf-text-label{font-size:12px;font-weight:600;color:var(--wf-ink-3);text-transform:uppercase;letter-spacing:.04em}",".wf-text-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}",".wf-inline-link{color:inherit;text-decoration:underline;text-underline-offset:2px}",".wf-interactive{cursor:pointer}",".wf-bar{display:inline-block;height:.85em;min-width:1.5em;border-radius:2px;background:var(--wf-skeleton-bg,var(--wf-line-2));vertical-align:middle}",".wf-mode-line .wf-bar{background:transparent;border:1px dashed var(--wf-line)}",".wf-skeleton{display:flex;align-items:flex-start;gap:10px;min-width:0}",".wf-skeleton-row{display:block;margin-bottom:7px}",".wf-skeleton-row:last-child{margin-bottom:0}",".wf-skeleton-lines{display:block;flex:1 1 auto;min-width:0}",".wf-skeleton-avatar{display:inline-block;width:36px;height:36px;flex:0 0 auto;border-radius:50%;background:var(--wf-line-2)}",".wf-mode-line .wf-skeleton-avatar{background:transparent;border:1px dashed var(--wf-line)}",".wf-ico{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto}",".wf-icon-glyph{display:inline-flex;align-items:center;justify-content:center;color:var(--wf-ink-2);font-size:16px;width:1em;min-width:1em;line-height:1}",'.wf-icon-glyph:not([class*="fa-"]):before,.wf-icon-glyph.fa-solid:not(.fa-classic):before{}',".wf-icon-glyph:empty:not(.fa-solid):not(.fa-regular):not(.fa-brands):after{content:attr(data-wf-glyph);display:inline-flex;align-items:center;justify-content:center;width:1em;height:1em;border:1px solid var(--wf-line);border-radius:2px;font-size:.7em;font-family:system-ui,sans-serif}",".wf-block-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0}",".wf-block-text{min-width:0}",".wf-block-title,.wf-section-title,.wf-card-title,.wf-form-title{margin:0;color:var(--wf-ink);font-size:14px;font-weight:600;line-height:1.3}",".wf-block-desc{margin-top:2px;color:var(--wf-ink-3);font-size:12px;line-height:1.45}",".wf-actions{display:flex;align-items:center;gap:8px;flex:0 0 auto}",".wf-act{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;min-width:var(--wf-control-min,80px);padding:6px 14px;font:inherit;font-size:13px;font-weight:500;line-height:1.2;white-space:nowrap;cursor:pointer}",".wf-act-icon{min-width:32px;padding:6px}",".wf-mode-line .wf-act{background:transparent;border:1px solid var(--wf-line-strong);color:var(--wf-ink);border-radius:0}",".wf-mode-line .wf-button-primary.wf-act{border-width:2px}",".wf-mode-card .wf-act{background:var(--wf-line-2);border:1px solid transparent;color:var(--wf-ink-2);border-radius:var(--wf-corner-radius,6px)}",".wf-mode-card .wf-button-primary.wf-act{background:#1f2937;color:#ffffff}",".wf-mode-card .wf-button-danger.wf-act{background:#1f2937;color:#ffffff}",".wf-mode-card .wf-button-ghost.wf-act{background:transparent;color:var(--wf-ink-2)}",".wf-mode-card .wf-button-link.wf-act{background:transparent;color:var(--wf-ink);text-decoration:underline;min-width:0;padding:0}"].join(`
`);es.exports={baseStyles:Cu};});var ns=R((ch,rs)=>{"use strict";var Eu=[".wf-section,.wf-card,.wf-stack,.wf-row,.wf-grid,.wf-split,.wf-form{min-width:0}",".wf-card-media{margin:-16px -16px 0;overflow:hidden;border-radius:var(--wf-surface-radius,6px) var(--wf-surface-radius,6px) 0 0}",".wf-card-media img{width:100%;display:block;border:none;border-radius:0}",".wf-row>.wf-node-children{display:flex;flex-direction:inherit;gap:inherit;align-items:inherit;justify-content:inherit;flex-wrap:inherit;flex:1 1 auto;min-width:0}",".wf-form-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:4px}",".wf-split>.wf-node-children{display:flex;flex-direction:inherit;gap:inherit;align-items:stretch;flex:1 1 auto;min-width:0}",".wf-split>.wf-node-children>.wf-node:not(.wf-pane){flex:1 1 0;min-width:0}",".wf-carousel{position:relative;padding:0;overflow:hidden}",".wf-carousel-track{display:flex;flex:1 1 auto;gap:12px;padding:14px;min-width:0}",".wf-slide{flex:1 1 0;min-width:140px;min-height:120px;display:flex;align-items:center;justify-content:center;padding:14px;font-size:13px;color:var(--wf-ink-3);background:var(--wf-fill-2);border:1px solid var(--wf-line-2);border-radius:var(--wf-corner-radius,6px)}",".wf-mode-line .wf-slide{background:transparent;border-color:var(--wf-line);border-radius:0}",".wf-carousel-arrow{position:absolute;top:50%;transform:translateY(-50%);width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;font:inherit;font-size:15px;cursor:pointer;background:#ffffff;color:var(--wf-ink-2);border:1px solid var(--wf-line);border-radius:50%}",".wf-carousel-prev{left:8px}",".wf-carousel-next{right:8px}",".wf-carousel .wf-pagination-dots{justify-content:center;margin:0 auto 12px}",".wf-overlay{min-width:0}",".wf-pane-right{margin-left:auto}",".wf-pane-center{flex:1 1 auto;min-width:0}",'.wf-pane[data-wf-pane-collapsed="true"]{overflow:hidden}',".wf-density-compact .wf-table-cell{padding:7px 12px}",".wf-density-compact .wf-list-row{padding:8px 12px;min-height:36px}"].join(`
`);rs.exports={containerStyles:Eu};});var os=R((fh,is)=>{"use strict";var Ou=[".wf-badge{display:inline-flex;width:fit-content;max-width:100%}",".wf-badge-body{display:inline-flex;align-items:center;gap:6px;padding:3px 11px;font-size:11px;font-weight:500;line-height:1.6;color:var(--wf-ink-2);background:var(--wf-fill);border:1px solid transparent;border-radius:10px;white-space:nowrap}",".wf-mode-line .wf-badge-body{background:transparent;border-color:var(--wf-line-strong);border-radius:0}",".wf-badge-outline .wf-badge-body{background:transparent;border-color:var(--wf-line)}",".wf-badge-pill .wf-badge-body{border-radius:10px}",".wf-badge-dot .wf-badge-body{background:transparent;border-color:transparent;padding:2px 0;font-size:12px;color:var(--wf-ink-2)}",".wf-dot-mark{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--wf-tone,var(--wf-ink-3));flex:0 0 auto}",'[class*="wf-tone-"].wf-badge .wf-badge-body{padding:4px 12px;border-radius:11px;border-color:var(--wf-tone);color:var(--wf-tone);background:transparent}','.wf-mode-line [class*="wf-tone-"].wf-badge .wf-badge-body{border-radius:0}',".wf-avatar{display:inline-flex;width:fit-content}",".wf-avatar-chip{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;background:var(--wf-fill);border:1px solid var(--wf-line);color:var(--wf-ink-2);font-weight:600;letter-spacing:.02em}",".wf-mode-line .wf-avatar-chip{background:transparent;border-color:var(--wf-line-strong)}",".wf-avatar-img img{width:100%;height:100%;object-fit:cover;display:block}",".wf-avatar-img{display:inline-block;overflow:hidden;border:1px solid var(--wf-line)}",".wf-avatar-group{display:inline-flex;align-items:center}",".wf-avatar-group .wf-avatar-chip+.wf-avatar-chip{margin-left:-10px}",".wf-avatar-group .wf-avatar-chip{box-shadow:0 0 0 2px #ffffff}",".wf-avatar-more{display:inline-flex;align-items:center;margin-left:6px;font-size:12px;color:var(--wf-ink-3)}",".wf-image{display:block;max-width:100%;min-width:0}",".wf-image img{width:100%;max-width:100%;display:block;border:1px solid var(--wf-line-2);border-radius:var(--wf-surface-radius,6px)}",".wf-mode-line .wf-image img{border-color:var(--wf-line-strong);border-radius:0}",".wf-image-placeholder{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;min-height:120px;padding:16px;text-align:center;color:var(--wf-ink-4);border:1px solid var(--wf-line);border-radius:var(--wf-surface-radius,6px);background:linear-gradient(to top right,transparent calc(50% - .5px),var(--wf-line-2),transparent calc(50% + .5px)),linear-gradient(to top left,transparent calc(50% - .5px),var(--wf-line-2),transparent calc(50% + .5px)),var(--wf-fill-2)}",".wf-mode-line .wf-image-placeholder{border-color:var(--wf-line-strong);border-radius:0;background:linear-gradient(to top right,transparent calc(50% - .5px),var(--wf-line),transparent calc(50% + .5px)),linear-gradient(to top left,transparent calc(50% - .5px),var(--wf-line),transparent calc(50% + .5px))}",".wf-image-placeholder .wf-icon-glyph{font-size:22px;color:var(--wf-ink-4)}",".wf-image-caption{color:var(--wf-ink-2);font-size:12px;max-width:100%;overflow-wrap:anywhere;position:relative;background:var(--wf-fill-2);padding:2px 6px}",".wf-rating{display:inline-flex;align-items:center;gap:1px;color:var(--wf-ink-3);font-size:14px}",".wf-star-on{color:var(--wf-ink)}",".wf-rating-count{margin-left:6px;font-size:12px;color:var(--wf-ink-3)}",".wf-stat{display:flex;flex-direction:column;gap:6px;justify-content:center;min-width:0}",'.wf-stat[data-wf-frame="surface"]{padding:16px}',".wf-stat-head{display:flex;align-items:center;gap:8px;min-width:0}",".wf-stat-label{font-size:12px;font-weight:500;color:var(--wf-ink-3);text-transform:uppercase;letter-spacing:.04em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",".wf-stat-head .wf-icon-glyph{color:var(--wf-ink-4)}",".wf-stat-value{display:flex;align-items:baseline;gap:10px;font-size:24px;font-weight:650;color:var(--wf-ink);line-height:1.15}",".wf-stat-delta{font-size:12px;font-weight:500;color:var(--wf-ink-3);white-space:nowrap}",".wf-stat-spark{width:100%;height:22px;display:block;fill:none;stroke:var(--wf-ink-4);stroke-width:1.5}",".wf-progress{display:flex;flex-direction:column;gap:5px;min-width:0}",".wf-progress-label{font-size:12px;color:var(--wf-ink-3)}",".wf-progress-track{display:block;height:6px;width:100%;border-radius:3px;background:var(--wf-line-2);overflow:hidden}",".wf-mode-line .wf-progress-track{background:transparent;border:1px solid var(--wf-line-strong);border-radius:0}",".wf-progress-fill{display:block;height:100%;background:var(--wf-ink-3)}",".wf-progress-indeterminate{width:35%!important;background:repeating-linear-gradient(45deg,var(--wf-ink-4) 0 6px,transparent 6px 12px)}",".wf-progress-ring{width:40px;height:40px;display:block;fill:none;stroke-width:4}",".wf-ring-track{stroke:var(--wf-line-2)}",".wf-ring-value{stroke:var(--wf-ink-3);transform:rotate(-90deg);transform-origin:center;stroke-linecap:round}",".wf-spinner{display:inline-block;width:16px;height:16px;border-radius:50%;border:2px solid var(--wf-line-2);border-top-color:var(--wf-ink-3);vertical-align:middle}",".wf-spinner-sm{width:12px;height:12px;border-width:2px}",'.wf-code[data-wf-frame="surface"]{padding:0;overflow:hidden}',".wf-code pre{margin:0;padding:12px 14px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.6;color:var(--wf-ink-2);background:var(--wf-fill-2)}",".wf-mode-line .wf-code pre{background:transparent}",".wf-code-lang{display:block;padding:4px 14px;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--wf-ink-4);border-bottom:1px solid var(--wf-line-2)}",".wf-code-inline code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;padding:1px 5px;background:var(--wf-fill);border:1px solid var(--wf-line-2);border-radius:3px}",".wf-divider{display:flex;align-items:center;gap:12px;width:100%;margin:4px 0}",".wf-rule{flex:1 1 auto;height:1px;background:var(--wf-line)}",".wf-mode-line .wf-rule{background:transparent;border-top:1px dashed var(--wf-line-strong)}",".wf-divider-label{font-size:11px;color:var(--wf-ink-4);text-transform:uppercase;letter-spacing:.06em;flex:0 0 auto}",".wf-divider-vertical{flex-direction:column;width:auto;align-self:stretch;margin:0 4px}",".wf-divider-vertical .wf-rule{width:1px;height:auto;flex:1 1 auto}",".wf-spacer{flex:0 0 auto}",".wf-empty_state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:40px 24px;text-align:center;min-height:180px}",".wf-empty-glyph .wf-icon-glyph{font-size:28px;color:var(--wf-ink-4)}",".wf-empty-title{font-size:15px;font-weight:600;color:var(--wf-ink)}",".wf-empty-text{margin:0;font-size:13px;color:var(--wf-ink-3);max-width:46ch;line-height:1.5}",".wf-empty_state .wf-act{margin-top:4px}",".wf-alert{display:flex;align-items:flex-start;gap:12px;padding:12px 14px}",'.wf-mode-card .wf-alert[data-wf-frame="surface"]{background:var(--wf-fill-2);box-shadow:none;border-left-width:3px}','.wf-mode-line .wf-alert[data-wf-frame="surface"]{outline-style:solid;outline-width:1px}','.wf-alert[data-wf-frame="surface"]{border-left-color:var(--wf-tone,var(--wf-ink-3))}',".wf-alert-info{--wf-tone:var(--wf-info)}",".wf-alert-success{--wf-tone:var(--wf-success)}",".wf-alert-warning{--wf-tone:var(--wf-warning)}",".wf-alert-error{--wf-tone:var(--wf-danger)}",'.wf-alert-error[data-wf-frame="surface"],.wf-alert-warning[data-wf-frame="surface"]{border-left-width:4px}','.wf-mode-line .wf-alert[data-wf-frame="surface"]{border-left:3px solid var(--wf-tone,var(--wf-line-strong))}',".wf-alert-glyph .wf-icon-glyph{font-size:17px;color:var(--wf-ink-2)}",".wf-alert-body{flex:1 1 auto;min-width:0}",".wf-alert-title{font-size:13px;font-weight:600;color:var(--wf-ink);line-height:1.4}",".wf-alert-text{font-size:12px;color:var(--wf-ink-2);line-height:1.5}",".wf-alert-close{background:none;border:none;font-size:16px;color:var(--wf-ink-4);cursor:pointer;line-height:1;padding:0 2px}",".wf-alert-inline{padding:8px 10px}"].join(`
`);is.exports={contentStyles:Ou};});var ss=R((dh,as)=>{"use strict";var Ru=[".wf-button{width:fit-content;max-width:100%}",".wf-button button,.wf-button .wf-button-link{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:var(--wf-control-h,36px);min-width:88px;padding:7px 16px;font:inherit;font-size:13px;font-weight:500;line-height:1.2;white-space:nowrap;cursor:pointer;text-decoration:none}",".wf-button-sm button,.wf-button-sm .wf-button-link{min-height:32px;min-width:64px;padding:5px 12px;font-size:12px}",".wf-button-lg button,.wf-button-lg .wf-button-link{min-height:44px;min-width:104px;padding:10px 20px;font-size:14px}",".wf-button.wf-button-icon button,.wf-button.wf-button-icon .wf-button-link{min-width:var(--wf-control-h,36px);padding:0 8px}",".wf-button.wf-button-fab button,.wf-button.wf-button-fab .wf-button-link{width:52px;height:52px;min-width:52px;border-radius:50%;padding:0}",".wf-button-disabled{opacity:.5}",".wf-mode-line .wf-button button,.wf-mode-line .wf-button .wf-button-link{background:transparent;border:1px solid var(--wf-line-strong);color:var(--wf-ink);border-radius:0}",".wf-mode-line .wf-button-primary button,.wf-mode-line .wf-button-primary .wf-button-link{border-width:2px}",".wf-mode-line .wf-button-link button,.wf-mode-line .wf-button-link .wf-button-link{border:none;text-decoration:underline;min-width:0;padding:0}",".wf-mode-card .wf-button button,.wf-mode-card .wf-button .wf-button-link{background:var(--wf-line-2);border:1px solid transparent;color:var(--wf-ink-2);border-radius:var(--wf-corner-radius,6px)}",".wf-mode-card .wf-button-primary button,.wf-mode-card .wf-button-primary .wf-button-link{background:#1f2937;color:#ffffff}",".wf-button-danger{--wf-tone:var(--wf-danger)}",".wf-mode-card .wf-button-danger button,.wf-mode-card .wf-button-danger .wf-button-link{background:#ffffff;color:var(--wf-tone);border-color:var(--wf-tone);border-width:1px}",".wf-mode-line .wf-button-danger button,.wf-mode-line .wf-button-danger .wf-button-link{color:var(--wf-tone);border-color:var(--wf-tone)}",".wf-mode-card .wf-button-ghost button,.wf-mode-card .wf-button-ghost .wf-button-link{background:transparent;color:var(--wf-ink-2)}",".wf-mode-card .wf-button-link button,.wf-mode-card .wf-button-link .wf-button-link{background:transparent;color:var(--wf-ink);text-decoration:underline;min-width:0;padding:0}",".wf-button button .wf-icon-glyph,.wf-button .wf-button-link .wf-icon-glyph{color:inherit}",".wf-segmented{display:inline-flex;align-items:stretch;width:fit-content;border-radius:var(--wf-corner-radius,6px);overflow:hidden}",".wf-mode-line .wf-segmented{border:1px solid var(--wf-line-strong);border-radius:0}",".wf-mode-card .wf-segmented{border:1px solid var(--wf-line);background:var(--wf-fill-2)}",".wf-segment{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:6px 14px;font:inherit;font-size:13px;background:transparent;border:none;cursor:pointer;color:var(--wf-ink-3);white-space:nowrap}",".wf-segment+.wf-segment{border-left:1px solid var(--wf-line)}",".wf-mode-line .wf-segment+.wf-segment{border-left-color:var(--wf-line-strong)}",".wf-segment-on{background:#ffffff;color:var(--wf-ink);font-weight:600}",".wf-mode-line .wf-segment-on{background:var(--wf-fill)}",".wf-segmented-lg .wf-segment{min-height:40px}",".wf-field{width:100%;min-width:0}",".wf-field-label{display:block;margin:0 0 5px;color:var(--wf-ink-2);font-size:12px;font-weight:500;line-height:1.3}",".wf-req{color:var(--wf-ink-3);margin-left:2px}",".wf-field-help{display:block;margin-top:4px;font-size:11px;color:var(--wf-ink-3);line-height:1.4}",".wf-field-error{display:block;margin-top:4px;font-size:11px;color:var(--wf-danger);font-weight:500;line-height:1.4}",'.wf-field-error:before{content:"! ";font-weight:700}',".wf-field-count{display:block;margin-top:4px;font-size:11px;color:var(--wf-ink-4);text-align:right}",".wf-control{display:flex;align-items:center;gap:0;width:100%;min-width:0;overflow:hidden}",".wf-control input,.wf-control select,.wf-textarea textarea{flex:1 1 auto;width:100%;min-width:0;font:inherit;font-size:13px;color:var(--wf-ink);background:transparent;border:none;outline:none;padding:0 12px;min-height:var(--wf-control-h,36px)}",".wf-textarea textarea{padding:10px 12px;min-height:72px;resize:vertical;line-height:1.5;display:block}",".wf-control input::placeholder,.wf-textarea textarea::placeholder{color:var(--wf-ink-4)}",".wf-affix{display:inline-flex;align-items:center;justify-content:center;padding:0 10px;color:var(--wf-ink-4);font-size:12px;flex:0 0 auto}",".wf-affix-start+input,.wf-affix-start+select{padding-left:0}",".wf-mode-line .wf-control,.wf-mode-line .wf-textarea textarea{border:1px solid var(--wf-line-strong);background:transparent;border-radius:0}",".wf-mode-card .wf-control,.wf-mode-card .wf-textarea textarea{border:1px solid var(--wf-line);background:#ffffff;border-radius:var(--wf-corner-radius,6px)}",".wf-field-invalid{--wf-tone:var(--wf-danger)}",".wf-field-invalid .wf-control,.wf-field-invalid textarea{border-color:var(--wf-tone);border-width:2px}",".wf-select-searchable .wf-control select{padding-left:0}",".wf-control-center{position:relative}",".wf-control-center input{padding-inline-start:36px}",".wf-affix-center{position:absolute;inset:0;gap:6px;pointer-events:none;justify-content:center}",".wf-input-placeholder{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:calc(100% - 44px)}",".wf-control-center:not(:focus-within):has(input:placeholder-shown) input::placeholder{color:transparent}",".wf-control-center:focus-within .wf-affix-center,.wf-control-center:not(:has(input:placeholder-shown)) .wf-affix-center{inset-inline-start:0;inset-inline-end:auto}",".wf-control-center:focus-within .wf-input-placeholder,.wf-control-center:not(:has(input:placeholder-shown)) .wf-input-placeholder{display:none}",".wf-otp{display:flex;gap:8px}",".wf-otp-box{width:38px;height:44px;border:1px solid var(--wf-line);border-radius:var(--wf-corner-radius,6px);background:#ffffff}",".wf-mode-line .wf-otp-box{border-color:var(--wf-line-strong);border-radius:0;background:transparent}",".wf-range{position:relative;display:block;padding:14px 0 6px}",".wf-range-track{display:block;height:4px;border-radius:2px;background:var(--wf-line-2)}",".wf-range-fill{display:block;height:100%;border-radius:2px;background:var(--wf-ink-3)}",".wf-range-thumb{position:absolute;top:9px;width:16px;height:16px;margin-left:-8px;border-radius:50%;background:#ffffff;border:1px solid var(--wf-ink-3)}",".wf-color{display:flex;align-items:center;gap:0;border:1px solid var(--wf-line);border-radius:var(--wf-corner-radius,6px);overflow:hidden;background:#ffffff}",".wf-mode-line .wf-color{border-color:var(--wf-line-strong);border-radius:0;background:transparent}",".wf-color-swatch{width:36px;height:34px;flex:0 0 auto;background:repeating-conic-gradient(var(--wf-line-2) 0 25%,#ffffff 0 50%) 0 0/12px 12px}",".wf-color input{border:none;outline:none;font:inherit;font-size:13px;padding:0 10px;min-height:34px;background:transparent;width:100%}",".wf-choice{display:inline-flex;align-items:flex-start;gap:9px;cursor:pointer;min-height:22px}",".wf-choice-text{display:inline-flex;flex-direction:column;gap:1px;min-width:0}",".wf-choice-label{font-size:13px;color:var(--wf-ink-2);line-height:1.4}",".wf-choice-desc{font-size:11px;color:var(--wf-ink-3);line-height:1.4}",".wf-choice-disabled{opacity:.5}",".wf-choice-list{display:flex;flex-direction:column;gap:9px}",".wf-choice-inline{flex-direction:row;flex-wrap:wrap;gap:16px}",".wf-check-mark{display:inline-block;width:16px;height:16px;flex:0 0 auto;margin-top:2px;border:1px solid var(--wf-ink-3);border-radius:3px;background:#ffffff;position:relative}",".wf-radio-mark{display:inline-block;width:16px;height:16px;flex:0 0 auto;margin-top:2px;border:1px solid var(--wf-ink-3);border-radius:50%;background:#ffffff;position:relative}",".wf-choice-on .wf-check-mark,.wf-check-on{background:var(--wf-ink);border-color:var(--wf-ink)}",'.wf-choice-on .wf-check-mark:after,.wf-check-on:after{content:"";position:absolute;left:5px;top:1px;width:4px;height:9px;border:solid #ffffff;border-width:0 2px 2px 0;transform:rotate(45deg)}','.wf-choice-on .wf-radio-mark:after{content:"";position:absolute;left:3px;top:3px;width:8px;height:8px;border-radius:50%;background:var(--wf-ink)}',".wf-toggle-track{display:inline-block;width:36px;height:20px;flex:0 0 auto;margin-top:1px;position:relative;border:1px solid var(--wf-ink-3);border-radius:10px;background:var(--wf-line-2)}",".wf-mode-line .wf-toggle-track{background:transparent;border-color:var(--wf-line-strong)}",".wf-toggle-thumb{position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:#ffffff;border:1px solid var(--wf-line)}",".wf-toggle-on{background:var(--wf-ink);border-color:var(--wf-ink)}",".wf-toggle-on .wf-toggle-thumb{left:auto;right:2px;border-color:var(--wf-ink)}",".wf-tags{flex-wrap:wrap;gap:6px;padding:6px 8px;min-height:var(--wf-control-h,36px)}",".wf-tags input{min-height:22px;padding:0 2px;flex:1 1 80px}",".wf-tag{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;font-size:12px;color:var(--wf-ink-2);background:var(--wf-fill);border:1px solid var(--wf-line);border-radius:10px}",".wf-mode-line .wf-tag{background:transparent;border-color:var(--wf-line-strong);border-radius:0}",".wf-tag-x{color:var(--wf-ink-4)}",".wf-upload{display:flex;flex-direction:column;align-items:center;gap:6px;padding:24px;text-align:center}",'.wf-mode-line .wf-upload[data-wf-frame="surface"]{outline-style:dashed}','.wf-mode-card .wf-upload[data-wf-frame="surface"]{border-style:dashed;border-color:var(--wf-line);box-shadow:none;background:var(--wf-fill-2)}',".wf-upload-glyph .wf-icon-glyph{font-size:24px;color:var(--wf-ink-4)}",".wf-upload-label{font-size:13px;font-weight:500;color:var(--wf-ink-2)}",".wf-upload-hint{font-size:11px;color:var(--wf-ink-4)}",".wf-upload-files{display:flex;flex-direction:column;gap:4px;margin-top:8px;width:100%}",".wf-upload-file{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--wf-ink-2)}",".wf-upload-button{display:flex;align-items:center;gap:8px}",".wf-numstepper{display:inline-flex;align-items:center;overflow:hidden;border:1px solid var(--wf-line);border-radius:var(--wf-corner-radius,6px);background:#ffffff;width:fit-content}",".wf-mode-line .wf-numstepper{border-color:var(--wf-line-strong);border-radius:0;background:transparent}",".wf-numstepper-btn{min-width:36px;min-height:var(--wf-control-h,36px);font:inherit;font-size:15px;background:var(--wf-fill-2);border:none;color:var(--wf-ink-2);cursor:pointer}",".wf-numstepper-value{min-width:48px;padding:0 10px;text-align:center;font-size:13px;color:var(--wf-ink)}",".wf-picker{padding:0}",".wf-picker-wheel{position:relative;display:flex;flex-direction:column;align-items:center;padding:6px 0;overflow:hidden;-webkit-mask-image:linear-gradient(transparent,#000 28%,#000 72%,transparent)}",".wf-picker-row{display:block;padding:5px 0;font-size:14px;color:var(--wf-ink-4);line-height:1.5}",".wf-picker-on{color:var(--wf-ink);font-weight:600;font-size:16px}",".wf-picker-window{position:absolute;left:8px;right:8px;top:50%;height:32px;margin-top:-16px;border-top:1px solid var(--wf-line);border-bottom:1px solid var(--wf-line);pointer-events:none}",".wf-editor-toolbar{display:flex;align-items:center;gap:2px;padding:6px 8px;border-bottom:1px solid var(--wf-line-2)}",".wf-mode-line .wf-editor-toolbar{border-bottom-color:var(--wf-line-strong)}",".wf-editor-tool{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;color:var(--wf-ink-3)}",".wf-editor-body{padding:12px}"].join(`
`);as.exports={controlStyles:Ru};});var ps=R((uh,ls)=>{"use strict";var Nu=[".wf-tab_bar{display:flex;align-items:stretch;gap:0;min-width:0;overflow:hidden}",'.wf-tab_bar[data-wf-frame="edge"]{border-bottom:1px solid var(--wf-line-2)}','.wf-mode-line .wf-tab_bar[data-wf-frame="edge"]{border-bottom-color:var(--wf-line-strong)}',".wf-tab{display:inline-flex;align-items:center;gap:7px;padding:10px 16px;font-size:13px;font-weight:500;color:var(--wf-ink-3);white-space:nowrap;text-decoration:none;border-bottom:2px solid transparent;margin-bottom:-1px}",".wf-tab-on{color:var(--wf-ink);border-bottom-color:var(--wf-ink)}",".wf-tab-badge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;font-size:10px;border-radius:9px;background:var(--wf-line-2);color:var(--wf-ink-2)}",".wf-tabs-pill{border-bottom:none;gap:4px;padding:3px;background:var(--wf-fill);border-radius:var(--wf-corner-radius,8px);width:fit-content}",".wf-tabs-pill .wf-tab{border-bottom:none;margin-bottom:0;border-radius:var(--wf-corner-radius,6px);padding:7px 14px}",".wf-tabs-pill .wf-tab-on{background:#ffffff;box-shadow:0 1px 2px rgba(17,24,39,.08)}",".wf-tabs-enclosed .wf-tab{border:1px solid transparent;border-bottom:none;border-radius:6px 6px 0 0;margin-bottom:-1px}",".wf-tabs-enclosed .wf-tab-on{border-color:var(--wf-line-2);background:#ffffff}",".wf-tab_bar .wf-node-children{display:flex;flex:1 1 auto;min-width:0}",".wf-bottom_tab_bar{display:flex;align-items:stretch;min-width:0;margin-top:auto}",'.wf-bottom_tab_bar[data-wf-frame="edge"]{border-top:1px solid var(--wf-line-2)}','.wf-mode-line .wf-bottom_tab_bar[data-wf-frame="edge"]{border-top-color:var(--wf-line-strong)}',".wf-btab{display:flex;flex:1 1 0;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:var(--wf-tabbar-h,56px);padding:6px 4px;font-size:10px;color:var(--wf-ink-4);text-decoration:none}",".wf-btab .wf-icon-glyph{font-size:18px}",".wf-btab-on{color:var(--wf-ink)}",".wf-bottom_tab_bar .wf-node-children{display:flex;flex:1 1 auto;min-width:0}",".wf-bottom_tab_bar .wf-node-children>*{flex:1 1 0;min-width:0}",".wf-breadcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px;min-width:0}",".wf-crumb{color:var(--wf-ink-3);text-decoration:none;white-space:nowrap}",".wf-crumb-current{color:var(--wf-ink);font-weight:500}",".wf-crumb-sep{color:var(--wf-ink-4)}",".wf-pagination{display:flex;align-items:center;gap:4px;width:fit-content}",".wf-pagenum,.wf-page-step{display:inline-flex;align-items:center;justify-content:center;min-width:32px;height:32px;padding:0 8px;font:inherit;font-size:12px;color:var(--wf-ink-2);background:transparent;cursor:pointer;border:1px solid var(--wf-line-2);border-radius:var(--wf-corner-radius,6px)}",".wf-mode-line .wf-pagenum,.wf-mode-line .wf-page-step{border-color:var(--wf-line-strong);border-radius:0}",".wf-pagenum-on{background:var(--wf-ink);color:#ffffff;border-color:var(--wf-ink);font-weight:600}",".wf-page-gap{display:inline-flex;align-items:center;padding:0 4px;color:var(--wf-ink-4)}",".wf-page-label{font-size:12px;color:var(--wf-ink-3);padding:0 8px}",".wf-pagination-dots{gap:7px}",".wf-dot{width:7px;height:7px;border-radius:50%;background:var(--wf-line)}",".wf-dot-on{background:var(--wf-ink-2);width:20px;border-radius:4px}",".wf-stepper{display:flex;align-items:flex-start;min-width:0}",".wf-stepper-row{flex-direction:row}",".wf-stepper-stack{flex-direction:column;gap:4px}",".wf-step{display:flex;align-items:center;gap:9px;flex:1 1 0;min-width:0;position:relative}",".wf-stepper-stack .wf-step{flex:0 0 auto;width:100%;padding-bottom:16px}",".wf-step-marker{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:0 0 auto;border-radius:50%;border:1px solid var(--wf-line);font-size:12px;font-weight:600;color:var(--wf-ink-3);background:#ffffff}",".wf-step-on .wf-step-marker{border-color:var(--wf-ink);border-width:2px;color:var(--wf-ink)}",".wf-step-done .wf-step-marker{background:var(--wf-ink);border-color:var(--wf-ink);color:#ffffff}",".wf-step-label{font-size:12px;color:var(--wf-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",".wf-step-on .wf-step-label,.wf-step-done .wf-step-label{color:var(--wf-ink);font-weight:500}",".wf-step-line{flex:1 1 auto;height:1px;min-width:16px;background:var(--wf-line);margin:0 4px}",".wf-stepper-stack .wf-step-line{position:absolute;left:13px;top:30px;width:1px;height:16px;flex:none;margin:0}",".wf-nav{display:flex;flex-direction:column;gap:2px;min-width:0}",".wf-nav-group{padding:14px 10px 5px;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:var(--wf-ink-4)}",".wf-nav-item{display:flex;align-items:center;gap:10px;padding:8px 10px;min-height:36px;font-size:13px;color:var(--wf-ink-2);text-decoration:none;border-radius:var(--wf-corner-radius,6px);min-width:0}",".wf-mode-line .wf-nav-item{border-radius:0}",".wf-nav-item .wf-icon-glyph{color:var(--wf-ink-4);width:18px;min-width:18px}",".wf-nav-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",".wf-nav-on{background:var(--wf-fill);color:var(--wf-ink);font-weight:600}",".wf-mode-line .wf-nav-on{background:transparent;outline:1px dashed var(--wf-line-strong);outline-offset:-1px}",".wf-nav-on .wf-icon-glyph{color:var(--wf-ink)}",".wf-nav-badge{display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:19px;padding:0 6px;font-size:10px;border-radius:10px;background:var(--wf-line-2);color:var(--wf-ink-2);flex:0 0 auto}",".wf-nav-children{display:flex;flex-direction:column;gap:2px}",".wf-nav-child{padding-left:38px;font-size:12.5px}",".wf-nav-collapsed .wf-nav-label,.wf-nav-collapsed .wf-nav-badge,.wf-nav-collapsed .wf-nav-group{display:none}",".wf-nav-collapsed .wf-nav-item{justify-content:center;padding:8px}",".wf-menu{display:flex;flex-direction:column;gap:1px;min-width:180px}",".wf-menu-item{display:flex;align-items:center;gap:10px;padding:7px 12px;font-size:13px;color:var(--wf-ink-2);text-decoration:none;border-radius:4px;min-width:0}",".wf-menu-label{flex:1 1 auto;min-width:0;white-space:nowrap}",".wf-menu-shortcut{font-size:11px;color:var(--wf-ink-4);flex:0 0 auto}",".wf-menu-danger{color:var(--wf-danger);font-weight:500}",".wf-menu-sep{height:1px;background:var(--wf-line-2);margin:4px 0}",".wf-menu-item .wf-icon-glyph{color:var(--wf-ink-4);width:16px;min-width:16px;font-size:13px}",".wf-app_bar{display:flex;align-items:center;gap:12px;padding:0 12px;min-height:var(--wf-header-h,56px);min-width:0}",'.wf-app_bar[data-wf-frame="edge"]{border-bottom:1px solid var(--wf-line-2)}',".wf-app_bar[data-sticky]{background:var(--wf-fill-2)}",'.wf-mode-line .wf-app_bar[data-wf-frame="edge"]{border-bottom-color:var(--wf-line-strong)}',".wf-appbar-leading .wf-icon-glyph{font-size:18px;color:var(--wf-ink-2)}",".wf-appbar-title{display:flex;flex-direction:column;flex:1 1 auto;min-width:0;font-size:15px;font-weight:600;color:var(--wf-ink)}",".wf-appbar-sub{font-size:11px;font-weight:400;color:var(--wf-ink-3)}",".wf-appbar-actions{display:flex;align-items:center;gap:14px;flex:0 0 auto}",".wf-appbar-action .wf-icon-glyph{font-size:17px;color:var(--wf-ink-2)}",".wf-action_sheet{display:flex;flex-direction:column;gap:8px;min-width:0}",".wf-sheet-group{display:flex;flex-direction:column;border-radius:12px;overflow:hidden;background:#ffffff}",".wf-mode-line .wf-sheet-group{background:transparent;border:1px solid var(--wf-line-strong);border-radius:0}",".wf-sheet-title{padding:11px 16px;font-size:12px;color:var(--wf-ink-3);text-align:center;border-bottom:1px solid var(--wf-line-2)}",".wf-sheet-row{display:flex;align-items:center;justify-content:center;gap:8px;min-height:50px;padding:0 16px;font:inherit;font-size:15px;color:var(--wf-ink);background:transparent;border:none;cursor:pointer}",".wf-sheet-row+.wf-sheet-row{border-top:1px solid var(--wf-line-2)}",".wf-sheet-danger{color:var(--wf-danger);font-weight:600}",".wf-sheet-cancel{border-radius:12px;background:#ffffff;font-weight:600;border-top:none}",".wf-mode-line .wf-sheet-cancel{background:transparent;border:1px solid var(--wf-line-strong);border-radius:0}",".wf-page_header{display:flex;flex-direction:column;gap:10px;min-width:0}",".wf-ph-main{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;min-width:0}",".wf-ph-text{min-width:0;flex:1 1 240px}",".wf-ph-title{margin:0;font-size:22px;font-weight:650;line-height:1.2;color:var(--wf-ink)}",".wf-ph-sub{margin:4px 0 0;font-size:13px;color:var(--wf-ink-3);line-height:1.5}",".wf-ph-crumbs{margin-bottom:-2px}",".wf-ph-tabs{margin-top:2px}"].join(`
`);ls.exports={navigationStyles:Nu};});var fs=R((mh,cs)=>{"use strict";var zu=["@media(pointer:coarse){.wf-table-link{display:inline-flex;align-items:center;min-width:44px;min-height:44px}}",".wf-table{padding:0;overflow:hidden;min-width:0}",".wf-table-caption{padding:12px 14px 0;font-size:13px;font-weight:600;color:var(--wf-ink)}",".wf-table-grid{display:grid;align-items:center;min-width:0}",".wf-table-header{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--wf-ink-3);background:var(--wf-fill-2);border-bottom:1px solid var(--wf-line)}",".wf-mode-line .wf-table-header{background:transparent;border-bottom-color:var(--wf-line-strong)}",".wf-table-body{display:block}",".wf-table-row{min-width:0;min-height:var(--wf-row-h,44px)}",".wf-table-body>.wf-table-row+.wf-table-row{border-top:1px solid var(--wf-line-2)}",".wf-mode-line .wf-table-body>.wf-table-row+.wf-table-row{border-top-style:dashed;border-top-color:var(--wf-line)}",".wf-table-cell{display:flex;align-items:center;gap:8px;padding:11px 14px;min-width:0;font-size:13px;color:var(--wf-ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",".wf-table-header-cell{color:var(--wf-ink-3)}",".wf-table-dense .wf-table-cell{padding:7px 12px}",".wf-table-dense .wf-table-row{min-height:36px}",".wf-table-check{padding-left:12px;padding-right:0}",".wf-align-right{justify-content:flex-end;text-align:right}",".wf-align-center{justify-content:center;text-align:center}",".wf-sort{color:var(--wf-ink-4);font-size:9px}",".wf-table-row-empty{display:block}",".wf-table-row-empty .wf-table-cell{justify-content:center;padding:28px 14px;color:var(--wf-ink-4);font-style:italic}",".wf-cell-avatar{display:inline-flex;align-items:center;gap:8px;min-width:0}",".wf-cell-actions{display:inline-flex;align-items:center;gap:2px}",".wf-table-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 14px;border-top:1px solid var(--wf-line-2)}",".wf-table-pager{display:inline-flex;gap:4px}",".wf-list{display:flex;flex-direction:column;min-width:0;padding:0}",".wf-list-row{display:flex;align-items:center;gap:12px;padding:11px 14px;min-height:var(--wf-row-h,44px);min-width:0}",".wf-list-divided .wf-list-row+.wf-list-row{border-top:1px solid var(--wf-line-2)}",".wf-mode-line .wf-list-divided .wf-list-row+.wf-list-row{border-top-style:dashed;border-top-color:var(--wf-line)}",".wf-list-lead{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto}",".wf-list-lead .wf-icon-glyph{color:var(--wf-ink-4);font-size:17px}",".wf-list-body{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0}",".wf-list-title{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:500;color:var(--wf-ink);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",".wf-list-text{font-size:12px;color:var(--wf-ink-3);line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",".wf-list-meta{font-size:11px;color:var(--wf-ink-4);flex:0 0 auto;white-space:nowrap}",".wf-list-trail{display:inline-flex;align-items:center;gap:2px;flex:0 0 auto}",".wf-list-refresh{text-align:center;padding:6px;color:var(--wf-ink-4);font-size:14px}",".wf-list-timeline .wf-timeline-rail{position:relative;width:16px;align-self:stretch}",".wf-timeline-dot{position:absolute;left:5px;top:6px;width:7px;height:7px;border-radius:50%;background:var(--wf-ink-3)}",'.wf-list-timeline .wf-timeline-rail:before{content:"";position:absolute;left:8px;top:0;bottom:0;width:1px;background:var(--wf-line)}',".wf-list-chat .wf-list-row{align-items:flex-start}",".wf-chat-end{flex-direction:row-reverse;text-align:right}",".wf-chat-end .wf-list-body{align-items:flex-end}",".wf-list-chat .wf-list-body{padding:9px 12px;border-radius:12px;background:var(--wf-fill);max-width:72%;flex:0 1 auto}",".wf-mode-line .wf-list-chat .wf-list-body{background:transparent;border:1px solid var(--wf-line)}",".wf-list-chat .wf-list-text{white-space:normal}",".wf-chart{min-width:0;display:flex;flex-direction:column;gap:6px}",".wf-chart-title{font-size:12px;font-weight:600;color:var(--wf-ink-3)}",".wf-chart-svg{width:100%;height:var(--wf-chart-h,160px);display:block;overflow:visible}",".wf-chart-bar{fill:var(--wf-line);stroke:var(--wf-ink-4);stroke-width:.5}",".wf-mode-line .wf-chart-bar{fill:none;stroke:var(--wf-line-strong);stroke-width:1}",".wf-chart-line{fill:none;stroke:var(--wf-ink-3);stroke-width:2;vector-effect:non-scaling-stroke}",".wf-chart-area{fill:var(--wf-line-2);stroke:none}",".wf-mode-line .wf-chart-area{fill:none}",".wf-chart-axis{stroke:var(--wf-line);stroke-width:1;vector-effect:non-scaling-stroke}",".wf-chart-slice{fill:var(--wf-line-2);stroke:#ffffff;stroke-width:1.5}",".wf-chart-slice.wf-series-1{fill:var(--wf-line)}",".wf-chart-slice.wf-series-2{fill:var(--wf-ink-4)}",".wf-chart-slice.wf-series-3{fill:var(--wf-fill)}",".wf-mode-line .wf-chart-slice{fill:none;stroke:var(--wf-line-strong)}",".wf-chart-hole{fill:#ffffff}",".wf-mode-line .wf-chart-hole{fill:none;stroke:var(--wf-line-strong)}",".wf-chart-gauge-track{fill:none;stroke:var(--wf-line-2);stroke-width:10}",".wf-chart-gauge-value{fill:none;stroke:var(--wf-ink-3);stroke-width:10;stroke-linecap:round}",".wf-chart-line.wf-series-1{stroke:var(--wf-ink-4);stroke-dasharray:4 3}",".wf-chart-line.wf-series-2{stroke:var(--wf-line);stroke-dasharray:1 3}",".wf-heat{fill:var(--wf-fill)}",".wf-heat-1{fill:var(--wf-line-2)}",".wf-heat-2{fill:var(--wf-line)}",".wf-heat-3{fill:var(--wf-ink-4)}",".wf-heat-4{fill:var(--wf-ink-3)}",".wf-chart-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:11px;color:var(--wf-ink-3)}",".wf-legend-key{display:inline-flex;align-items:center;gap:6px}",".wf-legend-swatch{width:10px;height:10px;border-radius:2px;background:var(--wf-line)}",".wf-legend-swatch.wf-series-1{background:var(--wf-ink-4)}",".wf-legend-swatch.wf-series-2{background:var(--wf-line-2)}",".wf-chart-sparkline{height:34px}",".wf-chart-sparkline-wrap .wf-chart-svg{height:34px}",".wf-calendar{padding:0;min-width:0}",".wf-cal-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-bottom:1px solid var(--wf-line-2)}",".wf-cal-title{font-size:13px;font-weight:600;color:var(--wf-ink)}",".wf-cal-row,.wf-cal-grid{display:grid;grid-template-columns:repeat(7,1fr)}",".wf-cal-names{padding:6px 0;border-bottom:1px solid var(--wf-line-2)}",".wf-cal-name{text-align:center;font-size:10px;font-weight:600;text-transform:uppercase;color:var(--wf-ink-4)}",".wf-cal-cell{position:relative;min-height:48px;padding:5px 6px;font-size:11px;color:var(--wf-ink-2);border-top:1px solid var(--wf-line-2);border-left:1px solid var(--wf-line-2)}",".wf-cal-cell:nth-child(7n+1){border-left:none}",".wf-cal-out{color:var(--wf-line)}",".wf-cal-event{position:absolute;left:6px;right:6px;bottom:6px;height:4px;border-radius:2px;background:var(--wf-ink-4)}",".wf-cal-picker .wf-cal-cell{min-height:32px;text-align:center;border:none}",".wf-cal-slots{display:flex;flex-direction:column}",".wf-cal-slot-row{display:grid;grid-template-columns:repeat(var(--wf-cal-cols,7),1fr)}",".wf-cal-slot{position:relative;min-height:34px;border-top:1px solid var(--wf-line-2);border-left:1px solid var(--wf-line-2)}",".wf-kanban{display:flex;align-items:stretch;min-width:0;overflow:auto}",".wf-kanban-col{flex:1 1 0;min-width:180px;display:flex;flex-direction:column;gap:8px;padding:12px}",".wf-mode-card .wf-kanban-col{background:var(--wf-fill-2);border:1px solid var(--wf-line-2);border-radius:var(--wf-surface-radius,6px)}",".wf-mode-line .wf-kanban-col{outline:1px dashed var(--wf-line-strong);outline-offset:-1px}",".wf-kanban-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--wf-ink-3)}",".wf-kanban-count{font-size:11px;color:var(--wf-ink-4)}",".wf-kanban-cards{display:flex;flex-direction:column;gap:8px}",".wf-kanban-card{display:flex;flex-direction:column;gap:4px;padding:10px 12px;background:#ffffff;border:1px solid var(--wf-line-2);border-radius:var(--wf-corner-radius,6px)}",".wf-mode-line .wf-kanban-card{background:transparent;border-color:var(--wf-line);border-radius:0}",".wf-kanban-card-title{font-size:12.5px;color:var(--wf-ink)}",".wf-kanban-card-meta{font-size:11px;color:var(--wf-ink-4)}",".wf-tree{display:flex;flex-direction:column;min-width:0;padding:6px 0}",".wf-tree-row{display:flex;align-items:center;gap:7px;padding:5px 12px;font-size:12.5px;color:var(--wf-ink-2);min-width:0}",".wf-tree-caret{width:12px;flex:0 0 auto;color:var(--wf-ink-4);font-size:10px}",".wf-tree-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",".wf-tree-row .wf-icon-glyph{color:var(--wf-ink-4);font-size:13px}",".wf-accordion{display:flex;flex-direction:column;min-width:0;padding:0}",".wf-accordion-item+.wf-accordion-item{border-top:1px solid var(--wf-line-2)}",".wf-accordion-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 14px;cursor:pointer;min-width:0}",".wf-accordion-title{font-size:13px;font-weight:500;color:var(--wf-ink);min-width:0}",".wf-accordion-caret{color:var(--wf-ink-4);font-size:14px;flex:0 0 auto}",".wf-accordion-body{padding:0 14px 14px;font-size:12.5px;color:var(--wf-ink-3);line-height:1.6}"].join(`
`);cs.exports={dataStyles:zu};});var us=R((gh,ds)=>{"use strict";var Mu=[".wf-visible{display:flex !important}",".wf-overlay-modal.wf-visible,.wf-overlay-alert.wf-visible{align-items:center;justify-content:center}",".wf-overlay-bottom_sheet.wf-visible{align-items:flex-end;justify-content:center}",".wf-overlay-toast.wf-visible{justify-content:center}",".wf-overlay-content{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;pointer-events:auto;max-height:100%;overflow:auto;background:#ffffff}",'.wf-mode-card .wf-overlay-content[data-wf-frame="surface"]{box-shadow:0 12px 32px rgba(17,24,39,.18);border-radius:var(--wf-surface-radius,10px)}','.wf-mode-line .wf-overlay-content[data-wf-frame="surface"]{outline-style:solid;outline-width:1px;box-shadow:0 8px 24px rgba(17,24,39,.12)}',".wf-overlay-content>.wf-node-children{display:flex;flex-direction:column;gap:12px;padding:18px;min-width:0}",".wf-overlay-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid var(--wf-line-2);flex:0 0 auto}",".wf-overlay-title{font-size:15px;font-weight:600;color:var(--wf-ink)}",".wf-overlay-close{background:none;border:none;font-size:18px;line-height:1;color:var(--wf-ink-4);cursor:pointer;padding:0 2px}",".wf-overlay-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--wf-line-2);flex:0 0 auto}",".wf-mode-line .wf-overlay-head,.wf-mode-line .wf-overlay-foot{border-color:var(--wf-line-strong)}",".wf-overlay-menu .wf-overlay-content>.wf-node-children,.wf-overlay-dropdown .wf-overlay-content>.wf-node-children{padding:6px;gap:0}",".wf-overlay-popover .wf-overlay-content>.wf-node-children{padding:14px;gap:10px}",".wf-overlay-tooltip .wf-overlay-content{max-width:280px;background:var(--wf-ink);border:none;outline:none}",".wf-overlay-tooltip .wf-overlay-content>.wf-node-children{padding:7px 10px;gap:4px}",".wf-overlay-tooltip .wf-text,.wf-overlay-tooltip .wf-paragraph p{color:#ffffff;font-size:12px}",".wf-overlay-toast .wf-overlay-content{max-width:420px}",".wf-overlay-bottom_sheet .wf-overlay-content{width:100%;border-radius:16px 16px 0 0}",'.wf-overlay-bottom_sheet .wf-overlay-content:before{content:"";display:block;width:36px;height:4px;margin:8px auto 0;border-radius:2px;background:var(--wf-line);flex:0 0 auto}',".wf-selected{outline:2px solid #2563eb;outline-offset:1px}",".wf-gesture-pulse{position:relative}",'.wf-gesture-pulse:after{content:"";position:absolute;inset:0;border:2px solid rgba(37,99,235,.7);animation:wfPulse 250ms ease-out forwards;pointer-events:none}',"@keyframes wfPulse{from{transform:scale(1);opacity:.8}to{transform:scale(1.05);opacity:0}}",".wf-runtime-toast{position:fixed;right:16px;top:16px;padding:8px 10px;border:1px solid var(--wf-ink);background:#fff;color:var(--wf-ink);z-index:600;font-family:system-ui,sans-serif;font-size:12px;max-width:420px;word-break:break-word;box-shadow:0 2px 10px rgba(0,0,0,.15)}",".wf-status-bar{display:none;align-items:center;justify-content:space-between;flex:0 0 auto;padding:0 18px;min-height:var(--wf-statusbar-h,28px);font-size:12px;font-weight:600;color:var(--wf-ink)}",".wf-platform-ios .wf-status-bar,.wf-platform-android .wf-status-bar{display:flex}",".wf-status-right{display:inline-flex;align-items:center;gap:5px}",".wf-status-glyph{display:inline-block;width:12px;height:9px;background:var(--wf-ink-2);clip-path:polygon(0 100%,25% 60%,25% 100%,50% 35%,50% 100%,75% 15%,75% 100%,100% 0,100% 100%)}",".wf-status-battery{display:inline-block;width:20px;height:10px;border:1px solid var(--wf-ink-2);border-radius:2px;position:relative}",'.wf-status-battery:after{content:"";position:absolute;left:1px;top:1px;bottom:1px;width:12px;background:var(--wf-ink-2)}',".wf-home-indicator{display:none;flex:0 0 auto;padding:7px 0 9px}",".wf-platform-ios .wf-home-indicator{display:flex;justify-content:center}",".wf-home-indicator span{display:block;width:134px;height:5px;border-radius:3px;background:var(--wf-ink-3)}",".wf-platform-ios .wf-page,.wf-platform-android .wf-page{padding:0;gap:0}",".wf-platform-ios .wf-body-row,.wf-platform-ios .wf-body-column,.wf-platform-android .wf-body-row,.wf-platform-android .wf-body-column{gap:0}",".wf-platform-ios .wf-root-slot,.wf-platform-android .wf-root-slot{display:flex;flex-direction:column;position:relative}",".wf-platform-ios .wf-root-slot>.wf-root-body,.wf-platform-android .wf-root-slot>.wf-root-body{flex:1 1 auto}",".wf-platform-ios .wf-appbar-title{text-align:center;align-items:center}",".wf-platform-android .wf-appbar-title{text-align:left;align-items:flex-start;font-size:20px;font-weight:500}",".wf-platform-ios .wf-app_bar{min-height:var(--wf-header-h,44px)}",".wf-platform-android .wf-app_bar{min-height:var(--wf-header-h,56px);padding:0 16px}",".wf-platform-ios .wf-button button,.wf-platform-ios .wf-button .wf-button-link{border-radius:10px}",".wf-platform-ios .wf-control,.wf-platform-ios .wf-textarea textarea{border-radius:10px}",".wf-platform-ios .wf-segmented{border-radius:9px;background:var(--wf-fill)}",".wf-platform-ios .wf-toggle-track{width:51px;height:31px;border-radius:16px;border-color:var(--wf-line)}",".wf-platform-ios .wf-toggle-thumb{width:27px;height:27px;top:1px;left:1px;box-shadow:0 1px 3px rgba(0,0,0,.2)}",".wf-platform-ios .wf-toggle-on .wf-toggle-thumb{right:1px;left:auto}",".wf-platform-android .wf-button button,.wf-platform-android .wf-button .wf-button-link{border-radius:20px;text-transform:none}",".wf-platform-android .wf-button-fab button,.wf-platform-ios .wf-button-fab button{border-radius:50%}",".wf-platform-android .wf-button-fab button{width:56px;height:56px;min-width:56px}",".wf-platform-ios .wf-button-fab,.wf-platform-android .wf-button-fab{position:absolute;right:16px;bottom:16px;z-index:5;margin:0}",".wf-root-has-tabbar .wf-button-fab{bottom:calc(var(--wf-tabbar-h,56px) + 16px)}",".wf-platform-android .wf-control,.wf-platform-android .wf-textarea textarea{border-radius:4px 4px 0 0;border-width:0 0 1px 0;background:var(--wf-fill-2)}",".wf-platform-android .wf-btab{gap:3px;position:relative}",".wf-platform-android .wf-btab-on .wf-btab-glyph{background:var(--wf-line-2);border-radius:16px;padding:3px 18px}",".wf-platform-android .wf-bottom_tab_bar{padding:6px 0}",".wf-list-settings{border-radius:10px;overflow:hidden;background:#ffffff}",".wf-list-settings .wf-list-row{padding:11px 16px}",'.wf-list-settings .wf-list-row:after{content:"\\203a";margin-left:6px;color:var(--wf-ink-4);font-size:17px}','.wf-list-settings .wf-list-row.wf-list-no-chevron:after{content:""}',".wf-platform-android .wf-list-settings{border-radius:0}"].join(`
`);ds.exports={overlayStyles:Mu};});var gs=R((hh,ms)=>{"use strict";var Du=[".wf-field.wf-input-plain>.wf-control{border:0;background:transparent;border-radius:0}",'.wf-node[data-wf-corner="pill"],.wf-node[data-wf-corner="pill"]>button,.wf-node[data-wf-corner="pill"]>.wf-button-link,.wf-node[data-wf-corner="pill"]>.wf-control,.wf-node[data-wf-corner="pill"]>textarea,.wf-node[data-wf-corner="pill"]>.wf-image-placeholder,.wf-node[data-wf-corner="pill"]>img{border-radius:9999px}'].join(`
`);ms.exports={cornerStyles:Du};});var un=R((wh,hs)=>{"use strict";var{baseStyles:Fu}=ts(),{containerStyles:Lu}=ns(),{contentStyles:qu}=os(),{controlStyles:Wu}=ss(),{navigationStyles:Hu}=ps(),{dataStyles:Bu}=fs(),{overlayStyles:Uu}=us(),{cornerStyles:Vu}=gs();function Ku(){return [Fu,Lu,qu,Wu,Hu,Bu,Uu,Vu].filter(Boolean).join(`
`)}hs.exports={buildWireframeStyles:Ku};});var ys=R((yh,ws)=>{"use strict";var Yu=[".wf-adapt-mobile .wf-body-row{flex-direction:column!important}",".wf-adapt-mobile .wf-role-sidebar,.wf-adapt-mobile .wf-role-aside{width:auto!important;min-width:0!important;max-width:none!important;height:auto!important;flex:0 0 auto!important;position:static!important}",".wf-adapt-mobile .wf-role-sidebar>.wf-root-body{flex-direction:row!important;flex-wrap:nowrap!important;align-items:center!important;overflow-x:auto;gap:12px!important}",".wf-adapt-mobile .wf-role-sidebar .wf-nav{flex-direction:row!important;flex:0 0 auto}",".wf-adapt-mobile .wf-role-sidebar .wf-nav-item{flex:0 0 auto;white-space:nowrap}",".wf-adapt-mobile .wf-role-sidebar .wf-nav-label{flex:0 0 auto;overflow:visible}",".wf-adapt-mobile .wf-role-main{width:auto!important;min-width:0!important;flex:1 1 auto!important}",".wf-adapt-mobile .wf-grid,.wf-adapt-mobile .wf-form{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))!important}",".wf-adapt-mobile .wf-row{flex-wrap:wrap!important}",".wf-adapt-mobile .wf-row>.wf-card,.wf-adapt-mobile .wf-row>.wf-section,.wf-adapt-mobile .wf-row>.wf-stack,.wf-adapt-mobile .wf-row>.wf-table,.wf-adapt-mobile .wf-row>.wf-list,.wf-adapt-mobile .wf-row>.wf-chart{flex:1 1 100%!important;min-width:0!important;width:auto!important}",".wf-adapt-mobile .wf-stat{flex:1 1 140px!important;min-width:0!important}",".wf-adapt-mobile .wf-split{flex-direction:column!important}",".wf-adapt-mobile .wf-split>*{width:auto!important;flex:1 1 auto!important}",".wf-adapt-mobile .wf-table{overflow-x:auto!important}",".wf-adapt-mobile .wf-table-grid{min-width:520px}",".wf-adapt-tablet .wf-grid{grid-template-columns:repeat(auto-fit,minmax(200px,1fr))!important}",".wf-adapt-tablet .wf-row{flex-wrap:wrap!important}"].join(`
`);ws.exports={adaptiveStyles:Yu};});var $s=R((bh,ks)=>{"use strict";var{mergeAppearance:Gu}=qe(),{skinPaintStyles:Xu}=wt(),{renderNode:xs,renderNodes:vs}=Ya(),{sourceAttrs:Ju}=Qe(),{buildInteractionRuntime:Zu}=Yt(),{layoutToCss:gn,shouldRenderParentSeparators:hn}=Oe(),{readLocalImage:Qu,mergeWireframeStyle:em,wireframeRootStyle:tm}=Ze(),{buildWireframeStyles:wn}=un(),{adaptiveStyles:rm}=ys(),{decideFrame:nm}=tn(),{regionSizingCss:im,token:Ae}=bt(),{normalizePlatform:om,statusBarMarkup:am,homeIndicatorMarkup:sm}=Or(),{resolvePrimitiveName:lm}=Ee();function ze(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function yn(e){return String(e??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")}function ce(e){return String(e??"").replaceAll("&","&amp;").replaceAll('"',"&quot;")}function pm(e){return String(e||"container").toLowerCase().replace(/[^a-z0-9_-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"")}function cm(e){return hn(e)?(e.type||"stack")==="row"?" wf-divide-x":" wf-divide-y":""}function mn(e,r){if(!ze(e))return "";if(e.kind==="overlay")return xs({id:e.id,kind:"overlay",type:e.type,trigger:e.trigger,placement:e.placement,dismissOn:e.dismissOn,size:e.size,props:ze(e.props)?e.props:{},children:Array.isArray(e.nodes)?e.nodes:[],wireframeStyle:e.wireframeStyle},{...r,routeId:r.routeId||"",pageStyle:ze(r.pageStyle)?r.pageStyle:{},dataSources:r.dataSources||{},parentLayoutType:"stack"});let t=e.kind?`${e.kind}: ${e.id||e.injectableId||e.slotId||"root"}`:e.id||"root",n=Array.isArray(e.nodes)?e.nodes:Array.isArray(e.children)?e.children:[],i=ze(r.pageStyle)?r.pageStyle:{},a=r.skin?Gu(i,e.wireframeStyle):em(i,e.wireframeStyle),s=ze(e.layout)?e.layout:{},l=s.type||"stack",c=e.kind==="overlay",p=e.kind==="slot",d=typeof e.role=="string"&&e.role.trim()!==""?e.role.trim():null,u=nm(e,{element:"",isRegionRoot:!0,regionKind:e.kind,role:d,surfaceDepth:0}),g=u.frame==="surface",w=vs(n,{...r,routeId:r.routeId||"",pageStyle:a,dataSources:r.dataSources||{},parentLayoutType:l,parentLayoutIsGrid:l==="grid",parentDivides:hn(s),surfaceDepth:g?1:0}),_=gn({type:"none"},ze(e.size)?e.size:{},{}),j=im(d,e.size,r.viewport,r.sizing),T=g&&s.padding==null?`padding:${Ae("card.padding",r.viewport,r.sizing)||16}px`:"",O=[tm(r.pageStyle,e.wireframeStyle,r.rendering),_,j,T].filter(Boolean).join(";"),z=O?` style="${ce(O)}"`:"",q=n.some(de=>ze(de)&&lm(de.component)==="bottom_tab_bar"),F=q?" wf-root-has-tabbar":"",I=gn(s,{},{density:r.density}),N=cm(s),B=hn(s)?` data-wf-divides="${l==="row"?"row":"stack"}"`:"",V=[I,q?"padding-bottom:0":""].filter(Boolean).join(";"),K=V?` style="${ce(V)}"`:"",J=c?"wf-root-overlay":"wf-root-container",U=p?" wf-root-slot":"",L=g?" wf-surface":" wf-group",G=d?` wf-role-${pm(d)}`:"",Y=e.sticky==="top"||e.sticky==="bottom"?` data-sticky="${ce(e.sticky)}"`:"",fe=` data-wf-frame="${u.frame}"${r.explain===!0?` data-wf-why="${ce(`${u.rule}:${u.reason}`)}"`:""}`;return `<section${typeof e.id=="string"&&e.id.trim()!==""?` id="${ce(e.id.trim())}"`:""}${Ju(e,r)} class="wf-root ${J}${U}${L}${G}${F}"${z}${Y}${fe}>
      <div class="wf-root-title">${yn(t)}</div>
      <div class="wf-root-body${N}"${K}${B}>${w}</div>
    </section>`}function bs(e,r,t,n,i,a={}){let s=n.platform||"web",l=e.filter(T=>T.sticky==="top"),c=e.filter(T=>T.sticky==="bottom"),p=e.filter(T=>T.sticky!=="top"&&T.sticky!=="bottom"),d=l.map(T=>mn(T,n)).join(`
`),u=c.map(T=>mn(T,n)).join(`
`),g=p.map(T=>mn(T,n)).join(`
`),w=i==="stack"?"wf-body-column":"wf-body-row",_=gn(ze(a)?a:{},{},{defaultGridColumns:n.defaultGridColumns,density:n.density}),j=_?` style="${ce(_)}"`:"";return `<div class="wf-page" style="width:${r}px;min-height:${t}px;">
  ${n.deviceChrome===!1?"":am(s)}
  ${d}
  <div class="${w}"${j}>
    ${g}
  </div>
  ${u}
  ${n.deviceChrome===!1?"":sm(s)}
</div>`}function fm(e){let r=e.viewport,t=e.sizing;return [["--wf-control-h",Ae("control.height",r,t)],["--wf-row-h",Ae("row.height",r,t)],["--wf-header-h",Ae("header.height",r,t)],["--wf-tabbar-h",Ae("tabbar.height",r,t)],["--wf-gutter",Ae("page.gutter",r,t)],["--wf-card-pad",Ae("card.padding",r,t)],["--wf-chart-h",Ae("chart.height",r,t)],["--wf-statusbar-h",Ae("statusbar.height",r,t)]].filter(([,i])=>Number.isFinite(i)).map(([i,a])=>`${i}:${a}px`).join(";")}function dm({roots:e=[],pageViewport:r,pageRouteId:t="",routeTable:n={},appStateDefaults:i={},pageStateDefaults:a={},pageStyle:s={},skin:l=null,defaultGridColumns:c=12,projectPath:p,dataSources:d={},frame:u=null,wireframeCssHref:g=null,fontAwesomeCssHref:w=null,runtimeContext:_=null,runtimeJsSrc:j=null,assetUrlPrefix:T="",rendering:O={},bodyLayoutType:z="row",bodyLayout:q={},imageResolver:F=null,sizing:I={},explain:N=!1,annotateSource:B=!1,deviceChrome:V=!0,adaptTo:K=null}){let J=O?.mode==="line"?"line":"card",U=O?.density==="compact"?"compact":"comfortable",L=Number.isFinite(r?.width)?r.width:1280,G=Number.isFinite(r?.height)?r.height:900,Y=Number.isFinite(u?.top)?u.top:0,fe=Number.isFinite(u?.left)?u.left:0,C=Number.isFinite(u?.width)&&u.width>0?u.width:L,de=Number.isFinite(u?.height)&&u.height>0?u.height:G,pe={annotateSource:B,deviceChrome:V,pageStyle:s,skin:l,projectPath:p,dataSources:d,defaultGridColumns:c,assetUrlPrefix:T,routeId:t,routeTable:n,mode:J,density:U,rendering:O,imageResolver:F,viewport:r,platform:om(r?.platform,r?.device),sizing:I,explain:N===!0||O?.explain===!0},Me;if(u){let Fe=J==="card"?"#f3f4f6":"#ffffff",ue=[`width:${L}px`,`height:${G}px`,`background:${Fe}`,"overflow:hidden","position:absolute",`left:${fe}px`,`top:${Y}px`].join(";"),Le=bs(e,L,G,pe,z,q);Me=`<div id="wf-screenshot-shell" style="position:relative; width:${Math.max(C,L+fe)}px; height:${Math.max(de,G+Y)}px;">
  <img id="wf-frame-image" src="${u.imageData?yn(u.imageData):""}" alt="device frame" />
  <div id="wf-wireframe-shell" style="${ue}">
    ${Le}
  </div>
</div>`;}else Me=bs(e,L,G,pe,z,q);let ge=_&&typeof _=="object"&&!Array.isArray(_)?_:null,it=j?`${ge?`<script>window.WF_RUNTIME_CONTEXT = ${JSON.stringify(ge)};<\/script>
`:""}<script src="${ce(j)}"><\/script>`:`<script>${Zu({routeId:t,routeTable:n,appStateDefaults:i,pageStateDefaults:a,platform:r?.device||"web"})}<\/script>`,De=K?`${wn()}
${rm}`:wn(),_e=K?` wf-adapt-${ce(K)}`:"",Be=g?`<link rel="stylesheet" href="${ce(g)}" />`:`<style>${De}</style>`,oe=typeof w=="string"&&w.trim()!==""?w:"./_shared/fa/css/all.min.css",he=`<link rel="stylesheet" href="${ce(oe)}" />`;return `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Wireframe ${yn(s?.title||"capture")}</title>
    ${he}
    ${Be}${l?"<style>"+Xu+"</style>":""}
  </head>
  <body class="wf${_e} wf-mode-${ce(J)} wf-platform-${ce(pe.platform)} wf-density-${ce(U)}" style="${ce(fm(pe))}">
    ${Me}
    ${it}
  </body>
</html>`}ks.exports={renderWireframeMarkup:dm,buildWireframeStyles:wn,readLocalImage:Qu,renderNodes:vs,renderNode:xs};});var js=R((xh,Ts)=>{"use strict";function Ss(e){if(typeof e!="string")return "/";let r=e.trim();if(!r)return "/";let t=r.startsWith("/")||r.startsWith(".")?r:`/${r}`;return (t.endsWith("/")&&t!=="/"?t.replace(/\/+$/,""):t)||"/"}function As(e,...r){let t=Ss(e),n=r.map(i=>typeof i!="string"?"":i.trim().replace(/^\/+|\/+$/g,"")).filter(Boolean);return [t,...n].filter(Boolean).join("/").replace(/\/{2,}/g,"/")}function _s(e,r){let t=String(e||"").trim(),n=String(r||"").trim()||"web";return n==="web"?`${t}.html`:`${t}_${n}.html`}function Ps(e,r,t="/"){return As(t,r,_s(e,r))}function um(e,r={}){let t=typeof r.basePath=="string"?r.basePath:"/",n=r.platforms instanceof Set?r.platforms:Array.isArray(r.platforms)?new Set(r.platforms):null,i=Array.isArray(e)?[...e]:[];i.sort((s,l)=>{let c=String(s?.pageRouteId||s?.pageId||""),p=String(l?.pageRouteId||l?.pageId||"");return c.localeCompare(p)});let a={};for(let s of i){let l=String(s?.viewport?.device||"web").trim()||"web";if(n&&!n.has(l))continue;let c=String(s?.pageRouteId||s?.pageId||"").trim(),p=String(s?.pageId||"").trim();!c||!p||(a[c]=Ps(p,l,t));}return a}Ts.exports={normalizeBasePath:Ss,joinBasePath:As,buildPageFileName:_s,buildRouteHref:Ps,buildRouteTableFromTargets:um};});var $n=R((vh,Ws)=>{"use strict";var{documentAppearance:bn}=qe(),{validateDesignSystem:Is}=Ir(),{normalizePlatform:mm}=Or(),{resolvePageTree:vn}=lo(),{stampDocumentSources:gm}=fo(),{renderWireframeMarkup:Cs}=$s(),{buildWireframeStyles:Es}=un(),{buildInteractionRuntimeFromWindowContext:hm}=Yt(),{normalizeBasePath:wm,joinBasePath:kn,buildPageFileName:Os,buildRouteTableFromTargets:ym}=js(),bm=new Set(["all","web","mobile","tablet"]),Rs="/";function Q(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function xn(e){return String(e??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")}function Ns(e){return String(e??"").replaceAll('"',"&quot;")}function xm(e){if(typeof e!="string")return "all";let r=e.trim().toLowerCase();return bm.has(r)?r:null}function vm(e){let r=kn(e,"assets");return r.endsWith("/")?r:`${r}/`}function zs(e={}){let r={web:{width:1280,height:900},mobile:{portrait:{width:390,height:844},landscape:{width:844,height:390}},tablet:{portrait:{width:820,height:1180},landscape:{width:1180,height:820}}};if(!e||typeof e!="object")return {ok:!1,error:"Page viewport is missing."};if(e.device==="web")return {ok:!0,width:r.web.width,height:r.web.height,device:"web",platform:"web"};let t=r[e.device]?.[e.orientation];return t?{ok:!0,width:t.width,height:t.height,device:e.device,orientation:e.orientation,platform:mm(e.platform,e.device)}:{ok:!1,error:e.device?`Unsupported device "${e.device}".`:"Page viewport missing device."}}function Ms(e){let r=Q(e?.rendering)?{...e.rendering}:{};return !r.mode&&(e?.renderMode==="line"||e?.renderMode==="card")&&(r.mode=e.renderMode),r}function Ds(e){let r=Q(e.sitemap?.sitemap)?e.sitemap.sitemap:Q(e.sitemap)?e.sitemap:{},t=Array.isArray(r.routes)?r.routes:[],n=new Map,i=new Map,a=new Map;for(let s of t){let l=typeof s?.page=="string"&&s.page.trim()!==""?s.page.trim():null,c=typeof s?.id=="string"&&s.id.trim()!==""?s.id.trim():null,p=typeof s?.path=="string"&&s.path.trim()!==""?s.path.trim():"/";l&&(n.set(l,{id:c||i.get(l)||l,path:p}),c&&i.set(l,c)),c&&l&&a.set(c,l);}return {routeByPage:n,routeIdByPage:i,routeIdToPage:a}}function Fs(e,r){let t={},n=Array.isArray(r?.dataSources)?r.dataSources:[];for(let i of n){if(!Q(i)||typeof i.id!="string"||typeof i.dataset!="string")continue;let a=i.id.trim(),s=i.dataset.trim();if(!a||!s)continue;let l=e.datasets instanceof Map?e.datasets.get(s):e.datasets?.[s];if(!Q(l))continue;let c=Q(l.dataset)?l.dataset:l,p=Array.isArray(c.items)?c.items:[];t[a]={items:p,primaryKey:typeof c.primaryKey=="string"?c.primaryKey:null};}return t}function Ls(e,r,t={}){let n=r.map(s=>`<li><a href="${Ns(s.fileName)}">${xn(s.pageId)}</a> \u2014 ${xn(s.route||"/")} </li>`).join(`
`),i=`Wireframe ${e}`,a=kn(t.basePath,"index.html");return `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>${i}</title>
    <link rel="stylesheet" href="./_shared/wireframe.css" />
  </head>
  <body>
    <div class="wf-root">
      <h1>${i}</h1>
      <p><a href="${a}">Back to master index</a></p>
      <ul>
        ${n||"<li><em>No pages for this platform.</em></li>"}
      </ul>
    </div>
  </body>
</html>`}function qs(e,r={}){let t=e.map(n=>`<li><a href="${Ns(n.href)}">${xn(n.platform)}</a> \u2014 ${n.count} pages</li>`).join(`
`);return `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Wireframe Build</title>
    <style>${Es()}</style>
  </head>
  <body>
    <div class="wf-root">
      <h1>Wireframe Build</h1>
      <ul>
        ${t||"<li><em>No platforms built.</em></li>"}
      </ul>
    </div>
  </body>
</html>`}var Gt={mobile:1,tablet:2,web:3};function km(e,r,t){if(t.adaptive!==!0)return null;let n=Gt[e.viewport?.device]??Gt.web;return (Gt[r.device]??Gt.web)<n?r.device:null}function $m(e,r,t={}){let n=Is(e.manifest);if(n.length)return {ok:!1,error:n[0].message,details:{errors:n}};let i=t.annotateSource===!0?gm(e):e,a=vn(i,r);if(!a.ok)return {ok:!1,error:a.error};let s=a.page,l=Q(t.viewportOverride)?t.viewportOverride:null,c=zs(l?{...s.viewport,...l}:s.viewport);if(!c.ok)return {ok:!1,error:c.error};let d=Ds(e).routeByPage.get(r)||{},u=Q(e.manifest?.manifest)?e.manifest.manifest:Q(e.manifest)?e.manifest:{},g=u.defaultWireframeStyle||{},w=Q(u.sizing)?u.sizing:{},_=Number(u.defaultGridColumns),j=Number.isInteger(_)&&_>0?_:12,T=Q(e.sitemap?.sitemap)?e.sitemap.sitemap:Q(e.sitemap)?e.sitemap:{},O=Q(T.appState)?T.appState:{},z=Fs(e,s);return {ok:!0,html:Cs({roots:a.roots,pageViewport:{width:Number.isFinite(l?.width)?l.width:c.width,height:Number.isFinite(l?.height)?l.height:c.height,device:c.device,orientation:c.orientation,platform:c.platform},pageRouteId:d.id||r,routeTable:t.routeTable||{},annotateSource:t.annotateSource===!0,deviceChrome:t.deviceChrome!==!1,adaptTo:km(s,c,t),appStateDefaults:O,pageStateDefaults:Q(s.pageState)?s.pageState:{},...bn(e,s.wireframeStyle),rendering:Ms(s),defaultGridColumns:j,sizing:w,bodyLayoutType:a.bodyLayoutType,bodyLayout:a.bodyLayout,dataSources:z,assetUrlPrefix:t.assetUrlPrefix||"",imageResolver:t.imageResolver||null}),pageId:r}}function Sm(e,r={}){let t=Is(e.manifest);if(t.length)return {ok:!1,error:t[0].message,details:{errors:t}};let n=wm(r.basePath||Rs),i=xm(r.platform||"all");if(!i)return {ok:!1,error:`Unsupported platform "${r.platform}".`};let a=i==="all"?["web","mobile","tablet"]:[i],s=Q(e.manifest?.manifest)?e.manifest.manifest:Q(e.manifest)?e.manifest:{},l=s.defaultWireframeStyle||{},c=Q(s.sizing)?s.sizing:{},p=Number(s.defaultGridColumns),d=Number.isInteger(p)&&p>0?p:12,u=Q(e.sitemap?.sitemap)?e.sitemap.sitemap:Q(e.sitemap)?e.sitemap:{},g=Q(u.appState)?u.appState:{},w=Ds(e),_=e.pages instanceof Map?[...e.pages.keys()]:Object.keys(e.pages||{}),j=[];for(let V of _){let K=vn(e,V);if(!K.ok)return {ok:!1,error:K.error};let J=K.page,U=zs(J.viewport);if(!U.ok)return {ok:!1,error:U.error};let L=w.routeByPage.get(V)||{},G=Fs(e,J);j.push({pageId:V,route:L.path||"/",pageRouteId:L.id||w.routeIdByPage.get(V)||V,dataSources:G,appStateDefaults:g,pageStateDefaults:Q(J.pageState)?J.pageState:{},viewport:{width:U.width,height:U.height,device:U.device,orientation:U.orientation,platform:U.platform},wireframeStyle:bn(e,J.wireframeStyle).pageStyle,skin:bn(e,J.wireframeStyle).skin,rendering:Ms(J),defaultGridColumns:d,sizing:c,bodyLayoutType:K.bodyLayoutType,bodyLayout:K.bodyLayout,roots:K.roots});}let T=ym(j,{basePath:n,platforms:new Set(a)}),O=vm(n),z=[],q={},F=[];for(let V of a){let K=j.filter(L=>L.viewport?.device===V);if(K.length===0)continue;let J=[];for(let L of K){let G=Os(L.pageId,V),Y=Cs({roots:L.roots,pageViewport:L.viewport,pageRouteId:L.pageRouteId,routeTable:T,appStateDefaults:L.appStateDefaults,pageStateDefaults:L.pageStateDefaults,pageStyle:L.wireframeStyle,skin:L.skin,rendering:L.rendering||{},defaultGridColumns:L.defaultGridColumns,bodyLayoutType:L.bodyLayoutType||"row",bodyLayout:L.bodyLayout,dataSources:L.dataSources,wireframeCssHref:"./_shared/wireframe.css",fontAwesomeCssHref:"./_shared/fa/css/all.min.css",runtimeJsSrc:"./_shared/interactions.js",runtimeContext:{routeId:L.pageRouteId,routeTable:T,appStateDefaults:L.appStateDefaults,pageStateDefaults:L.pageStateDefaults,platform:V},assetUrlPrefix:O,imageResolver:r.imageResolver||null});z.push({pageId:L.pageId,platform:V,html:Y,fileName:G}),J.push({pageId:L.pageId,route:L.route,fileName:G});}let U=Ls(V,J,{basePath:n});q[V]=U,F.push({platform:V,count:J.length,href:kn(n,V,"index.html")});}let I=Es(),N=hm(),B=qs(F,{basePath:n});return {ok:!0,pages:z,css:I,js:N,routeTable:T,indexHtml:B,platformIndexes:q,basePath:n,platform:i}}Ws.exports={buildProject:Sm,renderPage:$m,buildMasterIndexHtml:qs,buildPlatformIndexHtml:Ls,buildPageFileName:Os,resolvePageTree:vn,DEFAULT_BASE_PATH:Rs};});var Bs=R((kh,Hs)=>{"use strict";function Am(e,r,t=5e4){let n=new Map,i=new Set,a=(l,c=0)=>{if(c>128)throw new Error("Expanded wireframe is too deeply nested");if(!l||typeof l!="object")return 1;let p=1;if(typeof l.use=="string"){let d=l.use.trim();if(i.has(d))throw new Error("Circular wireframe component reference");if(!n.has(d)){if(!Object.hasOwn(r,d))throw new Error(`Unknown component: ${d}`);i.add(d),n.set(d,a(r[d],c+1)),i.delete(d);}p+=n.get(d);}for(let d of Object.values(l))if(p+=a(d,c+1),p>t)throw new Error("Expanded wireframe is too large");return p},s=e.reduce((l,c)=>l+a(c),0);if(s>t)throw new Error("Expanded wireframe is too large");return s}Hs.exports={assertComponentExpansion:Am};});var Xs=R((_h,Gs)=>{"use strict";var Xt="wf/1",An=["manifest","config","sitemap","templates","components","page","dataset","asset"];function Vs(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function Us(e){let r=An.indexOf(e?.documentType);return r===-1?An.length:r}function Ks(e){return [...e].sort((r,t)=>{let n=Us(r)-Us(t);return n!==0?n:String(r?.id??"").localeCompare(String(t?.id??""))})}function Rm(e){return e.map(r=>r?.documentType==="manifest"?{format:Xt,...r}:r)}function Nm(e,r){let t=Rm(Ks(e.filter(Vs)));return t.length===0?{ok:!1,error:"Nothing to pack: no documents."}:t.some(n=>n.documentType==="manifest")?{ok:!0,documents:t,text:r(t)}:{ok:!1,error:"A .wf file needs a manifest document."}}function zm(e){let r=Array.isArray(e)?e.filter(Vs):[];if(r.length===0)return {ok:!1,error:"No documents in this file."};let t=r.find(s=>s.documentType==="manifest");if(!t)return {ok:!1,error:"No manifest document: this is not a .wf project."};let n=typeof t.format=="string"?t.format:null;if(n&&n!==Xt)return {ok:!1,error:`Unsupported .wf format "${n}". This engine reads ${Xt}.`};let i={},a=new Map;for(let s of r){let l=Ys(s,a);if(!l)continue;let{format:c,...p}=s;i[l]=p;}return {ok:!0,manifest:t,documents:r,files:i}}function Mm(e,r){return (typeof e=="string"?e.trim():"").toLowerCase().replace(/[^a-z0-9_-]+/g,"_").replace(/^_|_$/g,"")||r}function Ys(e,r=new Map){let t=e?.documentType,n=Mm(e?.id,t),i=(r.get(`${t}:${n}`)||0)+1;r.set(`${t}:${n}`,i);let a=i>1?`_${i}`:"";return t==="manifest"?"manifest.yaml":t==="config"?".wfrc.yaml":t==="sitemap"?"sitemap.yaml":t==="templates"?"templates.yaml":t==="components"?i>1?`components_${i}.yaml`:"components.yaml":t==="page"?`pages/${n}${a}.yaml`:t==="dataset"?`data/${n}${a}.yaml`:t==="asset"?`assets/${n}${a}.yaml`:null}function Dm(e){return typeof e!="string"?!1:/(^|\n)format:\s*wf\/1\b/.test(e)||/\n---\s*\n/.test(e)}Gs.exports={FORMAT:Xt,DOCUMENT_ORDER:An,orderDocuments:Ks,packDocuments:Nm,unpackDocuments:zm,fileNameFor:Ys,looksLikeWf:Dm};});function al(e){return e&&e.__esModule&&Object.prototype.hasOwnProperty.call(e,"default")?e.default:e}var ne={},It={},Ie={},jn;function pt(){if(jn)return Ie;jn=1;function e(s){return typeof s>"u"||s===null}function r(s){return typeof s=="object"&&s!==null}function t(s){return Array.isArray(s)?s:e(s)?[]:[s]}function n(s,l){if(l){let c=Object.keys(l);for(let p=0,d=c.length;p<d;p+=1){let u=c[p];s[u]=l[u];}}return s}function i(s,l){let c="";for(let p=0;p<l;p+=1)c+=s;return c}function a(s){return s===0&&Number.NEGATIVE_INFINITY===1/s}return Ie.isNothing=e,Ie.isObject=r,Ie.toArray=t,Ie.repeat=i,Ie.isNegativeZero=a,Ie.extend=n,Ie}var tr,In;function ct(){if(In)return tr;In=1;function e(t,n){let i="",a=t.reason||"(unknown reason)";return t.mark?(t.mark.name&&(i+='in "'+t.mark.name+'" '),i+="("+(t.mark.line+1)+":"+(t.mark.column+1)+")",!n&&t.mark.snippet&&(i+=`

`+t.mark.snippet),a+" "+i):a}function r(t,n){Error.call(this),this.name="YAMLException",this.reason=t,this.mark=n,this.message=e(this,false),Error.captureStackTrace?Error.captureStackTrace(this,this.constructor):this.stack=new Error().stack||"";}return r.prototype=Object.create(Error.prototype),r.prototype.constructor=r,r.prototype.toString=function(n){return this.name+": "+e(this,n)},tr=r,tr}var rr,Cn;function sl(){if(Cn)return rr;Cn=1;let e=pt();function r(i,a,s,l,c){let p="",d="",u=Math.floor(c/2)-1;return l-a>u&&(p=" ... ",a=l-u+p.length),s-l>u&&(d=" ...",s=l+u-d.length),{str:p+i.slice(a,s).replace(/\t/g,"\u2192")+d,pos:l-a+p.length}}function t(i,a){return e.repeat(" ",a-i.length)+i}function n(i,a){if(a=Object.create(a||null),!i.buffer)return null;a.maxLength||(a.maxLength=79),typeof a.indent!="number"&&(a.indent=1),typeof a.linesBefore!="number"&&(a.linesBefore=3),typeof a.linesAfter!="number"&&(a.linesAfter=2);let s=/\r?\n|\r|\0/g,l=[0],c=[],p,d=-1;for(;p=s.exec(i.buffer);)c.push(p.index),l.push(p.index+p[0].length),i.position<=p.index&&d<0&&(d=l.length-2);d<0&&(d=l.length-1);let u="",g=Math.min(i.line+a.linesAfter,c.length).toString().length,w=a.maxLength-(a.indent+g+3);for(let j=1;j<=a.linesBefore&&!(d-j<0);j++){let T=r(i.buffer,l[d-j],c[d-j],i.position-(l[d]-l[d-j]),w);u=e.repeat(" ",a.indent)+t((i.line-j+1).toString(),g)+" | "+T.str+`
`+u;}let _=r(i.buffer,l[d],c[d],i.position,w);u+=e.repeat(" ",a.indent)+t((i.line+1).toString(),g)+" | "+_.str+`
`,u+=e.repeat("-",a.indent+g+3+_.pos)+`^
`;for(let j=1;j<=a.linesAfter&&!(d+j>=c.length);j++){let T=r(i.buffer,l[d+j],c[d+j],i.position-(l[d]-l[d+j]),w);u+=e.repeat(" ",a.indent)+t((i.line+j+1).toString(),g)+" | "+T.str+`
`;}return u.replace(/\n$/,"")}return rr=n,rr}var nr,En;function ae(){if(En)return nr;En=1;let e=ct(),r=["kind","multi","resolve","construct","instanceOf","predicate","represent","representName","defaultStyle","styleAliases"],t=["scalar","sequence","mapping"];function n(a){let s={};return a!==null&&Object.keys(a).forEach(function(l){a[l].forEach(function(c){s[String(c)]=l;});}),s}function i(a,s){if(s=s||{},Object.keys(s).forEach(function(l){if(r.indexOf(l)===-1)throw new e('Unknown option "'+l+'" is met in definition of "'+a+'" YAML type.')}),this.options=s,this.tag=a,this.kind=s.kind||null,this.resolve=s.resolve||function(){return  true},this.construct=s.construct||function(l){return l},this.instanceOf=s.instanceOf||null,this.predicate=s.predicate||null,this.represent=s.represent||null,this.representName=s.representName||null,this.defaultStyle=s.defaultStyle||null,this.multi=s.multi||false,this.styleAliases=n(s.styleAliases||null),t.indexOf(this.kind)===-1)throw new e('Unknown kind "'+this.kind+'" is specified for "'+a+'" YAML type.')}return nr=i,nr}var ir,On;function ei(){if(On)return ir;On=1;let e=ct(),r=ae();function t(a,s){let l=[];return a[s].forEach(function(c){let p=l.length;l.forEach(function(d,u){d.tag===c.tag&&d.kind===c.kind&&d.multi===c.multi&&(p=u);}),l[p]=c;}),l}function n(){let a={scalar:{},sequence:{},mapping:{},fallback:{},multi:{scalar:[],sequence:[],mapping:[],fallback:[]}};function s(l){l.multi?(a.multi[l.kind].push(l),a.multi.fallback.push(l)):a[l.kind][l.tag]=a.fallback[l.tag]=l;}for(let l=0,c=arguments.length;l<c;l+=1)arguments[l].forEach(s);return a}function i(a){return this.extend(a)}return i.prototype.extend=function(s){let l=[],c=[];if(s instanceof r)c.push(s);else if(Array.isArray(s))c=c.concat(s);else if(s&&(Array.isArray(s.implicit)||Array.isArray(s.explicit)))s.implicit&&(l=l.concat(s.implicit)),s.explicit&&(c=c.concat(s.explicit));else throw new e("Schema.extend argument should be a Type, [ Type ], or a schema definition ({ implicit: [...], explicit: [...] })");l.forEach(function(d){if(!(d instanceof r))throw new e("Specified list of YAML types (or a single Type object) contains a non-Type object.");if(d.loadKind&&d.loadKind!=="scalar")throw new e("There is a non-scalar type in the implicit list of a schema. Implicit resolving of such types is not supported.");if(d.multi)throw new e("There is a multi type in the implicit list of a schema. Multi tags can only be listed as explicit.")}),c.forEach(function(d){if(!(d instanceof r))throw new e("Specified list of YAML types (or a single Type object) contains a non-Type object.")});let p=Object.create(i.prototype);return p.implicit=(this.implicit||[]).concat(l),p.explicit=(this.explicit||[]).concat(c),p.compiledImplicit=t(p,"implicit"),p.compiledExplicit=t(p,"explicit"),p.compiledTypeMap=n(p.compiledImplicit,p.compiledExplicit),p},ir=i,ir}var or,Rn;function ti(){if(Rn)return or;Rn=1;let e=ae();return or=new e("tag:yaml.org,2002:str",{kind:"scalar",construct:function(r){return r!==null?r:""}}),or}var ar,Nn;function ri(){if(Nn)return ar;Nn=1;let e=ae();return ar=new e("tag:yaml.org,2002:seq",{kind:"sequence",construct:function(r){return r!==null?r:[]}}),ar}var sr,zn;function ni(){if(zn)return sr;zn=1;let e=ae();return sr=new e("tag:yaml.org,2002:map",{kind:"mapping",construct:function(r){return r!==null?r:{}}}),sr}var lr,Mn;function ii(){if(Mn)return lr;Mn=1;let e=ei();return lr=new e({explicit:[ti(),ri(),ni()]}),lr}var pr,Dn;function oi(){if(Dn)return pr;Dn=1;let e=ae();function r(i){if(i===null)return  true;let a=i.length;return a===1&&i==="~"||a===4&&(i==="null"||i==="Null"||i==="NULL")}function t(){return null}function n(i){return i===null}return pr=new e("tag:yaml.org,2002:null",{kind:"scalar",resolve:r,construct:t,predicate:n,represent:{canonical:function(){return "~"},lowercase:function(){return "null"},uppercase:function(){return "NULL"},camelcase:function(){return "Null"},empty:function(){return ""}},defaultStyle:"lowercase"}),pr}var cr,Fn;function ai(){if(Fn)return cr;Fn=1;let e=ae();function r(i){if(i===null)return  false;let a=i.length;return a===4&&(i==="true"||i==="True"||i==="TRUE")||a===5&&(i==="false"||i==="False"||i==="FALSE")}function t(i){return i==="true"||i==="True"||i==="TRUE"}function n(i){return Object.prototype.toString.call(i)==="[object Boolean]"}return cr=new e("tag:yaml.org,2002:bool",{kind:"scalar",resolve:r,construct:t,predicate:n,represent:{lowercase:function(i){return i?"true":"false"},uppercase:function(i){return i?"TRUE":"FALSE"},camelcase:function(i){return i?"True":"False"}},defaultStyle:"lowercase"}),cr}var fr,Ln;function si(){if(Ln)return fr;Ln=1;let e=pt(),r=ae();function t(p){return p>=48&&p<=57||p>=65&&p<=70||p>=97&&p<=102}function n(p){return p>=48&&p<=55}function i(p){return p>=48&&p<=57}function a(p){if(p===null)return  false;let d=p.length,u=0,g=false;if(!d)return  false;let w=p[u];if((w==="-"||w==="+")&&(w=p[++u]),w==="0"){if(u+1===d)return  true;if(w=p[++u],w==="b"){for(u++;u<d;u++){if(w=p[u],w!=="0"&&w!=="1")return  false;g=true;}return g&&isFinite(s(p))}if(w==="x"){for(u++;u<d;u++){if(!t(p.charCodeAt(u)))return  false;g=true;}return g&&isFinite(s(p))}if(w==="o"){for(u++;u<d;u++){if(!n(p.charCodeAt(u)))return  false;g=true;}return g&&isFinite(s(p))}}for(;u<d;u++){if(!i(p.charCodeAt(u)))return  false;g=true;}return g?isFinite(s(p)):false}function s(p){let d=p,u=1,g=d[0];if((g==="-"||g==="+")&&(g==="-"&&(u=-1),d=d.slice(1),g=d[0]),d==="0")return 0;if(g==="0"){if(d[1]==="b")return u*parseInt(d.slice(2),2);if(d[1]==="x")return u*parseInt(d.slice(2),16);if(d[1]==="o")return u*parseInt(d.slice(2),8)}return u*parseInt(d,10)}function l(p){return s(p)}function c(p){return Object.prototype.toString.call(p)==="[object Number]"&&p%1===0&&!e.isNegativeZero(p)}return fr=new r("tag:yaml.org,2002:int",{kind:"scalar",resolve:a,construct:l,predicate:c,represent:{binary:function(p){return p>=0?"0b"+p.toString(2):"-0b"+p.toString(2).slice(1)},octal:function(p){return p>=0?"0o"+p.toString(8):"-0o"+p.toString(8).slice(1)},decimal:function(p){return p.toString(10)},hexadecimal:function(p){return p>=0?"0x"+p.toString(16).toUpperCase():"-0x"+p.toString(16).toUpperCase().slice(1)}},defaultStyle:"decimal",styleAliases:{binary:[2,"bin"],octal:[8,"oct"],decimal:[10,"dec"],hexadecimal:[16,"hex"]}}),fr}var dr,qn;function li(){if(qn)return dr;qn=1;let e=pt(),r=ae(),t=new RegExp("^(?:[-+]?(?:[0-9]+)(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$"),n=new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");function i(p){return p===null||!t.test(p)?false:isFinite(parseFloat(p,10))?true:n.test(p)}function a(p){let d=p.toLowerCase(),u=d[0]==="-"?-1:1;return "+-".indexOf(d[0])>=0&&(d=d.slice(1)),d===".inf"?u===1?Number.POSITIVE_INFINITY:Number.NEGATIVE_INFINITY:d===".nan"?NaN:u*parseFloat(d,10)}let s=/^[-+]?[0-9]+e/;function l(p,d){if(isNaN(p))switch(d){case "lowercase":return ".nan";case "uppercase":return ".NAN";case "camelcase":return ".NaN"}else if(Number.POSITIVE_INFINITY===p)switch(d){case "lowercase":return ".inf";case "uppercase":return ".INF";case "camelcase":return ".Inf"}else if(Number.NEGATIVE_INFINITY===p)switch(d){case "lowercase":return "-.inf";case "uppercase":return "-.INF";case "camelcase":return "-.Inf"}else if(e.isNegativeZero(p))return "-0.0";let u=p.toString(10);return s.test(u)?u.replace("e",".e"):u}function c(p){return Object.prototype.toString.call(p)==="[object Number]"&&(p%1!==0||e.isNegativeZero(p))}return dr=new r("tag:yaml.org,2002:float",{kind:"scalar",resolve:i,construct:a,predicate:c,represent:l,defaultStyle:"lowercase"}),dr}var ur,Wn;function pi(){return Wn||(Wn=1,ur=ii().extend({implicit:[oi(),ai(),si(),li()]})),ur}var mr,Hn;function ci(){return Hn||(Hn=1,mr=pi()),mr}var gr,Bn;function fi(){if(Bn)return gr;Bn=1;let e=ae(),r=new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9])-([0-9][0-9])$"),t=new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:[Tt]|[ \\t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\\.([0-9]*))?(?:[ \\t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?$");function n(s){return s===null?false:r.exec(s)!==null||t.exec(s)!==null}function i(s){let l=0,c=null,p=r.exec(s);if(p===null&&(p=t.exec(s)),p===null)throw new Error("Date resolve error");let d=+p[1],u=+p[2]-1,g=+p[3];if(!p[4])return new Date(Date.UTC(d,u,g));let w=+p[4],_=+p[5],j=+p[6];if(p[7]){for(l=p[7].slice(0,3);l.length<3;)l+="0";l=+l;}if(p[9]){let O=+p[10],z=+(p[11]||0);c=(O*60+z)*6e4,p[9]==="-"&&(c=-c);}let T=new Date(Date.UTC(d,u,g,w,_,j,l));return c&&T.setTime(T.getTime()-c),T}function a(s){return s.toISOString()}return gr=new e("tag:yaml.org,2002:timestamp",{kind:"scalar",resolve:n,construct:i,instanceOf:Date,represent:a}),gr}var hr,Un;function di(){if(Un)return hr;Un=1;let e=ae();function r(t){return t==="<<"||t===null}return hr=new e("tag:yaml.org,2002:merge",{kind:"scalar",resolve:r}),hr}var wr,Vn;function ui(){if(Vn)return wr;Vn=1;let e=ae(),r=`ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=
\r`;function t(s){if(s===null)return  false;let l=0,c=s.length,p=r;for(let d=0;d<c;d++){let u=p.indexOf(s.charAt(d));if(!(u>64)){if(u<0)return  false;l+=6;}}return l%8===0}function n(s){let l=s.replace(/[\r\n=]/g,""),c=l.length,p=r,d=0,u=[];for(let w=0;w<c;w++)w%4===0&&w&&(u.push(d>>16&255),u.push(d>>8&255),u.push(d&255)),d=d<<6|p.indexOf(l.charAt(w));let g=c%4*6;return g===0?(u.push(d>>16&255),u.push(d>>8&255),u.push(d&255)):g===18?(u.push(d>>10&255),u.push(d>>2&255)):g===12&&u.push(d>>4&255),new Uint8Array(u)}function i(s){let l="",c=0,p=s.length,d=r;for(let g=0;g<p;g++)g%3===0&&g&&(l+=d[c>>18&63],l+=d[c>>12&63],l+=d[c>>6&63],l+=d[c&63]),c=(c<<8)+s[g];let u=p%3;return u===0?(l+=d[c>>18&63],l+=d[c>>12&63],l+=d[c>>6&63],l+=d[c&63]):u===2?(l+=d[c>>10&63],l+=d[c>>4&63],l+=d[c<<2&63],l+=d[64]):u===1&&(l+=d[c>>2&63],l+=d[c<<4&63],l+=d[64],l+=d[64]),l}function a(s){return Object.prototype.toString.call(s)==="[object Uint8Array]"}return wr=new e("tag:yaml.org,2002:binary",{kind:"scalar",resolve:t,construct:n,predicate:a,represent:i}),wr}var yr,Kn;function mi(){if(Kn)return yr;Kn=1;let e=ae(),r=Object.prototype.hasOwnProperty,t=Object.prototype.toString;function n(a){if(a===null)return  true;let s={},l=a;for(let c=0,p=l.length;c<p;c+=1){let d=l[c],u=false;if(t.call(d)!=="[object Object]")return  false;let g;for(g in d)if(r.call(d,g))if(!u)u=true;else return  false;if(!u||r.call(s,g))return  false;Object.defineProperty(s,g,{value:true});}return  true}function i(a){return a!==null?a:[]}return yr=new e("tag:yaml.org,2002:omap",{kind:"sequence",resolve:n,construct:i}),yr}var br,Yn;function gi(){if(Yn)return br;Yn=1;let e=ae(),r=Object.prototype.toString;function t(i){if(i===null)return  true;let a=i,s=new Array(a.length);for(let l=0,c=a.length;l<c;l+=1){let p=a[l];if(r.call(p)!=="[object Object]")return  false;let d=Object.keys(p);if(d.length!==1)return  false;s[l]=[d[0],p[d[0]]];}return  true}function n(i){if(i===null)return [];let a=i,s=new Array(a.length);for(let l=0,c=a.length;l<c;l+=1){let p=a[l],d=Object.keys(p);s[l]=[d[0],p[d[0]]];}return s}return br=new e("tag:yaml.org,2002:pairs",{kind:"sequence",resolve:t,construct:n}),br}var xr,Gn;function hi(){if(Gn)return xr;Gn=1;let e=ae(),r=Object.prototype.hasOwnProperty;function t(i){if(i===null)return  true;let a=i;for(let s in a)if(r.call(a,s)&&a[s]!==null)return  false;return  true}function n(i){return i!==null?i:{}}return xr=new e("tag:yaml.org,2002:set",{kind:"mapping",resolve:t,construct:n}),xr}var vr,Xn;function $r(){return Xn||(Xn=1,vr=ci().extend({implicit:[fi(),di()],explicit:[ui(),mi(),gi(),hi()]})),vr}var Jn;function ll(){if(Jn)return It;Jn=1;let e=pt(),r=ct(),t=sl(),n=$r(),i=Object.prototype.hasOwnProperty,a=1,s=2,l=3,c=4,p=1,d=2,u=3,g=/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/,w=/[\x85\u2028\u2029]/,_=/[,\[\]{}]/,j=/^(?:!|!!|![0-9A-Za-z-]+!)$/,T=/^(?:!|[^,\[\]{}])(?:%[0-9a-f]{2}|[0-9a-z\-#;/?:@&=+$,_.!~*'()\[\]])*$/i;function O(o){return Object.prototype.toString.call(o)}function z(o){return o===10||o===13}function q(o){return o===9||o===32}function F(o){return o===9||o===32||o===10||o===13}function I(o){return o===44||o===91||o===93||o===123||o===125}function N(o){if(o>=48&&o<=57)return o-48;let m=o|32;return m>=97&&m<=102?m-97+10:-1}function B(o){return o===120?2:o===117?4:o===85?8:0}function V(o){return o>=48&&o<=57?o-48:-1}function K(o){switch(o){case 48:return "\0";case 97:return "\x07";case 98:return "\b";case 116:return "	";case 9:return "	";case 110:return `
`;case 118:return "\v";case 102:return "\f";case 114:return "\r";case 101:return "\x1B";case 32:return " ";case 34:return '"';case 47:return "/";case 92:return "\\";case 78:return "\x85";case 95:return "\xA0";case 76:return "\u2028";case 80:return "\u2029";default:return ""}}function J(o){return o<=65535?String.fromCharCode(o):String.fromCharCode((o-65536>>10)+55296,(o-65536&1023)+56320)}function U(o,m,v){m==="__proto__"?Object.defineProperty(o,m,{configurable:true,enumerable:true,writable:true,value:v}):o[m]=v;}let L=new Array(256),G=new Array(256);for(let o=0;o<256;o++)L[o]=K(o)?1:0,G[o]=K(o);function Y(o,m){this.input=o,this.filename=m.filename||null,this.schema=m.schema||n,this.onWarning=m.onWarning||null,this.legacy=m.legacy||false,this.json=m.json||false,this.listener=m.listener||null,this.maxDepth=typeof m.maxDepth=="number"?m.maxDepth:100,this.maxTotalMergeKeys=typeof m.maxTotalMergeKeys=="number"?m.maxTotalMergeKeys:1e4,this.implicitTypes=this.schema.compiledImplicit,this.typeMap=this.schema.compiledTypeMap,this.length=o.length,this.position=0,this.line=0,this.lineStart=0,this.lineIndent=0,this.depth=0,this.totalMergeKeys=0,this.firstTabInLine=-1,this.documents=[],this.anchorMapTransactions=[];}function fe(o,m){let v={name:o.filename,buffer:o.input.slice(0,-1),position:o.position,line:o.line,column:o.position-o.lineStart};return v.snippet=t(v),new r(m,v)}function C(o,m){throw fe(o,m)}function de(o,m){o.onWarning&&o.onWarning.call(null,fe(o,m));}function pe(o,m,v){let k=o.anchorMapTransactions;if(k.length!==0){let b=k[k.length-1];i.call(b,m)||(b[m]={existed:i.call(o.anchorMap,m),value:o.anchorMap[m]});}o.anchorMap[m]=v;}function Me(o){o.anchorMapTransactions.push(Object.create(null));}function ge(o){let m=o.anchorMapTransactions.pop(),v=o.anchorMapTransactions;if(v.length===0)return;let k=v[v.length-1],b=Object.keys(m);for(let f=0,h=b.length;f<h;f+=1){let y=b[f];i.call(k,y)||(k[y]=m[y]);}}function it(o){let m=o.anchorMapTransactions.pop(),v=Object.keys(m);for(let k=v.length-1;k>=0;k-=1){let b=m[v[k]];b.existed?o.anchorMap[v[k]]=b.value:delete o.anchorMap[v[k]];}}function De(o){return {position:o.position,line:o.line,lineStart:o.lineStart,lineIndent:o.lineIndent,firstTabInLine:o.firstTabInLine,tag:o.tag,anchor:o.anchor,kind:o.kind,result:o.result}}function _e(o,m){o.position=m.position,o.line=m.line,o.lineStart=m.lineStart,o.lineIndent=m.lineIndent,o.firstTabInLine=m.firstTabInLine,o.tag=m.tag,o.anchor=m.anchor,o.kind=m.kind,o.result=m.result;}let Be={YAML:function(m,v,k){m.version!==null&&C(m,"duplication of %YAML directive"),k.length!==1&&C(m,"YAML directive accepts exactly one argument");let b=/^([0-9]+)\.([0-9]+)$/.exec(k[0]);b===null&&C(m,"ill-formed argument of the YAML directive");let f=parseInt(b[1],10),h=parseInt(b[2],10);f!==1&&C(m,"unacceptable YAML version of the document"),m.version=k[0],m.checkLineBreaks=h<2,h!==1&&h!==2&&de(m,"unsupported YAML version of the document");},TAG:function(m,v,k){let b;k.length!==2&&C(m,"TAG directive accepts exactly two arguments");let f=k[0];b=k[1],j.test(f)||C(m,"ill-formed tag handle (first argument) of the TAG directive"),i.call(m.tagMap,f)&&C(m,'there is a previously declared suffix for "'+f+'" tag handle'),T.test(b)||C(m,"ill-formed tag prefix (second argument) of the TAG directive");try{b=decodeURIComponent(b);}catch{C(m,"tag prefix is malformed: "+b);}m.tagMap[f]=b;}};function oe(o,m,v,k){if(m<v){let b=o.input.slice(m,v);if(k)for(let f=0,h=b.length;f<h;f+=1){let y=b.charCodeAt(f);y===9||y>=32&&y<=1114111||C(o,"expected valid JSON character");}else g.test(b)&&C(o,"the stream contains non-printable characters");o.result+=b;}}function he(o){o.totalMergeKeys++,o.maxTotalMergeKeys!==-1&&o.totalMergeKeys>o.maxTotalMergeKeys&&C(o,"merge keys exceeded maxTotalMergeKeys ("+o.maxTotalMergeKeys+")");}function Fe(o,m,v,k){e.isObject(v)||C(o,"cannot merge mappings; the provided source object is unacceptable"),he(o);let b=Object.keys(v);for(let f=0,h=b.length;f<h;f+=1){let y=b[f];he(o),i.call(m,y)||(U(m,y,v[y]),k[y]=true);}}function ue(o,m,v,k,b,f,h,y,$){if(Array.isArray(b)){b=Array.prototype.slice.call(b);for(let S=0,A=b.length;S<A;S+=1)Array.isArray(b[S])&&C(o,"nested arrays are not supported inside keys"),typeof b=="object"&&O(b[S])==="[object Object]"&&(b[S]="[object Object]");}if(typeof b=="object"&&O(b)==="[object Object]"&&(b="[object Object]"),b=String(b),m===null&&(m={}),k==="tag:yaml.org,2002:merge")if(Array.isArray(f)){f.length>100&&C(o,"abnormal merge sequence size");for(let S=0,A=f.length;S<A;S+=1)Fe(o,m,f[S],v);}else Fe(o,m,f,v);else !o.json&&!i.call(v,b)&&i.call(m,b)&&(o.line=h||o.line,o.lineStart=y||o.lineStart,o.position=$||o.position,C(o,"duplicated mapping key")),U(m,b,f),delete v[b];return m}function Le(o){let m=o.input.charCodeAt(o.position);m===10?o.position++:m===13?(o.position++,o.input.charCodeAt(o.position)===10&&o.position++):C(o,"a line break is expected"),o.line+=1,o.lineStart=o.position,o.firstTabInLine=-1;}function Z(o,m,v){let k=0,b=o.input.charCodeAt(o.position);for(;b!==0;){for(;q(b);)b===9&&o.firstTabInLine===-1&&(o.firstTabInLine=o.position),b=o.input.charCodeAt(++o.position);if(m&&b===35)do b=o.input.charCodeAt(++o.position);while(b!==10&&b!==13&&b!==0);if(z(b))for(Le(o),b=o.input.charCodeAt(o.position),k++,o.lineIndent=0;b===32;)o.lineIndent++,b=o.input.charCodeAt(++o.position);else break}return v!==-1&&k!==0&&o.lineIndent<v&&de(o,"deficient indentation"),k}function we(o){let m=o.position,v=o.input.charCodeAt(m);return !!((v===45||v===46)&&v===o.input.charCodeAt(m+1)&&v===o.input.charCodeAt(m+2)&&(m+=3,v=o.input.charCodeAt(m),v===0||F(v)))}function Ue(o,m){m===1?o.result+=" ":m>1&&(o.result+=e.repeat(`
`,m-1));}function kt(o,m,v){let k,b,f,h,y,$,S=o.kind,A=o.result,x=o.input.charCodeAt(o.position);if(F(x)||I(x)||x===35||x===38||x===42||x===33||x===124||x===62||x===39||x===34||x===37||x===64||x===96)return  false;if(x===63||x===45){let P=o.input.charCodeAt(o.position+1);if(F(P)||v&&I(P))return  false}for(o.kind="scalar",o.result="",k=b=o.position,f=false;x!==0;){if(x===58){let P=o.input.charCodeAt(o.position+1);if(F(P)||v&&I(P))break}else if(x===35){let P=o.input.charCodeAt(o.position-1);if(F(P))break}else {if(o.position===o.lineStart&&we(o)||v&&I(x))break;if(z(x))if(h=o.line,y=o.lineStart,$=o.lineIndent,Z(o,false,-1),o.lineIndent>=m){f=true,x=o.input.charCodeAt(o.position);continue}else {o.position=b,o.line=h,o.lineStart=y,o.lineIndent=$;break}}f&&(oe(o,k,b,false),Ue(o,o.line-h),k=b=o.position,f=false),q(x)||(b=o.position+1),x=o.input.charCodeAt(++o.position);}return oe(o,k,b,false),o.result?true:(o.kind=S,o.result=A,false)}function ot(o,m){let v,k,b=o.input.charCodeAt(o.position);if(b!==39)return  false;for(o.kind="scalar",o.result="",o.position++,v=k=o.position;(b=o.input.charCodeAt(o.position))!==0;)if(b===39)if(oe(o,v,o.position,true),b=o.input.charCodeAt(++o.position),b===39)v=o.position,o.position++,k=o.position;else return  true;else z(b)?(oe(o,v,k,true),Ue(o,Z(o,false,m)),v=k=o.position):o.position===o.lineStart&&we(o)?C(o,"unexpected end of the document within a single quoted scalar"):(o.position++,q(b)||(k=o.position));C(o,"unexpected end of the stream within a single quoted scalar");}function $t(o,m){let v,k,b,f=o.input.charCodeAt(o.position);if(f!==34)return  false;for(o.kind="scalar",o.result="",o.position++,v=k=o.position;(f=o.input.charCodeAt(o.position))!==0;){if(f===34)return oe(o,v,o.position,true),o.position++,true;if(f===92){if(oe(o,v,o.position,true),f=o.input.charCodeAt(++o.position),z(f))Z(o,false,m);else if(f<256&&L[f])o.result+=G[f],o.position++;else if((b=B(f))>0){let h=b,y=0;for(;h>0;h--)f=o.input.charCodeAt(++o.position),(b=N(f))>=0?y=(y<<4)+b:C(o,"expected hexadecimal character");o.result+=J(y),o.position++;}else C(o,"unknown escape sequence");v=k=o.position;}else z(f)?(oe(o,v,k,true),Ue(o,Z(o,false,m)),v=k=o.position):o.position===o.lineStart&&we(o)?C(o,"unexpected end of the document within a double quoted scalar"):(o.position++,q(f)||(k=o.position));}C(o,"unexpected end of the stream within a double quoted scalar");}function St(o,m){let v=true,k,b,f,h=o.tag,y,$=o.anchor,S,A,x,P,E=Object.create(null),M,D,W,H=o.input.charCodeAt(o.position);if(H===91)S=93,P=false,y=[];else if(H===123)S=125,P=true,y={};else return  false;for(o.anchor!==null&&pe(o,o.anchor,y),H=o.input.charCodeAt(++o.position);H!==0;){if(Z(o,true,m),H=o.input.charCodeAt(o.position),H===S)return o.position++,o.tag=h,o.anchor=$,o.kind=P?"mapping":"sequence",o.result=y,true;if(v?H===44&&C(o,"expected the node content, but found ','"):C(o,"missed comma between flow collection entries"),D=M=W=null,A=x=false,H===63){let je=o.input.charCodeAt(o.position+1);F(je)&&(A=x=true,o.position++,Z(o,true,m));}k=o.line,b=o.lineStart,f=o.position,Te(o,m,a,false,true),D=o.tag,M=o.result,Z(o,true,m),H=o.input.charCodeAt(o.position),(x||o.line===k)&&H===58&&(A=true,H=o.input.charCodeAt(++o.position),Z(o,true,m),Te(o,m,a,false,true),W=o.result),P?ue(o,y,E,D,M,W,k,b,f):A?y.push(ue(o,null,E,D,M,W,k,b,f)):y.push(M),Z(o,true,m),H=o.input.charCodeAt(o.position),H===44?(v=true,H=o.input.charCodeAt(++o.position)):v=false;}C(o,"unexpected end of the stream within a flow collection");}function Pe(o,m){let v,k=p,b=false,f=false,h=m,y=0,$=false,S,A=o.input.charCodeAt(o.position);if(A===124)v=false;else if(A===62)v=true;else return  false;for(o.kind="scalar",o.result="";A!==0;)if(A=o.input.charCodeAt(++o.position),A===43||A===45)p===k?k=A===43?u:d:C(o,"repeat of a chomping mode identifier");else if((S=V(A))>=0)S===0?C(o,"bad explicit indentation width of a block scalar; it cannot be less than one"):f?C(o,"repeat of an indentation width identifier"):(h=m+S-1,f=true);else break;if(q(A)){do A=o.input.charCodeAt(++o.position);while(q(A));if(A===35)do A=o.input.charCodeAt(++o.position);while(!z(A)&&A!==0)}for(;A!==0;){for(Le(o),o.lineIndent=0,A=o.input.charCodeAt(o.position);(!f||o.lineIndent<h)&&A===32;)o.lineIndent++,A=o.input.charCodeAt(++o.position);if(!f&&o.lineIndent>h&&(h=o.lineIndent),z(A)){y++;continue}if(!f&&h===0&&C(o,"missing indentation for block scalar"),o.lineIndent<h){k===u?o.result+=e.repeat(`
`,b?1+y:y):k===p&&b&&(o.result+=`
`);break}v?q(A)?($=true,o.result+=e.repeat(`
`,b?1+y:y)):$?($=false,o.result+=e.repeat(`
`,y+1)):y===0?b&&(o.result+=" "):o.result+=e.repeat(`
`,y):o.result+=e.repeat(`
`,b?1+y:y),b=true,f=true,y=0;let x=o.position;for(;!z(A)&&A!==0;)A=o.input.charCodeAt(++o.position);oe(o,x,o.position,false);}return  true}function At(o,m){let v=o.tag,k=o.anchor,b=[],f=false;if(o.firstTabInLine!==-1)return  false;o.anchor!==null&&pe(o,o.anchor,b);let h=o.input.charCodeAt(o.position);for(;h!==0&&(o.firstTabInLine!==-1&&(o.position=o.firstTabInLine,C(o,"tab characters must not be used in indentation")),h===45);){let y=o.input.charCodeAt(o.position+1);if(!F(y))break;if(f=true,o.position++,Z(o,true,-1)&&o.lineIndent<=m){b.push(null),h=o.input.charCodeAt(o.position);continue}let $=o.line;if(Te(o,m,l,false,true),b.push(o.result),Z(o,true,-1),h=o.input.charCodeAt(o.position),(o.line===$||o.lineIndent>m)&&h!==0)C(o,"bad indentation of a sequence entry");else if(o.lineIndent<m)break}return f?(o.tag=v,o.anchor=k,o.kind="sequence",o.result=b,true):false}function _t(o,m,v){let k,b,f,h,y=o.tag,$=o.anchor,S={},A=Object.create(null),x=null,P=null,E=null,M=false,D=false;if(o.firstTabInLine!==-1)return  false;o.anchor!==null&&pe(o,o.anchor,S);let W=o.input.charCodeAt(o.position);for(;W!==0;){!M&&o.firstTabInLine!==-1&&(o.position=o.firstTabInLine,C(o,"tab characters must not be used in indentation"));let H=o.input.charCodeAt(o.position+1),je=o.line;if((W===63||W===58)&&F(H))W===63?(M&&(ue(o,S,A,x,P,null,b,f,h),x=P=E=null),D=true,M=true,k=true):M?(M=false,k=true):C(o,"incomplete explicit mapping pair; a key node is missed; or followed by a non-tabulated empty line"),o.position+=1,W=H;else {if(b=o.line,f=o.lineStart,h=o.position,!Te(o,v,s,false,true))break;if(o.line===je){for(W=o.input.charCodeAt(o.position);q(W);)W=o.input.charCodeAt(++o.position);if(W===58)W=o.input.charCodeAt(++o.position),F(W)||C(o,"a whitespace character is expected after the key-value separator within a block mapping"),M&&(ue(o,S,A,x,P,null,b,f,h),x=P=E=null),D=true,M=false,k=false,x=o.tag,P=o.result;else if(D)C(o,"can not read an implicit mapping pair; a colon is missed");else return o.tag=y,o.anchor=$,true}else if(D)C(o,"can not read a block mapping entry; a multiline key may not be an implicit key");else return o.tag=y,o.anchor=$,true}if((o.line===je||o.lineIndent>m)&&(M&&(b=o.line,f=o.lineStart,h=o.position),Te(o,m,c,true,k)&&(M?P=o.result:E=o.result),M||(ue(o,S,A,x,P,E,b,f,h),x=P=E=null),Z(o,true,-1),W=o.input.charCodeAt(o.position)),(o.line===je||o.lineIndent>m)&&W!==0)C(o,"bad indentation of a mapping entry");else if(o.lineIndent<m)break}return M&&ue(o,S,A,x,P,null,b,f,h),D&&(o.tag=y,o.anchor=$,o.kind="mapping",o.result=S),D}function Pt(o){let m=false,v=false,k,b,f=o.input.charCodeAt(o.position);if(f!==33)return  false;o.tag!==null&&C(o,"duplication of a tag property"),f=o.input.charCodeAt(++o.position),f===60?(m=true,f=o.input.charCodeAt(++o.position)):f===33?(v=true,k="!!",f=o.input.charCodeAt(++o.position)):k="!";let h=o.position;if(m){do f=o.input.charCodeAt(++o.position);while(f!==0&&f!==62);o.position<o.length?(b=o.input.slice(h,o.position),f=o.input.charCodeAt(++o.position)):C(o,"unexpected end of the stream within a verbatim tag");}else {for(;f!==0&&!F(f);)f===33&&(v?C(o,"tag suffix cannot contain exclamation marks"):(k=o.input.slice(h-1,o.position+1),j.test(k)||C(o,"named tag handle cannot contain such characters"),v=true,h=o.position+1)),f=o.input.charCodeAt(++o.position);b=o.input.slice(h,o.position),_.test(b)&&C(o,"tag suffix cannot contain flow indicator characters");}b&&!T.test(b)&&C(o,"tag name cannot contain such characters: "+b);try{b=decodeURIComponent(b);}catch{C(o,"tag name is malformed: "+b);}return m?o.tag=b:i.call(o.tagMap,k)?o.tag=o.tagMap[k]+b:k==="!"?o.tag="!"+b:k==="!!"?o.tag="tag:yaml.org,2002:"+b:C(o,'undeclared tag handle "'+k+'"'),true}function Tt(o){let m=o.input.charCodeAt(o.position);if(m!==38)return  false;o.anchor!==null&&C(o,"duplication of an anchor property"),m=o.input.charCodeAt(++o.position);let v=o.position;for(;m!==0&&!F(m)&&!I(m);)m=o.input.charCodeAt(++o.position);return o.position===v&&C(o,"name of an anchor node must contain at least one character"),o.anchor=o.input.slice(v,o.position),true}function Jt(o){let m=o.input.charCodeAt(o.position);if(m!==42)return  false;m=o.input.charCodeAt(++o.position);let v=o.position;for(;m!==0&&!F(m)&&!I(m);)m=o.input.charCodeAt(++o.position);o.position===v&&C(o,"name of an alias node must contain at least one character");let k=o.input.slice(v,o.position);return i.call(o.anchorMap,k)||C(o,'unidentified alias "'+k+'"'),o.result=o.anchorMap[k],Z(o,true,-1),true}function jt(o,m,v,k){let b=De(o);return Me(o),_e(o,m),o.tag=null,o.anchor=null,o.kind=null,o.result=null,_t(o,v,k)&&o.kind==="mapping"?(ge(o),true):(it(o),_e(o,b),false)}function Te(o,m,v,k,b){let f,h,y=1,$=false,S=false,A=null,x,P,E;o.depth>=o.maxDepth&&C(o,"nesting exceeded maxDepth ("+o.maxDepth+")"),o.depth+=1,o.listener!==null&&o.listener("open",o),o.tag=null,o.anchor=null,o.kind=null,o.result=null;let M=f=h=c===v||l===v;if(k&&Z(o,true,-1)&&($=true,o.lineIndent>m?y=1:o.lineIndent===m?y=0:o.lineIndent<m&&(y=-1)),y===1)for(;;){let D=o.input.charCodeAt(o.position),W=De(o);if($&&(D===33&&o.tag!==null||D===38&&o.anchor!==null)||!Pt(o)&&!Tt(o))break;A===null&&(A=W),Z(o,true,-1)?($=true,h=M,o.lineIndent>m?y=1:o.lineIndent===m?y=0:o.lineIndent<m&&(y=-1)):h=false;}if(h&&(h=$||b),y===1||c===v)if(a===v||s===v?P=m:P=m+1,E=o.position-o.lineStart,y===1)if(h&&(At(o,E)||_t(o,E,P))||St(o,P))S=true;else {let D=o.input.charCodeAt(o.position);A!==null&&M&&!h&&D!==124&&D!==62&&jt(o,A,A.position-A.lineStart,P)||f&&Pe(o,P)||ot(o,P)||$t(o,P)?S=true:Jt(o)?(S=true,(o.tag!==null||o.anchor!==null)&&C(o,"alias node should not have any properties")):kt(o,P,a===v)&&(S=true,o.tag===null&&(o.tag="?")),o.anchor!==null&&pe(o,o.anchor,o.result);}else y===0&&(S=h&&At(o,E));if(o.tag===null)o.anchor!==null&&pe(o,o.anchor,o.result);else if(o.tag==="?"){o.result!==null&&o.kind!=="scalar"&&C(o,'unacceptable node kind for !<?> tag; it should be "scalar", not "'+o.kind+'"');for(let D=0,W=o.implicitTypes.length;D<W;D+=1)if(x=o.implicitTypes[D],x.resolve(o.result)){o.result=x.construct(o.result),o.tag=x.tag,o.anchor!==null&&pe(o,o.anchor,o.result);break}}else if(o.tag!=="!"){if(i.call(o.typeMap[o.kind||"fallback"],o.tag))x=o.typeMap[o.kind||"fallback"][o.tag];else {x=null;let D=o.typeMap.multi[o.kind||"fallback"];for(let W=0,H=D.length;W<H;W+=1)if(o.tag.slice(0,D[W].tag.length)===D[W].tag){x=D[W];break}}x||C(o,"unknown tag !<"+o.tag+">"),o.result!==null&&x.kind!==o.kind&&C(o,"unacceptable node kind for !<"+o.tag+'> tag; it should be "'+x.kind+'", not "'+o.kind+'"'),x.resolve(o.result,o.tag)?(o.result=x.construct(o.result,o.tag),o.anchor!==null&&pe(o,o.anchor,o.result)):C(o,"cannot resolve a node with !<"+o.tag+"> explicit tag");}return o.listener!==null&&o.listener("close",o),o.depth-=1,o.tag!==null||o.anchor!==null||S}function Zt(o){let m=o.position,v=false,k;for(o.version=null,o.checkLineBreaks=o.legacy,o.tagMap=Object.create(null),o.anchorMap=Object.create(null);(k=o.input.charCodeAt(o.position))!==0&&(Z(o,true,-1),k=o.input.charCodeAt(o.position),!(o.lineIndent>0||k!==37));){v=true,k=o.input.charCodeAt(++o.position);let b=o.position;for(;k!==0&&!F(k);)k=o.input.charCodeAt(++o.position);let f=o.input.slice(b,o.position),h=[];for(f.length<1&&C(o,"directive name must not be less than one character in length");k!==0;){for(;q(k);)k=o.input.charCodeAt(++o.position);if(k===35){do k=o.input.charCodeAt(++o.position);while(k!==0&&!z(k));break}if(z(k))break;for(b=o.position;k!==0&&!F(k);)k=o.input.charCodeAt(++o.position);h.push(o.input.slice(b,o.position));}k!==0&&Le(o),i.call(Be,f)?Be[f](o,f,h):de(o,'unknown document directive "'+f+'"');}if(Z(o,true,-1),o.lineIndent===0&&o.input.charCodeAt(o.position)===45&&o.input.charCodeAt(o.position+1)===45&&o.input.charCodeAt(o.position+2)===45?(o.position+=3,Z(o,true,-1)):v&&C(o,"directives end mark is expected"),Te(o,o.lineIndent-1,c,false,true),Z(o,true,-1),o.checkLineBreaks&&w.test(o.input.slice(m,o.position))&&de(o,"non-ASCII line breaks are interpreted as content"),o.documents.push(o.result),o.position===o.lineStart&&we(o)){o.input.charCodeAt(o.position)===46&&(o.position+=3,Z(o,true,-1));return}o.position<o.length-1&&C(o,"end of the stream or a document separator is expected");}function at(o,m){o=String(o),m=m||{},o.length!==0&&(o.charCodeAt(o.length-1)!==10&&o.charCodeAt(o.length-1)!==13&&(o+=`
`),o.charCodeAt(0)===65279&&(o=o.slice(1)));let v=new Y(o,m),k=o.indexOf("\0");for(k!==-1&&(v.position=k,C(v,"null byte is not allowed in input")),v.input+="\0";v.input.charCodeAt(v.position)===32;)v.lineIndent+=1,v.position+=1;for(;v.position<v.length-1;)Zt(v);return v.documents}function Qt(o,m,v){m!==null&&typeof m=="object"&&typeof v>"u"&&(v=m,m=null);let k=at(o,v);if(typeof m!="function")return k;for(let b=0,f=k.length;b<f;b+=1)m(k[b]);}function er(o,m){let v=at(o,m);if(v.length!==0){if(v.length===1)return v[0];throw new r("expected a single document in the stream, but found more")}}return It.loadAll=Qt,It.load=er,It}var kr={},Zn;function pl(){if(Zn)return kr;Zn=1;let e=pt(),r=ct(),t=$r(),n=Object.prototype.toString,i=Object.prototype.hasOwnProperty,a=65279,s=9,l=10,c=13,p=32,d=33,u=34,g=35,w=37,_=38,j=39,T=42,O=44,z=45,q=58,F=61,I=62,N=63,B=64,V=91,K=93,J=96,U=123,L=124,G=125,Y={};Y[0]="\\0",Y[7]="\\a",Y[8]="\\b",Y[9]="\\t",Y[10]="\\n",Y[11]="\\v",Y[12]="\\f",Y[13]="\\r",Y[27]="\\e",Y[34]='\\"',Y[92]="\\\\",Y[133]="\\N",Y[160]="\\_",Y[8232]="\\L",Y[8233]="\\P";let fe=["y","Y","yes","Yes","YES","on","On","ON","n","N","no","No","NO","off","Off","OFF"],C=/^[-+]?[0-9_]+(?::[0-9_]+)+(?:\.[0-9_]*)?$/;function de(f,h){if(h===null)return {};let y={},$=Object.keys(h);for(let S=0,A=$.length;S<A;S+=1){let x=$[S],P=String(h[x]);x.slice(0,2)==="!!"&&(x="tag:yaml.org,2002:"+x.slice(2));let E=f.compiledTypeMap.fallback[x];E&&i.call(E.styleAliases,P)&&(P=E.styleAliases[P]),y[x]=P;}return y}function pe(f){let h,y,$=f.toString(16).toUpperCase();if(f<=255)h="x",y=2;else if(f<=65535)h="u",y=4;else if(f<=4294967295)h="U",y=8;else throw new r("code point within a string may not be greater than 0xFFFFFFFF");return "\\"+h+e.repeat("0",y-$.length)+$}let Me=1,ge=2;function it(f){this.schema=f.schema||t,this.indent=Math.max(1,f.indent||2),this.noArrayIndent=f.noArrayIndent||false,this.skipInvalid=f.skipInvalid||false,this.flowLevel=e.isNothing(f.flowLevel)?-1:f.flowLevel,this.styleMap=de(this.schema,f.styles||null),this.sortKeys=f.sortKeys||false,this.lineWidth=f.lineWidth||80,this.noRefs=f.noRefs||false,this.noCompatMode=f.noCompatMode||false,this.condenseFlow=f.condenseFlow||false,this.quotingType=f.quotingType==='"'?ge:Me,this.forceQuotes=f.forceQuotes||false,this.replacer=typeof f.replacer=="function"?f.replacer:null,this.implicitTypes=this.schema.compiledImplicit,this.explicitTypes=this.schema.compiledExplicit,this.tag=null,this.result="",this.duplicates=[],this.usedDuplicates=null;}function De(f,h){let y=e.repeat(" ",h),$=0,S="",A=f.length;for(;$<A;){let x,P=f.indexOf(`
`,$);P===-1?(x=f.slice($),$=A):(x=f.slice($,P+1),$=P+1),x.length&&x!==`
`&&(S+=y),S+=x;}return S}function _e(f,h){return `
`+e.repeat(" ",f.indent*h)}function Be(f,h){for(let y=0,$=f.implicitTypes.length;y<$;y+=1)if(f.implicitTypes[y].resolve(h))return  true;return  false}function oe(f){return f===p||f===s}function he(f){return f>=32&&f<=126||f>=161&&f<=55295&&f!==8232&&f!==8233||f>=57344&&f<=65533&&f!==a||f>=65536&&f<=1114111}function Fe(f){return he(f)&&f!==a&&f!==c&&f!==l}function ue(f,h,y){let $=Fe(f),S=$&&!oe(f);return (y?$:$&&f!==O&&f!==V&&f!==K&&f!==U&&f!==G)&&f!==g&&!(h===q&&!S)||Fe(h)&&!oe(h)&&f===g||h===q&&S}function Le(f){return he(f)&&f!==a&&!oe(f)&&f!==z&&f!==N&&f!==q&&f!==O&&f!==V&&f!==K&&f!==U&&f!==G&&f!==g&&f!==_&&f!==T&&f!==d&&f!==L&&f!==F&&f!==I&&f!==j&&f!==u&&f!==w&&f!==B&&f!==J}function Z(f){return !oe(f)&&f!==q}function we(f,h){let y=f.charCodeAt(h),$;return y>=55296&&y<=56319&&h+1<f.length&&($=f.charCodeAt(h+1),$>=56320&&$<=57343)?(y-55296)*1024+$-56320+65536:y}function Ue(f){return /^\n* /.test(f)}let kt=1,ot=2,$t=3,St=4,Pe=5;function At(f,h,y,$,S,A,x,P){let E,M=0,D=null,W=false,H=false,je=$!==-1,st=-1,lt=Le(we(f,0))&&Z(we(f,f.length-1));if(h||x)for(E=0;E<f.length;M>=65536?E+=2:E++){if(M=we(f,E),!he(M))return Pe;lt=lt&&ue(M,D,P),D=M;}else {for(E=0;E<f.length;M>=65536?E+=2:E++){if(M=we(f,E),M===l)W=true,je&&(H=H||E-st-1>$&&f[st+1]!==" ",st=E);else if(!he(M))return Pe;lt=lt&&ue(M,D,P),D=M;}H=H||je&&E-st-1>$&&f[st+1]!==" ";}return !W&&!H?lt&&!x&&!S(f)?kt:A===ge?Pe:ot:y>9&&Ue(f)?Pe:x?A===ge?Pe:ot:H?St:$t}function _t(f,h,y,$,S){f.dump=(function(){if(h.length===0)return f.quotingType===ge?'""':"''";if(!f.noCompatMode&&(fe.indexOf(h)!==-1||C.test(h)))return f.quotingType===ge?'"'+h+'"':"'"+h+"'";let A=f.indent*Math.max(1,y),x=f.lineWidth===-1?-1:Math.max(Math.min(f.lineWidth,40),f.lineWidth-A),P=$||f.flowLevel>-1&&y>=f.flowLevel;function E(M){return Be(f,M)}switch(At(h,P,f.indent,x,E,f.quotingType,f.forceQuotes&&!$,S)){case kt:return h;case ot:return "'"+h.replace(/'/g,"''")+"'";case $t:return "|"+Pt(h,f.indent)+Tt(De(h,A));case St:return ">"+Pt(h,f.indent)+Tt(De(Jt(h,x),A));case Pe:return '"'+Te(h)+'"';default:throw new r("impossible error: invalid scalar style")}})();}function Pt(f,h){let y=Ue(f)?String(h):"",$=f[f.length-1]===`
`,A=$&&(f[f.length-2]===`
`||f===`
`)?"+":$?"":"-";return y+A+`
`}function Tt(f){return f[f.length-1]===`
`?f.slice(0,-1):f}function Jt(f,h){let y=/(\n+)([^\n]*)/g,$=(function(){let P=f.indexOf(`
`);return P=P!==-1?P:f.length,y.lastIndex=P,jt(f.slice(0,P),h)})(),S=f[0]===`
`||f[0]===" ",A,x;for(;x=y.exec(f);){let P=x[1],E=x[2];A=E[0]===" ",$+=P+(!S&&!A&&E!==""?`
`:"")+jt(E,h),S=A;}return $}function jt(f,h){if(f===""||f[0]===" ")return f;let y=/ [^ ]/g,$,S=0,A,x=0,P=0,E="";for(;$=y.exec(f);)P=$.index,P-S>h&&(A=x>S?x:P,E+=`
`+f.slice(S,A),S=A+1),x=P;return E+=`
`,f.length-S>h&&x>S?E+=f.slice(S,x)+`
`+f.slice(x+1):E+=f.slice(S),E.slice(1)}function Te(f){let h="",y=0;for(let $=0;$<f.length;y>=65536?$+=2:$++){y=we(f,$);let S=Y[y];!S&&he(y)?(h+=f[$],y>=65536&&(h+=f[$+1])):h+=S||pe(y);}return h}function Zt(f,h,y){let $="",S=f.tag;for(let A=0,x=y.length;A<x;A+=1){let P=y[A];f.replacer&&(P=f.replacer.call(y,String(A),P)),(m(f,h,P,false,false)||typeof P>"u"&&m(f,h,null,false,false))&&($!==""&&($+=","+(f.condenseFlow?"":" ")),$+=f.dump);}f.tag=S,f.dump="["+$+"]";}function at(f,h,y,$){let S="",A=f.tag;for(let x=0,P=y.length;x<P;x+=1){let E=y[x];f.replacer&&(E=f.replacer.call(y,String(x),E)),(m(f,h+1,E,true,true,false,true)||typeof E>"u"&&m(f,h+1,null,true,true,false,true))&&((!$||S!=="")&&(S+=_e(f,h)),f.dump&&l===f.dump.charCodeAt(0)?S+="-":S+="- ",S+=f.dump);}f.tag=A,f.dump=S||"[]";}function Qt(f,h,y){let $="",S=f.tag,A=Object.keys(y);for(let x=0,P=A.length;x<P;x+=1){let E="";$!==""&&(E+=", "),f.condenseFlow&&(E+='"');let M=A[x],D=y[M];f.replacer&&(D=f.replacer.call(y,M,D)),m(f,h,M,false,false)&&(f.dump.length>1024&&(E+="? "),E+=f.dump+(f.condenseFlow?'"':"")+":"+(f.condenseFlow?"":" "),m(f,h,D,false,false)&&(E+=f.dump,$+=E));}f.tag=S,f.dump="{"+$+"}";}function er(f,h,y,$){let S="",A=f.tag,x=Object.keys(y);if(f.sortKeys===true)x.sort();else if(typeof f.sortKeys=="function")x.sort(f.sortKeys);else if(f.sortKeys)throw new r("sortKeys must be a boolean or a function");for(let P=0,E=x.length;P<E;P+=1){let M="";(!$||S!=="")&&(M+=_e(f,h));let D=x[P],W=y[D];if(f.replacer&&(W=f.replacer.call(y,D,W)),!m(f,h+1,D,true,true,true))continue;let H=f.tag!==null&&f.tag!=="?"||f.dump&&f.dump.length>1024;H&&(f.dump&&l===f.dump.charCodeAt(0)?M+="?":M+="? "),M+=f.dump,H&&(M+=_e(f,h)),m(f,h+1,W,true,H)&&(f.dump&&l===f.dump.charCodeAt(0)?M+=":":M+=": ",M+=f.dump,S+=M);}f.tag=A,f.dump=S||"{}";}function o(f,h,y){let $=y?f.explicitTypes:f.implicitTypes;for(let S=0,A=$.length;S<A;S+=1){let x=$[S];if((x.instanceOf||x.predicate)&&(!x.instanceOf||typeof h=="object"&&h instanceof x.instanceOf)&&(!x.predicate||x.predicate(h))){if(y?x.multi&&x.representName?f.tag=x.representName(h):f.tag=x.tag:f.tag="?",x.represent){let P=f.styleMap[x.tag]||x.defaultStyle,E;if(n.call(x.represent)==="[object Function]")E=x.represent(h,P);else if(i.call(x.represent,P))E=x.represent[P](h,P);else throw new r("!<"+x.tag+'> tag resolver accepts not "'+P+'" style');f.dump=E;}return  true}}return  false}function m(f,h,y,$,S,A,x){f.tag=null,f.dump=y,o(f,y,false)||o(f,y,true);let P=n.call(f.dump),E=$;$&&($=f.flowLevel<0||f.flowLevel>h);let M=P==="[object Object]"||P==="[object Array]",D,W;if(M&&(D=f.duplicates.indexOf(y),W=D!==-1),(f.tag!==null&&f.tag!=="?"||W||f.indent!==2&&h>0)&&(S=false),W&&f.usedDuplicates[D])f.dump="*ref_"+D;else {if(M&&W&&!f.usedDuplicates[D]&&(f.usedDuplicates[D]=true),P==="[object Object]")$&&Object.keys(f.dump).length!==0?(er(f,h,f.dump,S),W&&(f.dump="&ref_"+D+f.dump)):(Qt(f,h,f.dump),W&&(f.dump="&ref_"+D+" "+f.dump));else if(P==="[object Array]")$&&f.dump.length!==0?(f.noArrayIndent&&!x&&h>0?at(f,h-1,f.dump,S):at(f,h,f.dump,S),W&&(f.dump="&ref_"+D+f.dump)):(Zt(f,h,f.dump),W&&(f.dump="&ref_"+D+" "+f.dump));else if(P==="[object String]")f.tag!=="?"&&_t(f,f.dump,h,A,E);else {if(P==="[object Undefined]")return  false;if(f.skipInvalid)return  false;throw new r("unacceptable kind of an object to dump "+P)}if(f.tag!==null&&f.tag!=="?"){let H=encodeURI(f.tag[0]==="!"?f.tag.slice(1):f.tag).replace(/!/g,"%21");f.tag[0]==="!"?H="!"+H:H.slice(0,18)==="tag:yaml.org,2002:"?H="!!"+H.slice(18):H="!<"+H+">",f.dump=H+" "+f.dump;}}return  true}function v(f,h){let y=[],$=[];k(f,y,$);let S=$.length;for(let A=0;A<S;A+=1)h.duplicates.push(y[$[A]]);h.usedDuplicates=new Array(S);}function k(f,h,y){if(f!==null&&typeof f=="object"){let $=h.indexOf(f);if($!==-1)y.indexOf($)===-1&&y.push($);else if(h.push(f),Array.isArray(f))for(let S=0,A=f.length;S<A;S+=1)k(f[S],h,y);else {let S=Object.keys(f);for(let A=0,x=S.length;A<x;A+=1)k(f[S[A]],h,y);}}}function b(f,h){h=h||{};let y=new it(h);y.noRefs||v(f,y);let $=f;return y.replacer&&($=y.replacer.call({"":$},"",$)),m(y,0,$,true,true)?y.dump+`
`:""}return kr.dump=b,kr}var Qn;function cl(){if(Qn)return ne;Qn=1;let e=ll(),r=pl();function t(n,i){return function(){throw new Error("Function yaml."+n+" is removed in js-yaml 4. Use yaml."+i+" instead, which is now safe by default.")}}return ne.Type=ae(),ne.Schema=ei(),ne.FAILSAFE_SCHEMA=ii(),ne.JSON_SCHEMA=pi(),ne.CORE_SCHEMA=ci(),ne.DEFAULT_SCHEMA=$r(),ne.load=e.load,ne.loadAll=e.loadAll,ne.dump=r.dump,ne.YAMLException=ct(),ne.types={binary:ui(),float:li(),map:ni(),null:oi(),pairs:gi(),set:hi(),timestamp:fi(),bool:ai(),int:si(),merge:di(),omap:mi(),seq:ri(),str:ti()},ne.safeLoad=t("safeLoad","load"),ne.safeLoadAll=t("safeLoadAll","loadAll"),ne.safeDump=t("safeDump","dump"),ne}var fl=cl(),Ce=al(fl);function Sr(e,r){try{return Ce.load(e)}catch(t){let n=t instanceof Error?t.message:String(t);throw new Error(`Invalid YAML in ${r}: ${n}`)}}var Mi=Ve(zi()),jr=e=>e!==null&&typeof e=="object"&&!Array.isArray(e);function Di(e,r=new Set,t=0){if(t>64)throw new Error("Component source is too deeply nested");if(!e||typeof e!="object")return 1;if(r.has(e))throw new Error("Component source contains recursive YAML aliases");r.add(e);let n=1;for(let[i,a]of Object.entries(e)){if(["__proto__","constructor","prototype"].includes(i))throw new Error("Unsafe component source property");if(n+=Di(a,r,t+1),n>1e5)throw new Error("Component source is too large")}return r.delete(e),n}function zl(e,r){if(!r||r.startsWith("/")||/[\\\u0000:?#]/u.test(r))throw new Error(`Component import must be a relative project path: ${r}`);let t=e.split("/").slice(0,-1);for(let n of r.split("/"))if(!(n==="."||n===""))if(n===".."){if(!t.length)throw new Error(`Component import escapes the project: ${r}`);t.pop();}else t.push(n);return t.join("/")}function Fi(e){let r=new Map,t=0;for(let[I,N]of e){let B=Di(N);if(r.set(I,B),t+=B,t>1e5)throw new Error("Component source is too large");if(N.imports!==void 0&&!jr(N.imports))throw new Error(`Component imports must be an alias map: ${I}`)}let n=0,i=0,a=Math.max(128,e.size*16),s=(0, Mi.createComponentRegistryResolver)({loadDocument:I=>{if(++n>a)throw new Error("Component import expansion is too large");let N=e.get(I);if(!N)throw new Error(`Imported components file does not exist: ${I}`);if(i+=r.get(I)??0,i>2e5)throw new Error("Component import expansion is too large");if(N.imports!==void 0&&!jr(N.imports))throw new Error(`Component imports must be an alias map: ${I}`);return {document:N,documentType:N.documentType}},resolveImportPath:zl}),l=(I,N)=>{if(!N.ok)throw new Error(N.error||"Unable to resolve component imports");let B=s.mergeComponentRegistry(I,N.registry);if(!B.ok)throw new Error(B.error)},c=s.createEmptyRegistry(),p=[...e].filter(([,I])=>I.documentType==="components"),d=p.filter(([I])=>!/^components\//iu.test(I)),u=p.find(([I])=>I==="components.yaml")??(d.length===1?d[0]:p.length===1?p[0]:void 0),g=u?.[1];u&&l(c,s.loadComponentsDocumentRegistry(u[0],""));let w=[...e].find(([,I])=>I.documentType==="templates"),_=s.createEmptyRegistry();l(_,{ok:true,registry:c}),w&&l(_,s.loadImportedComponentRegistry(...w));let j=new Map,T="nessie_preview",O=Object.keys(_.components),z=0,q=I=>{if(z+=O.length,z>2e5)throw new Error("Component registries are too large");l(I,{ok:true,registry:_});};for(;O.some(I=>I===T||I.startsWith(`${T}.`));)T+="_preview";for(let[I,N]of p){let B=s.createEmptyRegistry();q(B),l(B,s.loadComponentsDocumentRegistry(I,T));let V=Object.keys(jr(N.components)?N.components:{}).map(K=>`${T}.${K}`);if(V.some(K=>!Object.hasOwn(B.components,K)))throw new Error(`Component definitions need an object root: ${I}`);j.set(I,{namespace:T,componentIds:V,components:B.components});}let F=new Map;for(let[I,N]of e){if(N.documentType!=="page"||typeof N.id!="string")continue;let B=s.createEmptyRegistry();q(B),l(B,s.loadImportedComponentRegistry(I,N)),F.set(N.id.trim(),B.components);}return {components:g?{...g,components:c.components}:null,componentRegistriesByPage:F,componentRegistriesByFile:j}}function Ml(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function Ye(e){let r={manifest:null,sitemap:null,templates:null,components:null,pages:new Map,datasets:new Map},t=new Map,n=Object.entries(e);n.sort(([i],[a])=>i.localeCompare(a));for(let[i,a]of n){let s=Sr(a,i);if(!Ml(s))continue;t.set(i,s);let l=typeof s.documentType=="string"?s.documentType.trim():"",c=typeof s.id=="string"?s.id.trim():"";switch(l){case "manifest":r.manifest=s;break;case "sitemap":r.sitemap=s;break;case "templates":r.templates=s;break;case "components":break;case "page":c&&r.pages.set(c,s);break;case "dataset":c&&r.datasets.set(c,s);break}}return Object.assign(r,Fi(t)),r}var Jm=Ve($n()),Qm=Ve(Bs());Ve(Yt());function nt(e){return e!=null&&typeof e=="object"&&!Array.isArray(e)}function Cm(e){let r=e.sitemap;if(!nt(r))return {};let t=nt(r.sitemap)?r.sitemap:r;return nt(t.appState)?t.appState:{}}function Em(e,r){let t=e.pages.get(r);if(!nt(t))return {};let n=nt(t.page)?t.page:null;return n?nt(n.pageState)?n.pageState:{}:{}}Ve(Xs());Ve($n());var{buildProject:Zs}=Jm;function Qs(e,r){for(let[,t]of e.pages){let n=t.page;n&&(!n.rendering||typeof n.rendering!="object"?n.rendering={mode:r}:n.rendering.mode=r);}}function Rh(e,r){let t=Ye(e);r?.mode&&Qs(t,r.mode);let n=Zs(t,{platform:r?.platform??"all",basePath:r?.basePath??"/"});if(!n.ok)throw new Error(n.error||"Build failed");let i=new Map;for(let a of n.pages)i.set(a.pageId,a.html);return {pages:i,css:n.css,js:n.js,routeTable:n.routeTable}}function zh(e){let r=Ye(e),t=[...r.pages.keys()],n=[],i=r.sitemap,a=i?.sitemap,s=Array.isArray(a?.routes)?a.routes:Array.isArray(i?.routes)?i.routes:[];for(let l of s)l&&typeof l.id=="string"&&l.id.trim()!==""&&n.push(l.id.trim());return {documentMap:r,pageIds:t,routeIds:n}}var export_assertComponentExpansion=Qm.assertComponentExpansion;

    const object$2 = /* @__PURE__ */ (() => ((value)=>value && typeof value === 'object' && !Array.isArray(value) ? value : {}))();
    const componentPreview = /* @__PURE__ */ (() => ((project, path)=>{
        const source = project.content.files[path];
        if (!source) return null;
        const module = object$2(Sr(source, path));
        if (module.documentType !== 'components' || !Object.keys(object$2(module.components)).length) return null;
        const files = Object.fromEntries(Object.entries(project.content.files).map(([name, body])=>[
                name.slice(8),
                body
            ]));
        const unique = (base, occupied)=>{
            let value = base;
            while(occupied(value))value += '_preview';
            return value;
        };
        const registry = project.parsed.documentMap.componentRegistriesByFile?.get(path.slice(8));
        if (!registry) throw new Error('The selected component module is unavailable');
        export_assertComponentExpansion(registry.componentIds.map((id)=>registry.components[id]), registry.components);
        const alias = registry.namespace;
        const pageId = unique('nessie_preview', (value)=>project.parsed.documentMap.pages.has(value) || Object.hasOwn(files, `pages/${value}.yaml`));
        const templatesEntry = Object.entries(files).find(([name])=>object$2(Sr(files[name])).documentType === 'templates');
        if (!templatesEntry) return null;
        const templates = object$2(Sr(templatesEntry[1]));
        const definitions = object$2(templates.templates);
        const templateId = unique('nessie_preview', (value)=>Object.hasOwn(definitions, value));
        files[templatesEntry[0]] = JSON.stringify({
            ...templates,
            templates: {
                ...definitions,
                [templateId]: {
                    layout: {
                        type: 'stack',
                        gap: 16,
                        padding: 24
                    },
                    regions: [
                        {
                            id: 'body',
                            kind: 'slot'
                        }
                    ]
                }
            }
        });
        files[`pages/${pageId}.yaml`] = JSON.stringify({
            documentType: 'page',
            specVersion: '1.1',
            id: pageId,
            imports: {
                [alias]: `../${path.slice(8)}`
            },
            page: {
                template: templateId,
                viewport: {
                    device: 'web'
                },
                slots: [
                    {
                        slotId: 'body',
                        content: Object.keys(object$2(module.components)).map((id, index)=>({
                                id: `preview_${index}`,
                                use: `${alias}.${id}`
                            }))
                    }
                ]
            }
        });
        const parsed = zh(files);
        const components = parsed.documentMap.componentRegistriesByPage?.get(pageId);
        if (!components) throw new Error('The component preview registry is unavailable');
        const template = object$2(object$2(parsed.documentMap.templates).templates)[templateId];
        export_assertComponentExpansion([
            parsed.documentMap.pages.get(pageId),
            template
        ], components);
        return {
            pageId,
            project: {
                ...project,
                parsed,
                rendered: Rh(files, {
                    mode: project.content.settings.mode
                })
            }
        };
    }))();

    var util;
    (function (util) {
        util.assertEqual = (_) => { };
        function assertIs(_arg) { }
        util.assertIs = assertIs;
        function assertNever(_x) {
            throw new Error();
        }
        util.assertNever = assertNever;
        util.arrayToEnum = (items) => {
            const obj = {};
            for (const item of items) {
                obj[item] = item;
            }
            return obj;
        };
        util.getValidEnumValues = (obj) => {
            const validKeys = util.objectKeys(obj).filter((k) => typeof obj[obj[k]] !== "number");
            const filtered = {};
            for (const k of validKeys) {
                filtered[k] = obj[k];
            }
            return util.objectValues(filtered);
        };
        util.objectValues = (obj) => {
            return util.objectKeys(obj).map(function (e) {
                return obj[e];
            });
        };
        util.objectKeys = typeof Object.keys === "function" // eslint-disable-line ban/ban
            ? (obj) => Object.keys(obj) // eslint-disable-line ban/ban
            : (object) => {
                const keys = [];
                for (const key in object) {
                    if (Object.prototype.hasOwnProperty.call(object, key)) {
                        keys.push(key);
                    }
                }
                return keys;
            };
        util.find = (arr, checker) => {
            for (const item of arr) {
                if (checker(item))
                    return item;
            }
            return undefined;
        };
        util.isInteger = typeof Number.isInteger === "function"
            ? (val) => Number.isInteger(val) // eslint-disable-line ban/ban
            : (val) => typeof val === "number" && Number.isFinite(val) && Math.floor(val) === val;
        function joinValues(array, separator = " | ") {
            return array.map((val) => (typeof val === "string" ? `'${val}'` : val)).join(separator);
        }
        util.joinValues = joinValues;
        util.jsonStringifyReplacer = (_, value) => {
            if (typeof value === "bigint") {
                return value.toString();
            }
            return value;
        };
    })(util || (util = {}));
    var objectUtil;
    (function (objectUtil) {
        objectUtil.mergeShapes = (first, second) => {
            return {
                ...first,
                ...second, // second overwrites first
            };
        };
    })(objectUtil || (objectUtil = {}));
    const ZodParsedType = util.arrayToEnum([
        "string",
        "nan",
        "number",
        "integer",
        "float",
        "boolean",
        "date",
        "bigint",
        "symbol",
        "function",
        "undefined",
        "null",
        "array",
        "object",
        "unknown",
        "promise",
        "void",
        "never",
        "map",
        "set",
    ]);
    const getParsedType = (data) => {
        const t = typeof data;
        switch (t) {
            case "undefined":
                return ZodParsedType.undefined;
            case "string":
                return ZodParsedType.string;
            case "number":
                return Number.isNaN(data) ? ZodParsedType.nan : ZodParsedType.number;
            case "boolean":
                return ZodParsedType.boolean;
            case "function":
                return ZodParsedType.function;
            case "bigint":
                return ZodParsedType.bigint;
            case "symbol":
                return ZodParsedType.symbol;
            case "object":
                if (Array.isArray(data)) {
                    return ZodParsedType.array;
                }
                if (data === null) {
                    return ZodParsedType.null;
                }
                if (data.then && typeof data.then === "function" && data.catch && typeof data.catch === "function") {
                    return ZodParsedType.promise;
                }
                if (typeof Map !== "undefined" && data instanceof Map) {
                    return ZodParsedType.map;
                }
                if (typeof Set !== "undefined" && data instanceof Set) {
                    return ZodParsedType.set;
                }
                if (typeof Date !== "undefined" && data instanceof Date) {
                    return ZodParsedType.date;
                }
                return ZodParsedType.object;
            default:
                return ZodParsedType.unknown;
        }
    };

    const ZodIssueCode = util.arrayToEnum([
        "invalid_type",
        "invalid_literal",
        "custom",
        "invalid_union",
        "invalid_union_discriminator",
        "invalid_enum_value",
        "unrecognized_keys",
        "invalid_arguments",
        "invalid_return_type",
        "invalid_date",
        "invalid_string",
        "too_small",
        "too_big",
        "invalid_intersection_types",
        "not_multiple_of",
        "not_finite",
    ]);
    class ZodError extends Error {
        get errors() {
            return this.issues;
        }
        constructor(issues) {
            super();
            this.issues = [];
            this.addIssue = (sub) => {
                this.issues = [...this.issues, sub];
            };
            this.addIssues = (subs = []) => {
                this.issues = [...this.issues, ...subs];
            };
            const actualProto = new.target.prototype;
            if (Object.setPrototypeOf) {
                // eslint-disable-next-line ban/ban
                Object.setPrototypeOf(this, actualProto);
            }
            else {
                this.__proto__ = actualProto;
            }
            this.name = "ZodError";
            this.issues = issues;
        }
        format(_mapper) {
            const mapper = _mapper ||
                function (issue) {
                    return issue.message;
                };
            const fieldErrors = { _errors: [] };
            const processError = (error) => {
                for (const issue of error.issues) {
                    if (issue.code === "invalid_union") {
                        issue.unionErrors.map(processError);
                    }
                    else if (issue.code === "invalid_return_type") {
                        processError(issue.returnTypeError);
                    }
                    else if (issue.code === "invalid_arguments") {
                        processError(issue.argumentsError);
                    }
                    else if (issue.path.length === 0) {
                        fieldErrors._errors.push(mapper(issue));
                    }
                    else {
                        let curr = fieldErrors;
                        let i = 0;
                        while (i < issue.path.length) {
                            const el = issue.path[i];
                            const terminal = i === issue.path.length - 1;
                            if (!terminal) {
                                curr[el] = curr[el] || { _errors: [] };
                                // if (typeof el === "string") {
                                //   curr[el] = curr[el] || { _errors: [] };
                                // } else if (typeof el === "number") {
                                //   const errorArray: any = [];
                                //   errorArray._errors = [];
                                //   curr[el] = curr[el] || errorArray;
                                // }
                            }
                            else {
                                curr[el] = curr[el] || { _errors: [] };
                                curr[el]._errors.push(mapper(issue));
                            }
                            curr = curr[el];
                            i++;
                        }
                    }
                }
            };
            processError(this);
            return fieldErrors;
        }
        static assert(value) {
            if (!(value instanceof ZodError)) {
                throw new Error(`Not a ZodError: ${value}`);
            }
        }
        toString() {
            return this.message;
        }
        get message() {
            return JSON.stringify(this.issues, util.jsonStringifyReplacer, 2);
        }
        get isEmpty() {
            return this.issues.length === 0;
        }
        flatten(mapper = (issue) => issue.message) {
            const fieldErrors = {};
            const formErrors = [];
            for (const sub of this.issues) {
                if (sub.path.length > 0) {
                    const firstEl = sub.path[0];
                    fieldErrors[firstEl] = fieldErrors[firstEl] || [];
                    fieldErrors[firstEl].push(mapper(sub));
                }
                else {
                    formErrors.push(mapper(sub));
                }
            }
            return { formErrors, fieldErrors };
        }
        get formErrors() {
            return this.flatten();
        }
    }
    ZodError.create = (issues) => {
        const error = new ZodError(issues);
        return error;
    };

    const errorMap = (issue, _ctx) => {
        let message;
        switch (issue.code) {
            case ZodIssueCode.invalid_type:
                if (issue.received === ZodParsedType.undefined) {
                    message = "Required";
                }
                else {
                    message = `Expected ${issue.expected}, received ${issue.received}`;
                }
                break;
            case ZodIssueCode.invalid_literal:
                message = `Invalid literal value, expected ${JSON.stringify(issue.expected, util.jsonStringifyReplacer)}`;
                break;
            case ZodIssueCode.unrecognized_keys:
                message = `Unrecognized key(s) in object: ${util.joinValues(issue.keys, ", ")}`;
                break;
            case ZodIssueCode.invalid_union:
                message = `Invalid input`;
                break;
            case ZodIssueCode.invalid_union_discriminator:
                message = `Invalid discriminator value. Expected ${util.joinValues(issue.options)}`;
                break;
            case ZodIssueCode.invalid_enum_value:
                message = `Invalid enum value. Expected ${util.joinValues(issue.options)}, received '${issue.received}'`;
                break;
            case ZodIssueCode.invalid_arguments:
                message = `Invalid function arguments`;
                break;
            case ZodIssueCode.invalid_return_type:
                message = `Invalid function return type`;
                break;
            case ZodIssueCode.invalid_date:
                message = `Invalid date`;
                break;
            case ZodIssueCode.invalid_string:
                if (typeof issue.validation === "object") {
                    if ("includes" in issue.validation) {
                        message = `Invalid input: must include "${issue.validation.includes}"`;
                        if (typeof issue.validation.position === "number") {
                            message = `${message} at one or more positions greater than or equal to ${issue.validation.position}`;
                        }
                    }
                    else if ("startsWith" in issue.validation) {
                        message = `Invalid input: must start with "${issue.validation.startsWith}"`;
                    }
                    else if ("endsWith" in issue.validation) {
                        message = `Invalid input: must end with "${issue.validation.endsWith}"`;
                    }
                    else {
                        util.assertNever(issue.validation);
                    }
                }
                else if (issue.validation !== "regex") {
                    message = `Invalid ${issue.validation}`;
                }
                else {
                    message = "Invalid";
                }
                break;
            case ZodIssueCode.too_small:
                if (issue.type === "array")
                    message = `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `more than`} ${issue.minimum} element(s)`;
                else if (issue.type === "string")
                    message = `String must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `over`} ${issue.minimum} character(s)`;
                else if (issue.type === "number")
                    message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
                else if (issue.type === "bigint")
                    message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
                else if (issue.type === "date")
                    message = `Date must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${new Date(Number(issue.minimum))}`;
                else
                    message = "Invalid input";
                break;
            case ZodIssueCode.too_big:
                if (issue.type === "array")
                    message = `Array must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `less than`} ${issue.maximum} element(s)`;
                else if (issue.type === "string")
                    message = `String must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `under`} ${issue.maximum} character(s)`;
                else if (issue.type === "number")
                    message = `Number must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
                else if (issue.type === "bigint")
                    message = `BigInt must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
                else if (issue.type === "date")
                    message = `Date must be ${issue.exact ? `exactly` : issue.inclusive ? `smaller than or equal to` : `smaller than`} ${new Date(Number(issue.maximum))}`;
                else
                    message = "Invalid input";
                break;
            case ZodIssueCode.custom:
                message = `Invalid input`;
                break;
            case ZodIssueCode.invalid_intersection_types:
                message = `Intersection results could not be merged`;
                break;
            case ZodIssueCode.not_multiple_of:
                message = `Number must be a multiple of ${issue.multipleOf}`;
                break;
            case ZodIssueCode.not_finite:
                message = "Number must be finite";
                break;
            default:
                message = _ctx.defaultError;
                util.assertNever(issue);
        }
        return { message };
    };

    let overrideErrorMap = errorMap;
    function getErrorMap() {
        return overrideErrorMap;
    }

    const makeIssue = (params) => {
        const { data, path, errorMaps, issueData } = params;
        const fullPath = [...path, ...(issueData.path || [])];
        const fullIssue = {
            ...issueData,
            path: fullPath,
        };
        if (issueData.message !== undefined) {
            return {
                ...issueData,
                path: fullPath,
                message: issueData.message,
            };
        }
        let errorMessage = "";
        const maps = errorMaps
            .filter((m) => !!m)
            .slice()
            .reverse();
        for (const map of maps) {
            errorMessage = map(fullIssue, { data, defaultError: errorMessage }).message;
        }
        return {
            ...issueData,
            path: fullPath,
            message: errorMessage,
        };
    };
    function addIssueToContext(ctx, issueData) {
        const overrideMap = getErrorMap();
        const issue = makeIssue({
            issueData: issueData,
            data: ctx.data,
            path: ctx.path,
            errorMaps: [
                ctx.common.contextualErrorMap, // contextual error map is first priority
                ctx.schemaErrorMap, // then schema-bound map if available
                overrideMap, // then global override map
                overrideMap === errorMap ? undefined : errorMap, // then global default map
            ].filter((x) => !!x),
        });
        ctx.common.issues.push(issue);
    }
    class ParseStatus {
        constructor() {
            this.value = "valid";
        }
        dirty() {
            if (this.value === "valid")
                this.value = "dirty";
        }
        abort() {
            if (this.value !== "aborted")
                this.value = "aborted";
        }
        static mergeArray(status, results) {
            const arrayValue = [];
            for (const s of results) {
                if (s.status === "aborted")
                    return INVALID;
                if (s.status === "dirty")
                    status.dirty();
                arrayValue.push(s.value);
            }
            return { status: status.value, value: arrayValue };
        }
        static async mergeObjectAsync(status, pairs) {
            const syncPairs = [];
            for (const pair of pairs) {
                const key = await pair.key;
                const value = await pair.value;
                syncPairs.push({
                    key,
                    value,
                });
            }
            return ParseStatus.mergeObjectSync(status, syncPairs);
        }
        static mergeObjectSync(status, pairs) {
            const finalObject = {};
            for (const pair of pairs) {
                const { key, value } = pair;
                if (key.status === "aborted")
                    return INVALID;
                if (value.status === "aborted")
                    return INVALID;
                if (key.status === "dirty")
                    status.dirty();
                if (value.status === "dirty")
                    status.dirty();
                if (key.value !== "__proto__" && (typeof value.value !== "undefined" || pair.alwaysSet)) {
                    finalObject[key.value] = value.value;
                }
            }
            return { status: status.value, value: finalObject };
        }
    }
    const INVALID = Object.freeze({
        status: "aborted",
    });
    const DIRTY = (value) => ({ status: "dirty", value });
    const OK = (value) => ({ status: "valid", value });
    const isAborted = (x) => x.status === "aborted";
    const isDirty = (x) => x.status === "dirty";
    const isValid = (x) => x.status === "valid";
    const isAsync = (x) => typeof Promise !== "undefined" && x instanceof Promise;

    var errorUtil;
    (function (errorUtil) {
        errorUtil.errToObj = (message) => typeof message === "string" ? { message } : message || {};
        // biome-ignore lint:
        errorUtil.toString = (message) => typeof message === "string" ? message : message?.message;
    })(errorUtil || (errorUtil = {}));

    class ParseInputLazyPath {
        constructor(parent, value, path, key) {
            this._cachedPath = [];
            this.parent = parent;
            this.data = value;
            this._path = path;
            this._key = key;
        }
        get path() {
            if (!this._cachedPath.length) {
                if (Array.isArray(this._key)) {
                    this._cachedPath.push(...this._path, ...this._key);
                }
                else {
                    this._cachedPath.push(...this._path, this._key);
                }
            }
            return this._cachedPath;
        }
    }
    const handleResult = (ctx, result) => {
        if (isValid(result)) {
            return { success: true, data: result.value };
        }
        else {
            if (!ctx.common.issues.length) {
                throw new Error("Validation failed but no issues detected.");
            }
            return {
                success: false,
                get error() {
                    if (this._error)
                        return this._error;
                    const error = new ZodError(ctx.common.issues);
                    this._error = error;
                    return this._error;
                },
            };
        }
    };
    function processCreateParams(params) {
        if (!params)
            return {};
        const { errorMap, invalid_type_error, required_error, description } = params;
        if (errorMap && (invalid_type_error || required_error)) {
            throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
        }
        if (errorMap)
            return { errorMap: errorMap, description };
        const customMap = (iss, ctx) => {
            const { message } = params;
            if (iss.code === "invalid_enum_value") {
                return { message: message ?? ctx.defaultError };
            }
            if (typeof ctx.data === "undefined") {
                return { message: message ?? required_error ?? ctx.defaultError };
            }
            if (iss.code !== "invalid_type")
                return { message: ctx.defaultError };
            return { message: message ?? invalid_type_error ?? ctx.defaultError };
        };
        return { errorMap: customMap, description };
    }
    class ZodType {
        get description() {
            return this._def.description;
        }
        _getType(input) {
            return getParsedType(input.data);
        }
        _getOrReturnCtx(input, ctx) {
            return (ctx || {
                common: input.parent.common,
                data: input.data,
                parsedType: getParsedType(input.data),
                schemaErrorMap: this._def.errorMap,
                path: input.path,
                parent: input.parent,
            });
        }
        _processInputParams(input) {
            return {
                status: new ParseStatus(),
                ctx: {
                    common: input.parent.common,
                    data: input.data,
                    parsedType: getParsedType(input.data),
                    schemaErrorMap: this._def.errorMap,
                    path: input.path,
                    parent: input.parent,
                },
            };
        }
        _parseSync(input) {
            const result = this._parse(input);
            if (isAsync(result)) {
                throw new Error("Synchronous parse encountered promise.");
            }
            return result;
        }
        _parseAsync(input) {
            const result = this._parse(input);
            return Promise.resolve(result);
        }
        parse(data, params) {
            const result = this.safeParse(data, params);
            if (result.success)
                return result.data;
            throw result.error;
        }
        safeParse(data, params) {
            const ctx = {
                common: {
                    issues: [],
                    async: params?.async ?? false,
                    contextualErrorMap: params?.errorMap,
                },
                path: params?.path || [],
                schemaErrorMap: this._def.errorMap,
                parent: null,
                data,
                parsedType: getParsedType(data),
            };
            const result = this._parseSync({ data, path: ctx.path, parent: ctx });
            return handleResult(ctx, result);
        }
        "~validate"(data) {
            const ctx = {
                common: {
                    issues: [],
                    async: !!this["~standard"].async,
                },
                path: [],
                schemaErrorMap: this._def.errorMap,
                parent: null,
                data,
                parsedType: getParsedType(data),
            };
            if (!this["~standard"].async) {
                try {
                    const result = this._parseSync({ data, path: [], parent: ctx });
                    return isValid(result)
                        ? {
                            value: result.value,
                        }
                        : {
                            issues: ctx.common.issues,
                        };
                }
                catch (err) {
                    if (err?.message?.toLowerCase()?.includes("encountered")) {
                        this["~standard"].async = true;
                    }
                    ctx.common = {
                        issues: [],
                        async: true,
                    };
                }
            }
            return this._parseAsync({ data, path: [], parent: ctx }).then((result) => isValid(result)
                ? {
                    value: result.value,
                }
                : {
                    issues: ctx.common.issues,
                });
        }
        async parseAsync(data, params) {
            const result = await this.safeParseAsync(data, params);
            if (result.success)
                return result.data;
            throw result.error;
        }
        async safeParseAsync(data, params) {
            const ctx = {
                common: {
                    issues: [],
                    contextualErrorMap: params?.errorMap,
                    async: true,
                },
                path: params?.path || [],
                schemaErrorMap: this._def.errorMap,
                parent: null,
                data,
                parsedType: getParsedType(data),
            };
            const maybeAsyncResult = this._parse({ data, path: ctx.path, parent: ctx });
            const result = await (isAsync(maybeAsyncResult) ? maybeAsyncResult : Promise.resolve(maybeAsyncResult));
            return handleResult(ctx, result);
        }
        refine(check, message) {
            const getIssueProperties = (val) => {
                if (typeof message === "string" || typeof message === "undefined") {
                    return { message };
                }
                else if (typeof message === "function") {
                    return message(val);
                }
                else {
                    return message;
                }
            };
            return this._refinement((val, ctx) => {
                const result = check(val);
                const setError = () => ctx.addIssue({
                    code: ZodIssueCode.custom,
                    ...getIssueProperties(val),
                });
                if (typeof Promise !== "undefined" && result instanceof Promise) {
                    return result.then((data) => {
                        if (!data) {
                            setError();
                            return false;
                        }
                        else {
                            return true;
                        }
                    });
                }
                if (!result) {
                    setError();
                    return false;
                }
                else {
                    return true;
                }
            });
        }
        refinement(check, refinementData) {
            return this._refinement((val, ctx) => {
                if (!check(val)) {
                    ctx.addIssue(typeof refinementData === "function" ? refinementData(val, ctx) : refinementData);
                    return false;
                }
                else {
                    return true;
                }
            });
        }
        _refinement(refinement) {
            return new ZodEffects({
                schema: this,
                typeName: ZodFirstPartyTypeKind.ZodEffects,
                effect: { type: "refinement", refinement },
            });
        }
        superRefine(refinement) {
            return this._refinement(refinement);
        }
        constructor(def) {
            /** Alias of safeParseAsync */
            this.spa = this.safeParseAsync;
            this._def = def;
            this.parse = this.parse.bind(this);
            this.safeParse = this.safeParse.bind(this);
            this.parseAsync = this.parseAsync.bind(this);
            this.safeParseAsync = this.safeParseAsync.bind(this);
            this.spa = this.spa.bind(this);
            this.refine = this.refine.bind(this);
            this.refinement = this.refinement.bind(this);
            this.superRefine = this.superRefine.bind(this);
            this.optional = this.optional.bind(this);
            this.nullable = this.nullable.bind(this);
            this.nullish = this.nullish.bind(this);
            this.array = this.array.bind(this);
            this.promise = this.promise.bind(this);
            this.or = this.or.bind(this);
            this.and = this.and.bind(this);
            this.transform = this.transform.bind(this);
            this.brand = this.brand.bind(this);
            this.default = this.default.bind(this);
            this.catch = this.catch.bind(this);
            this.describe = this.describe.bind(this);
            this.pipe = this.pipe.bind(this);
            this.readonly = this.readonly.bind(this);
            this.isNullable = this.isNullable.bind(this);
            this.isOptional = this.isOptional.bind(this);
            this["~standard"] = {
                version: 1,
                vendor: "zod",
                validate: (data) => this["~validate"](data),
            };
        }
        optional() {
            return ZodOptional.create(this, this._def);
        }
        nullable() {
            return ZodNullable.create(this, this._def);
        }
        nullish() {
            return this.nullable().optional();
        }
        array() {
            return ZodArray.create(this);
        }
        promise() {
            return ZodPromise.create(this, this._def);
        }
        or(option) {
            return ZodUnion.create([this, option], this._def);
        }
        and(incoming) {
            return ZodIntersection.create(this, incoming, this._def);
        }
        transform(transform) {
            return new ZodEffects({
                ...processCreateParams(this._def),
                schema: this,
                typeName: ZodFirstPartyTypeKind.ZodEffects,
                effect: { type: "transform", transform },
            });
        }
        default(def) {
            const defaultValueFunc = typeof def === "function" ? def : () => def;
            return new ZodDefault({
                ...processCreateParams(this._def),
                innerType: this,
                defaultValue: defaultValueFunc,
                typeName: ZodFirstPartyTypeKind.ZodDefault,
            });
        }
        brand() {
            return new ZodBranded({
                typeName: ZodFirstPartyTypeKind.ZodBranded,
                type: this,
                ...processCreateParams(this._def),
            });
        }
        catch(def) {
            const catchValueFunc = typeof def === "function" ? def : () => def;
            return new ZodCatch({
                ...processCreateParams(this._def),
                innerType: this,
                catchValue: catchValueFunc,
                typeName: ZodFirstPartyTypeKind.ZodCatch,
            });
        }
        describe(description) {
            const This = this.constructor;
            return new This({
                ...this._def,
                description,
            });
        }
        pipe(target) {
            return ZodPipeline.create(this, target);
        }
        readonly() {
            return ZodReadonly.create(this);
        }
        isOptional() {
            return this.safeParse(undefined).success;
        }
        isNullable() {
            return this.safeParse(null).success;
        }
    }
    const cuidRegex = /^c[^\s-]{8,}$/i;
    const cuid2Regex = /^[0-9a-z]+$/;
    const ulidRegex = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
    // const uuidRegex =
    //   /^([a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}|00000000-0000-0000-0000-000000000000)$/i;
    const uuidRegex = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i;
    const nanoidRegex = /^[a-z0-9_-]{21}$/i;
    const jwtRegex = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/;
    const durationRegex = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/;
    // from https://stackoverflow.com/a/46181/1550155
    // old version: too slow, didn't support unicode
    // const emailRegex = /^((([a-z]|\d|[!#\$%&'\*\+\-\/=\?\^_`{\|}~]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])+(\.([a-z]|\d|[!#\$%&'\*\+\-\/=\?\^_`{\|}~]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])+)*)|((\x22)((((\x20|\x09)*(\x0d\x0a))?(\x20|\x09)+)?(([\x01-\x08\x0b\x0c\x0e-\x1f\x7f]|\x21|[\x23-\x5b]|[\x5d-\x7e]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])|(\\([\x01-\x09\x0b\x0c\x0d-\x7f]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF]))))*(((\x20|\x09)*(\x0d\x0a))?(\x20|\x09)+)?(\x22)))@((([a-z]|\d|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])|(([a-z]|\d|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])([a-z]|\d|-|\.|_|~|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])*([a-z]|\d|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])))\.)+(([a-z]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])|(([a-z]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])([a-z]|\d|-|\.|_|~|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])*([a-z]|[\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF])))$/i;
    //old email regex
    // const emailRegex = /^(([^<>()[\].,;:\s@"]+(\.[^<>()[\].,;:\s@"]+)*)|(".+"))@((?!-)([^<>()[\].,;:\s@"]+\.)+[^<>()[\].,;:\s@"]{1,})[^-<>()[\].,;:\s@"]$/i;
    // eslint-disable-next-line
    // const emailRegex =
    //   /^(([^<>()[\]\\.,;:\s@\"]+(\.[^<>()[\]\\.,;:\s@\"]+)*)|(\".+\"))@((\[(((25[0-5])|(2[0-4][0-9])|(1[0-9]{2})|([0-9]{1,2}))\.){3}((25[0-5])|(2[0-4][0-9])|(1[0-9]{2})|([0-9]{1,2}))\])|(\[IPv6:(([a-f0-9]{1,4}:){7}|::([a-f0-9]{1,4}:){0,6}|([a-f0-9]{1,4}:){1}:([a-f0-9]{1,4}:){0,5}|([a-f0-9]{1,4}:){2}:([a-f0-9]{1,4}:){0,4}|([a-f0-9]{1,4}:){3}:([a-f0-9]{1,4}:){0,3}|([a-f0-9]{1,4}:){4}:([a-f0-9]{1,4}:){0,2}|([a-f0-9]{1,4}:){5}:([a-f0-9]{1,4}:){0,1})([a-f0-9]{1,4}|(((25[0-5])|(2[0-4][0-9])|(1[0-9]{2})|([0-9]{1,2}))\.){3}((25[0-5])|(2[0-4][0-9])|(1[0-9]{2})|([0-9]{1,2})))\])|([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])*(\.[A-Za-z]{2,})+))$/;
    // const emailRegex =
    //   /^[a-zA-Z0-9\.\!\#\$\%\&\'\*\+\/\=\?\^\_\`\{\|\}\~\-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
    // const emailRegex =
    //   /^(?:[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*|"(?:[\x01-\x08\x0b\x0c\x0e-\x1f\x21\x23-\x5b\x5d-\x7f]|\\[\x01-\x09\x0b\x0c\x0e-\x7f])*")@(?:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?|\[(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?|[a-z0-9-]*[a-z0-9]:(?:[\x01-\x08\x0b\x0c\x0e-\x1f\x21-\x5a\x53-\x7f]|\\[\x01-\x09\x0b\x0c\x0e-\x7f])+)\])$/i;
    const emailRegex = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i;
    // const emailRegex =
    //   /^[a-z0-9.!#$%&’*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9\-]+)*$/i;
    // from https://thekevinscott.com/emojis-in-javascript/#writing-a-regular-expression
    const _emojiRegex = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
    let emojiRegex;
    // faster, simpler, safer
    const ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
    const ipv4CidrRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/;
    // const ipv6Regex =
    // /^(([a-f0-9]{1,4}:){7}|::([a-f0-9]{1,4}:){0,6}|([a-f0-9]{1,4}:){1}:([a-f0-9]{1,4}:){0,5}|([a-f0-9]{1,4}:){2}:([a-f0-9]{1,4}:){0,4}|([a-f0-9]{1,4}:){3}:([a-f0-9]{1,4}:){0,3}|([a-f0-9]{1,4}:){4}:([a-f0-9]{1,4}:){0,2}|([a-f0-9]{1,4}:){5}:([a-f0-9]{1,4}:){0,1})([a-f0-9]{1,4}|(((25[0-5])|(2[0-4][0-9])|(1[0-9]{2})|([0-9]{1,2}))\.){3}((25[0-5])|(2[0-4][0-9])|(1[0-9]{2})|([0-9]{1,2})))$/;
    const ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;
    const ipv6CidrRegex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
    // https://stackoverflow.com/questions/7860392/determine-if-string-is-in-base64-using-javascript
    const base64Regex = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/;
    // https://base64.guru/standards/base64url
    const base64urlRegex = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/;
    // simple
    // const dateRegexSource = `\\d{4}-\\d{2}-\\d{2}`;
    // no leap year validation
    // const dateRegexSource = `\\d{4}-((0[13578]|10|12)-31|(0[13-9]|1[0-2])-30|(0[1-9]|1[0-2])-(0[1-9]|1\\d|2\\d))`;
    // with leap year validation
    const dateRegexSource = `((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))`;
    const dateRegex = new RegExp(`^${dateRegexSource}$`);
    function timeRegexSource(args) {
        let secondsRegexSource = `[0-5]\\d`;
        if (args.precision) {
            secondsRegexSource = `${secondsRegexSource}\\.\\d{${args.precision}}`;
        }
        else if (args.precision == null) {
            secondsRegexSource = `${secondsRegexSource}(\\.\\d+)?`;
        }
        const secondsQuantifier = args.precision ? "+" : "?"; // require seconds if precision is nonzero
        return `([01]\\d|2[0-3]):[0-5]\\d(:${secondsRegexSource})${secondsQuantifier}`;
    }
    function timeRegex(args) {
        return new RegExp(`^${timeRegexSource(args)}$`);
    }
    // Adapted from https://stackoverflow.com/a/3143231
    function datetimeRegex(args) {
        let regex = `${dateRegexSource}T${timeRegexSource(args)}`;
        const opts = [];
        opts.push(args.local ? `Z?` : `Z`);
        if (args.offset)
            opts.push(`([+-]\\d{2}:?\\d{2})`);
        regex = `${regex}(${opts.join("|")})`;
        return new RegExp(`^${regex}$`);
    }
    function isValidIP(ip, version) {
        if ((version === "v4" || !version) && ipv4Regex.test(ip)) {
            return true;
        }
        if ((version === "v6" || !version) && ipv6Regex.test(ip)) {
            return true;
        }
        return false;
    }
    function isValidJWT(jwt, alg) {
        if (!jwtRegex.test(jwt))
            return false;
        try {
            const [header] = jwt.split(".");
            if (!header)
                return false;
            // Convert base64url to base64
            const base64 = header
                .replace(/-/g, "+")
                .replace(/_/g, "/")
                .padEnd(header.length + ((4 - (header.length % 4)) % 4), "=");
            const decoded = JSON.parse(atob(base64));
            if (typeof decoded !== "object" || decoded === null)
                return false;
            if ("typ" in decoded && decoded?.typ !== "JWT")
                return false;
            if (!decoded.alg)
                return false;
            if (alg && decoded.alg !== alg)
                return false;
            return true;
        }
        catch {
            return false;
        }
    }
    function isValidCidr(ip, version) {
        if ((version === "v4" || !version) && ipv4CidrRegex.test(ip)) {
            return true;
        }
        if ((version === "v6" || !version) && ipv6CidrRegex.test(ip)) {
            return true;
        }
        return false;
    }
    class ZodString extends ZodType {
        _parse(input) {
            if (this._def.coerce) {
                input.data = String(input.data);
            }
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.string) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.string,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            const status = new ParseStatus();
            let ctx = undefined;
            for (const check of this._def.checks) {
                if (check.kind === "min") {
                    if (input.data.length < check.value) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_small,
                            minimum: check.value,
                            type: "string",
                            inclusive: true,
                            exact: false,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "max") {
                    if (input.data.length > check.value) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_big,
                            maximum: check.value,
                            type: "string",
                            inclusive: true,
                            exact: false,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "length") {
                    const tooBig = input.data.length > check.value;
                    const tooSmall = input.data.length < check.value;
                    if (tooBig || tooSmall) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        if (tooBig) {
                            addIssueToContext(ctx, {
                                code: ZodIssueCode.too_big,
                                maximum: check.value,
                                type: "string",
                                inclusive: true,
                                exact: true,
                                message: check.message,
                            });
                        }
                        else if (tooSmall) {
                            addIssueToContext(ctx, {
                                code: ZodIssueCode.too_small,
                                minimum: check.value,
                                type: "string",
                                inclusive: true,
                                exact: true,
                                message: check.message,
                            });
                        }
                        status.dirty();
                    }
                }
                else if (check.kind === "email") {
                    if (!emailRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "email",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "emoji") {
                    if (!emojiRegex) {
                        emojiRegex = new RegExp(_emojiRegex, "u");
                    }
                    if (!emojiRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "emoji",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "uuid") {
                    if (!uuidRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "uuid",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "nanoid") {
                    if (!nanoidRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "nanoid",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "cuid") {
                    if (!cuidRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "cuid",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "cuid2") {
                    if (!cuid2Regex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "cuid2",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "ulid") {
                    if (!ulidRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "ulid",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "url") {
                    try {
                        new URL(input.data);
                    }
                    catch {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "url",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "regex") {
                    check.regex.lastIndex = 0;
                    const testResult = check.regex.test(input.data);
                    if (!testResult) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "regex",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "trim") {
                    input.data = input.data.trim();
                }
                else if (check.kind === "includes") {
                    if (!input.data.includes(check.value, check.position)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_string,
                            validation: { includes: check.value, position: check.position },
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "toLowerCase") {
                    input.data = input.data.toLowerCase();
                }
                else if (check.kind === "toUpperCase") {
                    input.data = input.data.toUpperCase();
                }
                else if (check.kind === "startsWith") {
                    if (!input.data.startsWith(check.value)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_string,
                            validation: { startsWith: check.value },
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "endsWith") {
                    if (!input.data.endsWith(check.value)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_string,
                            validation: { endsWith: check.value },
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "datetime") {
                    const regex = datetimeRegex(check);
                    if (!regex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_string,
                            validation: "datetime",
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "date") {
                    const regex = dateRegex;
                    if (!regex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_string,
                            validation: "date",
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "time") {
                    const regex = timeRegex(check);
                    if (!regex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_string,
                            validation: "time",
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "duration") {
                    if (!durationRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "duration",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "ip") {
                    if (!isValidIP(input.data, check.version)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "ip",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "jwt") {
                    if (!isValidJWT(input.data, check.alg)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "jwt",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "cidr") {
                    if (!isValidCidr(input.data, check.version)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "cidr",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "base64") {
                    if (!base64Regex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "base64",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "base64url") {
                    if (!base64urlRegex.test(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            validation: "base64url",
                            code: ZodIssueCode.invalid_string,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else {
                    util.assertNever(check);
                }
            }
            return { status: status.value, value: input.data };
        }
        _regex(regex, validation, message) {
            return this.refinement((data) => regex.test(data), {
                validation,
                code: ZodIssueCode.invalid_string,
                ...errorUtil.errToObj(message),
            });
        }
        _addCheck(check) {
            return new ZodString({
                ...this._def,
                checks: [...this._def.checks, check],
            });
        }
        email(message) {
            return this._addCheck({ kind: "email", ...errorUtil.errToObj(message) });
        }
        url(message) {
            return this._addCheck({ kind: "url", ...errorUtil.errToObj(message) });
        }
        emoji(message) {
            return this._addCheck({ kind: "emoji", ...errorUtil.errToObj(message) });
        }
        uuid(message) {
            return this._addCheck({ kind: "uuid", ...errorUtil.errToObj(message) });
        }
        nanoid(message) {
            return this._addCheck({ kind: "nanoid", ...errorUtil.errToObj(message) });
        }
        cuid(message) {
            return this._addCheck({ kind: "cuid", ...errorUtil.errToObj(message) });
        }
        cuid2(message) {
            return this._addCheck({ kind: "cuid2", ...errorUtil.errToObj(message) });
        }
        ulid(message) {
            return this._addCheck({ kind: "ulid", ...errorUtil.errToObj(message) });
        }
        base64(message) {
            return this._addCheck({ kind: "base64", ...errorUtil.errToObj(message) });
        }
        base64url(message) {
            // base64url encoding is a modification of base64 that can safely be used in URLs and filenames
            return this._addCheck({
                kind: "base64url",
                ...errorUtil.errToObj(message),
            });
        }
        jwt(options) {
            return this._addCheck({ kind: "jwt", ...errorUtil.errToObj(options) });
        }
        ip(options) {
            return this._addCheck({ kind: "ip", ...errorUtil.errToObj(options) });
        }
        cidr(options) {
            return this._addCheck({ kind: "cidr", ...errorUtil.errToObj(options) });
        }
        datetime(options) {
            if (typeof options === "string") {
                return this._addCheck({
                    kind: "datetime",
                    precision: null,
                    offset: false,
                    local: false,
                    message: options,
                });
            }
            return this._addCheck({
                kind: "datetime",
                precision: typeof options?.precision === "undefined" ? null : options?.precision,
                offset: options?.offset ?? false,
                local: options?.local ?? false,
                ...errorUtil.errToObj(options?.message),
            });
        }
        date(message) {
            return this._addCheck({ kind: "date", message });
        }
        time(options) {
            if (typeof options === "string") {
                return this._addCheck({
                    kind: "time",
                    precision: null,
                    message: options,
                });
            }
            return this._addCheck({
                kind: "time",
                precision: typeof options?.precision === "undefined" ? null : options?.precision,
                ...errorUtil.errToObj(options?.message),
            });
        }
        duration(message) {
            return this._addCheck({ kind: "duration", ...errorUtil.errToObj(message) });
        }
        regex(regex, message) {
            return this._addCheck({
                kind: "regex",
                regex: regex,
                ...errorUtil.errToObj(message),
            });
        }
        includes(value, options) {
            return this._addCheck({
                kind: "includes",
                value: value,
                position: options?.position,
                ...errorUtil.errToObj(options?.message),
            });
        }
        startsWith(value, message) {
            return this._addCheck({
                kind: "startsWith",
                value: value,
                ...errorUtil.errToObj(message),
            });
        }
        endsWith(value, message) {
            return this._addCheck({
                kind: "endsWith",
                value: value,
                ...errorUtil.errToObj(message),
            });
        }
        min(minLength, message) {
            return this._addCheck({
                kind: "min",
                value: minLength,
                ...errorUtil.errToObj(message),
            });
        }
        max(maxLength, message) {
            return this._addCheck({
                kind: "max",
                value: maxLength,
                ...errorUtil.errToObj(message),
            });
        }
        length(len, message) {
            return this._addCheck({
                kind: "length",
                value: len,
                ...errorUtil.errToObj(message),
            });
        }
        /**
         * Equivalent to `.min(1)`
         */
        nonempty(message) {
            return this.min(1, errorUtil.errToObj(message));
        }
        trim() {
            return new ZodString({
                ...this._def,
                checks: [...this._def.checks, { kind: "trim" }],
            });
        }
        toLowerCase() {
            return new ZodString({
                ...this._def,
                checks: [...this._def.checks, { kind: "toLowerCase" }],
            });
        }
        toUpperCase() {
            return new ZodString({
                ...this._def,
                checks: [...this._def.checks, { kind: "toUpperCase" }],
            });
        }
        get isDatetime() {
            return !!this._def.checks.find((ch) => ch.kind === "datetime");
        }
        get isDate() {
            return !!this._def.checks.find((ch) => ch.kind === "date");
        }
        get isTime() {
            return !!this._def.checks.find((ch) => ch.kind === "time");
        }
        get isDuration() {
            return !!this._def.checks.find((ch) => ch.kind === "duration");
        }
        get isEmail() {
            return !!this._def.checks.find((ch) => ch.kind === "email");
        }
        get isURL() {
            return !!this._def.checks.find((ch) => ch.kind === "url");
        }
        get isEmoji() {
            return !!this._def.checks.find((ch) => ch.kind === "emoji");
        }
        get isUUID() {
            return !!this._def.checks.find((ch) => ch.kind === "uuid");
        }
        get isNANOID() {
            return !!this._def.checks.find((ch) => ch.kind === "nanoid");
        }
        get isCUID() {
            return !!this._def.checks.find((ch) => ch.kind === "cuid");
        }
        get isCUID2() {
            return !!this._def.checks.find((ch) => ch.kind === "cuid2");
        }
        get isULID() {
            return !!this._def.checks.find((ch) => ch.kind === "ulid");
        }
        get isIP() {
            return !!this._def.checks.find((ch) => ch.kind === "ip");
        }
        get isCIDR() {
            return !!this._def.checks.find((ch) => ch.kind === "cidr");
        }
        get isBase64() {
            return !!this._def.checks.find((ch) => ch.kind === "base64");
        }
        get isBase64url() {
            // base64url encoding is a modification of base64 that can safely be used in URLs and filenames
            return !!this._def.checks.find((ch) => ch.kind === "base64url");
        }
        get minLength() {
            let min = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "min") {
                    if (min === null || ch.value > min)
                        min = ch.value;
                }
            }
            return min;
        }
        get maxLength() {
            let max = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "max") {
                    if (max === null || ch.value < max)
                        max = ch.value;
                }
            }
            return max;
        }
    }
    ZodString.create = (params) => {
        return new ZodString({
            checks: [],
            typeName: ZodFirstPartyTypeKind.ZodString,
            coerce: params?.coerce ?? false,
            ...processCreateParams(params),
        });
    };
    // https://stackoverflow.com/questions/3966484/why-does-modulus-operator-return-fractional-number-in-javascript/31711034#31711034
    function floatSafeRemainder(val, step) {
        const valDecCount = (val.toString().split(".")[1] || "").length;
        const stepDecCount = (step.toString().split(".")[1] || "").length;
        const decCount = valDecCount > stepDecCount ? valDecCount : stepDecCount;
        const valInt = Number.parseInt(val.toFixed(decCount).replace(".", ""));
        const stepInt = Number.parseInt(step.toFixed(decCount).replace(".", ""));
        return (valInt % stepInt) / 10 ** decCount;
    }
    class ZodNumber extends ZodType {
        constructor() {
            super(...arguments);
            this.min = this.gte;
            this.max = this.lte;
            this.step = this.multipleOf;
        }
        _parse(input) {
            if (this._def.coerce) {
                input.data = Number(input.data);
            }
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.number) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.number,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            let ctx = undefined;
            const status = new ParseStatus();
            for (const check of this._def.checks) {
                if (check.kind === "int") {
                    if (!util.isInteger(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.invalid_type,
                            expected: "integer",
                            received: "float",
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "min") {
                    const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
                    if (tooSmall) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_small,
                            minimum: check.value,
                            type: "number",
                            inclusive: check.inclusive,
                            exact: false,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "max") {
                    const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
                    if (tooBig) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_big,
                            maximum: check.value,
                            type: "number",
                            inclusive: check.inclusive,
                            exact: false,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "multipleOf") {
                    if (floatSafeRemainder(input.data, check.value) !== 0) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.not_multiple_of,
                            multipleOf: check.value,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "finite") {
                    if (!Number.isFinite(input.data)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.not_finite,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else {
                    util.assertNever(check);
                }
            }
            return { status: status.value, value: input.data };
        }
        gte(value, message) {
            return this.setLimit("min", value, true, errorUtil.toString(message));
        }
        gt(value, message) {
            return this.setLimit("min", value, false, errorUtil.toString(message));
        }
        lte(value, message) {
            return this.setLimit("max", value, true, errorUtil.toString(message));
        }
        lt(value, message) {
            return this.setLimit("max", value, false, errorUtil.toString(message));
        }
        setLimit(kind, value, inclusive, message) {
            return new ZodNumber({
                ...this._def,
                checks: [
                    ...this._def.checks,
                    {
                        kind,
                        value,
                        inclusive,
                        message: errorUtil.toString(message),
                    },
                ],
            });
        }
        _addCheck(check) {
            return new ZodNumber({
                ...this._def,
                checks: [...this._def.checks, check],
            });
        }
        int(message) {
            return this._addCheck({
                kind: "int",
                message: errorUtil.toString(message),
            });
        }
        positive(message) {
            return this._addCheck({
                kind: "min",
                value: 0,
                inclusive: false,
                message: errorUtil.toString(message),
            });
        }
        negative(message) {
            return this._addCheck({
                kind: "max",
                value: 0,
                inclusive: false,
                message: errorUtil.toString(message),
            });
        }
        nonpositive(message) {
            return this._addCheck({
                kind: "max",
                value: 0,
                inclusive: true,
                message: errorUtil.toString(message),
            });
        }
        nonnegative(message) {
            return this._addCheck({
                kind: "min",
                value: 0,
                inclusive: true,
                message: errorUtil.toString(message),
            });
        }
        multipleOf(value, message) {
            return this._addCheck({
                kind: "multipleOf",
                value: value,
                message: errorUtil.toString(message),
            });
        }
        finite(message) {
            return this._addCheck({
                kind: "finite",
                message: errorUtil.toString(message),
            });
        }
        safe(message) {
            return this._addCheck({
                kind: "min",
                inclusive: true,
                value: Number.MIN_SAFE_INTEGER,
                message: errorUtil.toString(message),
            })._addCheck({
                kind: "max",
                inclusive: true,
                value: Number.MAX_SAFE_INTEGER,
                message: errorUtil.toString(message),
            });
        }
        get minValue() {
            let min = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "min") {
                    if (min === null || ch.value > min)
                        min = ch.value;
                }
            }
            return min;
        }
        get maxValue() {
            let max = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "max") {
                    if (max === null || ch.value < max)
                        max = ch.value;
                }
            }
            return max;
        }
        get isInt() {
            return !!this._def.checks.find((ch) => ch.kind === "int" || (ch.kind === "multipleOf" && util.isInteger(ch.value)));
        }
        get isFinite() {
            let max = null;
            let min = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "finite" || ch.kind === "int" || ch.kind === "multipleOf") {
                    return true;
                }
                else if (ch.kind === "min") {
                    if (min === null || ch.value > min)
                        min = ch.value;
                }
                else if (ch.kind === "max") {
                    if (max === null || ch.value < max)
                        max = ch.value;
                }
            }
            return Number.isFinite(min) && Number.isFinite(max);
        }
    }
    ZodNumber.create = (params) => {
        return new ZodNumber({
            checks: [],
            typeName: ZodFirstPartyTypeKind.ZodNumber,
            coerce: params?.coerce || false,
            ...processCreateParams(params),
        });
    };
    class ZodBigInt extends ZodType {
        constructor() {
            super(...arguments);
            this.min = this.gte;
            this.max = this.lte;
        }
        _parse(input) {
            if (this._def.coerce) {
                try {
                    input.data = BigInt(input.data);
                }
                catch {
                    return this._getInvalidInput(input);
                }
            }
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.bigint) {
                return this._getInvalidInput(input);
            }
            let ctx = undefined;
            const status = new ParseStatus();
            for (const check of this._def.checks) {
                if (check.kind === "min") {
                    const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
                    if (tooSmall) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_small,
                            type: "bigint",
                            minimum: check.value,
                            inclusive: check.inclusive,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "max") {
                    const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
                    if (tooBig) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_big,
                            type: "bigint",
                            maximum: check.value,
                            inclusive: check.inclusive,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "multipleOf") {
                    if (input.data % check.value !== BigInt(0)) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.not_multiple_of,
                            multipleOf: check.value,
                            message: check.message,
                        });
                        status.dirty();
                    }
                }
                else {
                    util.assertNever(check);
                }
            }
            return { status: status.value, value: input.data };
        }
        _getInvalidInput(input) {
            const ctx = this._getOrReturnCtx(input);
            addIssueToContext(ctx, {
                code: ZodIssueCode.invalid_type,
                expected: ZodParsedType.bigint,
                received: ctx.parsedType,
            });
            return INVALID;
        }
        gte(value, message) {
            return this.setLimit("min", value, true, errorUtil.toString(message));
        }
        gt(value, message) {
            return this.setLimit("min", value, false, errorUtil.toString(message));
        }
        lte(value, message) {
            return this.setLimit("max", value, true, errorUtil.toString(message));
        }
        lt(value, message) {
            return this.setLimit("max", value, false, errorUtil.toString(message));
        }
        setLimit(kind, value, inclusive, message) {
            return new ZodBigInt({
                ...this._def,
                checks: [
                    ...this._def.checks,
                    {
                        kind,
                        value,
                        inclusive,
                        message: errorUtil.toString(message),
                    },
                ],
            });
        }
        _addCheck(check) {
            return new ZodBigInt({
                ...this._def,
                checks: [...this._def.checks, check],
            });
        }
        positive(message) {
            return this._addCheck({
                kind: "min",
                value: BigInt(0),
                inclusive: false,
                message: errorUtil.toString(message),
            });
        }
        negative(message) {
            return this._addCheck({
                kind: "max",
                value: BigInt(0),
                inclusive: false,
                message: errorUtil.toString(message),
            });
        }
        nonpositive(message) {
            return this._addCheck({
                kind: "max",
                value: BigInt(0),
                inclusive: true,
                message: errorUtil.toString(message),
            });
        }
        nonnegative(message) {
            return this._addCheck({
                kind: "min",
                value: BigInt(0),
                inclusive: true,
                message: errorUtil.toString(message),
            });
        }
        multipleOf(value, message) {
            return this._addCheck({
                kind: "multipleOf",
                value,
                message: errorUtil.toString(message),
            });
        }
        get minValue() {
            let min = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "min") {
                    if (min === null || ch.value > min)
                        min = ch.value;
                }
            }
            return min;
        }
        get maxValue() {
            let max = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "max") {
                    if (max === null || ch.value < max)
                        max = ch.value;
                }
            }
            return max;
        }
    }
    ZodBigInt.create = (params) => {
        return new ZodBigInt({
            checks: [],
            typeName: ZodFirstPartyTypeKind.ZodBigInt,
            coerce: params?.coerce ?? false,
            ...processCreateParams(params),
        });
    };
    class ZodBoolean extends ZodType {
        _parse(input) {
            if (this._def.coerce) {
                input.data = Boolean(input.data);
            }
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.boolean) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.boolean,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            return OK(input.data);
        }
    }
    ZodBoolean.create = (params) => {
        return new ZodBoolean({
            typeName: ZodFirstPartyTypeKind.ZodBoolean,
            coerce: params?.coerce || false,
            ...processCreateParams(params),
        });
    };
    class ZodDate extends ZodType {
        _parse(input) {
            if (this._def.coerce) {
                input.data = new Date(input.data);
            }
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.date) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.date,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            if (Number.isNaN(input.data.getTime())) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_date,
                });
                return INVALID;
            }
            const status = new ParseStatus();
            let ctx = undefined;
            for (const check of this._def.checks) {
                if (check.kind === "min") {
                    if (input.data.getTime() < check.value) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_small,
                            message: check.message,
                            inclusive: true,
                            exact: false,
                            minimum: check.value,
                            type: "date",
                        });
                        status.dirty();
                    }
                }
                else if (check.kind === "max") {
                    if (input.data.getTime() > check.value) {
                        ctx = this._getOrReturnCtx(input, ctx);
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.too_big,
                            message: check.message,
                            inclusive: true,
                            exact: false,
                            maximum: check.value,
                            type: "date",
                        });
                        status.dirty();
                    }
                }
                else {
                    util.assertNever(check);
                }
            }
            return {
                status: status.value,
                value: new Date(input.data.getTime()),
            };
        }
        _addCheck(check) {
            return new ZodDate({
                ...this._def,
                checks: [...this._def.checks, check],
            });
        }
        min(minDate, message) {
            return this._addCheck({
                kind: "min",
                value: minDate.getTime(),
                message: errorUtil.toString(message),
            });
        }
        max(maxDate, message) {
            return this._addCheck({
                kind: "max",
                value: maxDate.getTime(),
                message: errorUtil.toString(message),
            });
        }
        get minDate() {
            let min = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "min") {
                    if (min === null || ch.value > min)
                        min = ch.value;
                }
            }
            return min != null ? new Date(min) : null;
        }
        get maxDate() {
            let max = null;
            for (const ch of this._def.checks) {
                if (ch.kind === "max") {
                    if (max === null || ch.value < max)
                        max = ch.value;
                }
            }
            return max != null ? new Date(max) : null;
        }
    }
    ZodDate.create = (params) => {
        return new ZodDate({
            checks: [],
            coerce: params?.coerce || false,
            typeName: ZodFirstPartyTypeKind.ZodDate,
            ...processCreateParams(params),
        });
    };
    class ZodSymbol extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.symbol) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.symbol,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            return OK(input.data);
        }
    }
    ZodSymbol.create = (params) => {
        return new ZodSymbol({
            typeName: ZodFirstPartyTypeKind.ZodSymbol,
            ...processCreateParams(params),
        });
    };
    class ZodUndefined extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.undefined) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.undefined,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            return OK(input.data);
        }
    }
    ZodUndefined.create = (params) => {
        return new ZodUndefined({
            typeName: ZodFirstPartyTypeKind.ZodUndefined,
            ...processCreateParams(params),
        });
    };
    class ZodNull extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.null) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.null,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            return OK(input.data);
        }
    }
    ZodNull.create = (params) => {
        return new ZodNull({
            typeName: ZodFirstPartyTypeKind.ZodNull,
            ...processCreateParams(params),
        });
    };
    class ZodAny extends ZodType {
        constructor() {
            super(...arguments);
            // to prevent instances of other classes from extending ZodAny. this causes issues with catchall in ZodObject.
            this._any = true;
        }
        _parse(input) {
            return OK(input.data);
        }
    }
    ZodAny.create = (params) => {
        return new ZodAny({
            typeName: ZodFirstPartyTypeKind.ZodAny,
            ...processCreateParams(params),
        });
    };
    class ZodUnknown extends ZodType {
        constructor() {
            super(...arguments);
            // required
            this._unknown = true;
        }
        _parse(input) {
            return OK(input.data);
        }
    }
    ZodUnknown.create = (params) => {
        return new ZodUnknown({
            typeName: ZodFirstPartyTypeKind.ZodUnknown,
            ...processCreateParams(params),
        });
    };
    class ZodNever extends ZodType {
        _parse(input) {
            const ctx = this._getOrReturnCtx(input);
            addIssueToContext(ctx, {
                code: ZodIssueCode.invalid_type,
                expected: ZodParsedType.never,
                received: ctx.parsedType,
            });
            return INVALID;
        }
    }
    ZodNever.create = (params) => {
        return new ZodNever({
            typeName: ZodFirstPartyTypeKind.ZodNever,
            ...processCreateParams(params),
        });
    };
    class ZodVoid extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.undefined) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.void,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            return OK(input.data);
        }
    }
    ZodVoid.create = (params) => {
        return new ZodVoid({
            typeName: ZodFirstPartyTypeKind.ZodVoid,
            ...processCreateParams(params),
        });
    };
    class ZodArray extends ZodType {
        _parse(input) {
            const { ctx, status } = this._processInputParams(input);
            const def = this._def;
            if (ctx.parsedType !== ZodParsedType.array) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.array,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            if (def.exactLength !== null) {
                const tooBig = ctx.data.length > def.exactLength.value;
                const tooSmall = ctx.data.length < def.exactLength.value;
                if (tooBig || tooSmall) {
                    addIssueToContext(ctx, {
                        code: tooBig ? ZodIssueCode.too_big : ZodIssueCode.too_small,
                        minimum: (tooSmall ? def.exactLength.value : undefined),
                        maximum: (tooBig ? def.exactLength.value : undefined),
                        type: "array",
                        inclusive: true,
                        exact: true,
                        message: def.exactLength.message,
                    });
                    if (tooBig) return INVALID;
                    status.dirty();
                }
            }
            if (def.minLength !== null) {
                if (ctx.data.length < def.minLength.value) {
                    addIssueToContext(ctx, {
                        code: ZodIssueCode.too_small,
                        minimum: def.minLength.value,
                        type: "array",
                        inclusive: true,
                        exact: false,
                        message: def.minLength.message,
                    });
                    status.dirty();
                }
            }
            if (def.maxLength !== null) {
                if (ctx.data.length > def.maxLength.value) {
                    addIssueToContext(ctx, {
                        code: ZodIssueCode.too_big,
                        maximum: def.maxLength.value,
                        type: "array",
                        inclusive: true,
                        exact: false,
                        message: def.maxLength.message,
                    });
                    return INVALID;
                }
            }
            if (ctx.common.async) {
                return Promise.all([...ctx.data].map((item, i) => {
                    return def.type._parseAsync(new ParseInputLazyPath(ctx, item, ctx.path, i));
                })).then((result) => {
                    return ParseStatus.mergeArray(status, result);
                });
            }
            const result = [...ctx.data].map((item, i) => {
                return def.type._parseSync(new ParseInputLazyPath(ctx, item, ctx.path, i));
            });
            return ParseStatus.mergeArray(status, result);
        }
        get element() {
            return this._def.type;
        }
        min(minLength, message) {
            return new ZodArray({
                ...this._def,
                minLength: { value: minLength, message: errorUtil.toString(message) },
            });
        }
        max(maxLength, message) {
            return new ZodArray({
                ...this._def,
                maxLength: { value: maxLength, message: errorUtil.toString(message) },
            });
        }
        length(len, message) {
            return new ZodArray({
                ...this._def,
                exactLength: { value: len, message: errorUtil.toString(message) },
            });
        }
        nonempty(message) {
            return this.min(1, message);
        }
    }
    ZodArray.create = (schema, params) => {
        return new ZodArray({
            type: schema,
            minLength: null,
            maxLength: null,
            exactLength: null,
            typeName: ZodFirstPartyTypeKind.ZodArray,
            ...processCreateParams(params),
        });
    };
    function deepPartialify(schema) {
        if (schema instanceof ZodObject) {
            const newShape = {};
            for (const key in schema.shape) {
                const fieldSchema = schema.shape[key];
                newShape[key] = ZodOptional.create(deepPartialify(fieldSchema));
            }
            return new ZodObject({
                ...schema._def,
                shape: () => newShape,
            });
        }
        else if (schema instanceof ZodArray) {
            return new ZodArray({
                ...schema._def,
                type: deepPartialify(schema.element),
            });
        }
        else if (schema instanceof ZodOptional) {
            return ZodOptional.create(deepPartialify(schema.unwrap()));
        }
        else if (schema instanceof ZodNullable) {
            return ZodNullable.create(deepPartialify(schema.unwrap()));
        }
        else if (schema instanceof ZodTuple) {
            return ZodTuple.create(schema.items.map((item) => deepPartialify(item)));
        }
        else {
            return schema;
        }
    }
    class ZodObject extends ZodType {
        constructor() {
            super(...arguments);
            this._cached = null;
            /**
             * @deprecated In most cases, this is no longer needed - unknown properties are now silently stripped.
             * If you want to pass through unknown properties, use `.passthrough()` instead.
             */
            this.nonstrict = this.passthrough;
            // extend<
            //   Augmentation extends ZodRawShape,
            //   NewOutput extends util.flatten<{
            //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
            //       ? Augmentation[k]["_output"]
            //       : k extends keyof Output
            //       ? Output[k]
            //       : never;
            //   }>,
            //   NewInput extends util.flatten<{
            //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
            //       ? Augmentation[k]["_input"]
            //       : k extends keyof Input
            //       ? Input[k]
            //       : never;
            //   }>
            // >(
            //   augmentation: Augmentation
            // ): ZodObject<
            //   extendShape<T, Augmentation>,
            //   UnknownKeys,
            //   Catchall,
            //   NewOutput,
            //   NewInput
            // > {
            //   return new ZodObject({
            //     ...this._def,
            //     shape: () => ({
            //       ...this._def.shape(),
            //       ...augmentation,
            //     }),
            //   }) as any;
            // }
            /**
             * @deprecated Use `.extend` instead
             *  */
            this.augment = this.extend;
        }
        _getCached() {
            if (this._cached !== null)
                return this._cached;
            const shape = this._def.shape();
            const keys = util.objectKeys(shape);
            this._cached = { shape, keys };
            return this._cached;
        }
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.object) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.object,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            const { status, ctx } = this._processInputParams(input);
            const { shape, keys: shapeKeys } = this._getCached();
            const extraKeys = [];
            if (!(this._def.catchall instanceof ZodNever && this._def.unknownKeys === "strip")) {
                for (const key in ctx.data) {
                    if (!shapeKeys.includes(key)) {
                        extraKeys.push(key);
                    }
                }
            }
            const pairs = [];
            for (const key of shapeKeys) {
                const keyValidator = shape[key];
                const value = ctx.data[key];
                pairs.push({
                    key: { status: "valid", value: key },
                    value: keyValidator._parse(new ParseInputLazyPath(ctx, value, ctx.path, key)),
                    alwaysSet: key in ctx.data,
                });
            }
            if (this._def.catchall instanceof ZodNever) {
                const unknownKeys = this._def.unknownKeys;
                if (unknownKeys === "passthrough") {
                    for (const key of extraKeys) {
                        pairs.push({
                            key: { status: "valid", value: key },
                            value: { status: "valid", value: ctx.data[key] },
                        });
                    }
                }
                else if (unknownKeys === "strict") {
                    if (extraKeys.length > 0) {
                        addIssueToContext(ctx, {
                            code: ZodIssueCode.unrecognized_keys,
                            keys: extraKeys,
                        });
                        status.dirty();
                    }
                }
                else if (unknownKeys === "strip") ;
                else {
                    throw new Error(`Internal ZodObject error: invalid unknownKeys value.`);
                }
            }
            else {
                // run catchall validation
                const catchall = this._def.catchall;
                for (const key of extraKeys) {
                    const value = ctx.data[key];
                    pairs.push({
                        key: { status: "valid", value: key },
                        value: catchall._parse(new ParseInputLazyPath(ctx, value, ctx.path, key) //, ctx.child(key), value, getParsedType(value)
                        ),
                        alwaysSet: key in ctx.data,
                    });
                }
            }
            if (ctx.common.async) {
                return Promise.resolve()
                    .then(async () => {
                    const syncPairs = [];
                    for (const pair of pairs) {
                        const key = await pair.key;
                        const value = await pair.value;
                        syncPairs.push({
                            key,
                            value,
                            alwaysSet: pair.alwaysSet,
                        });
                    }
                    return syncPairs;
                })
                    .then((syncPairs) => {
                    return ParseStatus.mergeObjectSync(status, syncPairs);
                });
            }
            else {
                return ParseStatus.mergeObjectSync(status, pairs);
            }
        }
        get shape() {
            return this._def.shape();
        }
        strict(message) {
            return new ZodObject({
                ...this._def,
                unknownKeys: "strict",
                ...(message !== undefined
                    ? {
                        errorMap: (issue, ctx) => {
                            const defaultError = this._def.errorMap?.(issue, ctx).message ?? ctx.defaultError;
                            if (issue.code === "unrecognized_keys")
                                return {
                                    message: errorUtil.errToObj(message).message ?? defaultError,
                                };
                            return {
                                message: defaultError,
                            };
                        },
                    }
                    : {}),
            });
        }
        strip() {
            return new ZodObject({
                ...this._def,
                unknownKeys: "strip",
            });
        }
        passthrough() {
            return new ZodObject({
                ...this._def,
                unknownKeys: "passthrough",
            });
        }
        // const AugmentFactory =
        //   <Def extends ZodObjectDef>(def: Def) =>
        //   <Augmentation extends ZodRawShape>(
        //     augmentation: Augmentation
        //   ): ZodObject<
        //     extendShape<ReturnType<Def["shape"]>, Augmentation>,
        //     Def["unknownKeys"],
        //     Def["catchall"]
        //   > => {
        //     return new ZodObject({
        //       ...def,
        //       shape: () => ({
        //         ...def.shape(),
        //         ...augmentation,
        //       }),
        //     }) as any;
        //   };
        extend(augmentation) {
            return new ZodObject({
                ...this._def,
                shape: () => ({
                    ...this._def.shape(),
                    ...augmentation,
                }),
            });
        }
        /**
         * Prior to zod@1.0.12 there was a bug in the
         * inferred type of merged objects. Please
         * upgrade if you are experiencing issues.
         */
        merge(merging) {
            const merged = new ZodObject({
                unknownKeys: merging._def.unknownKeys,
                catchall: merging._def.catchall,
                shape: () => ({
                    ...this._def.shape(),
                    ...merging._def.shape(),
                }),
                typeName: ZodFirstPartyTypeKind.ZodObject,
            });
            return merged;
        }
        // merge<
        //   Incoming extends AnyZodObject,
        //   Augmentation extends Incoming["shape"],
        //   NewOutput extends {
        //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
        //       ? Augmentation[k]["_output"]
        //       : k extends keyof Output
        //       ? Output[k]
        //       : never;
        //   },
        //   NewInput extends {
        //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
        //       ? Augmentation[k]["_input"]
        //       : k extends keyof Input
        //       ? Input[k]
        //       : never;
        //   }
        // >(
        //   merging: Incoming
        // ): ZodObject<
        //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
        //   Incoming["_def"]["unknownKeys"],
        //   Incoming["_def"]["catchall"],
        //   NewOutput,
        //   NewInput
        // > {
        //   const merged: any = new ZodObject({
        //     unknownKeys: merging._def.unknownKeys,
        //     catchall: merging._def.catchall,
        //     shape: () =>
        //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
        //     typeName: ZodFirstPartyTypeKind.ZodObject,
        //   }) as any;
        //   return merged;
        // }
        setKey(key, schema) {
            return this.augment({ [key]: schema });
        }
        // merge<Incoming extends AnyZodObject>(
        //   merging: Incoming
        // ): //ZodObject<T & Incoming["_shape"], UnknownKeys, Catchall> = (merging) => {
        // ZodObject<
        //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
        //   Incoming["_def"]["unknownKeys"],
        //   Incoming["_def"]["catchall"]
        // > {
        //   // const mergedShape = objectUtil.mergeShapes(
        //   //   this._def.shape(),
        //   //   merging._def.shape()
        //   // );
        //   const merged: any = new ZodObject({
        //     unknownKeys: merging._def.unknownKeys,
        //     catchall: merging._def.catchall,
        //     shape: () =>
        //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
        //     typeName: ZodFirstPartyTypeKind.ZodObject,
        //   }) as any;
        //   return merged;
        // }
        catchall(index) {
            return new ZodObject({
                ...this._def,
                catchall: index,
            });
        }
        pick(mask) {
            const shape = {};
            for (const key of util.objectKeys(mask)) {
                if (mask[key] && this.shape[key]) {
                    shape[key] = this.shape[key];
                }
            }
            return new ZodObject({
                ...this._def,
                shape: () => shape,
            });
        }
        omit(mask) {
            const shape = {};
            for (const key of util.objectKeys(this.shape)) {
                if (!mask[key]) {
                    shape[key] = this.shape[key];
                }
            }
            return new ZodObject({
                ...this._def,
                shape: () => shape,
            });
        }
        /**
         * @deprecated
         */
        deepPartial() {
            return deepPartialify(this);
        }
        partial(mask) {
            const newShape = {};
            for (const key of util.objectKeys(this.shape)) {
                const fieldSchema = this.shape[key];
                if (mask && !mask[key]) {
                    newShape[key] = fieldSchema;
                }
                else {
                    newShape[key] = fieldSchema.optional();
                }
            }
            return new ZodObject({
                ...this._def,
                shape: () => newShape,
            });
        }
        required(mask) {
            const newShape = {};
            for (const key of util.objectKeys(this.shape)) {
                if (mask && !mask[key]) {
                    newShape[key] = this.shape[key];
                }
                else {
                    const fieldSchema = this.shape[key];
                    let newField = fieldSchema;
                    while (newField instanceof ZodOptional) {
                        newField = newField._def.innerType;
                    }
                    newShape[key] = newField;
                }
            }
            return new ZodObject({
                ...this._def,
                shape: () => newShape,
            });
        }
        keyof() {
            return createZodEnum(util.objectKeys(this.shape));
        }
    }
    ZodObject.create = (shape, params) => {
        return new ZodObject({
            shape: () => shape,
            unknownKeys: "strip",
            catchall: ZodNever.create(),
            typeName: ZodFirstPartyTypeKind.ZodObject,
            ...processCreateParams(params),
        });
    };
    ZodObject.strictCreate = (shape, params) => {
        return new ZodObject({
            shape: () => shape,
            unknownKeys: "strict",
            catchall: ZodNever.create(),
            typeName: ZodFirstPartyTypeKind.ZodObject,
            ...processCreateParams(params),
        });
    };
    ZodObject.lazycreate = (shape, params) => {
        return new ZodObject({
            shape,
            unknownKeys: "strip",
            catchall: ZodNever.create(),
            typeName: ZodFirstPartyTypeKind.ZodObject,
            ...processCreateParams(params),
        });
    };
    class ZodUnion extends ZodType {
        _parse(input) {
            const { ctx } = this._processInputParams(input);
            const options = this._def.options;
            function handleResults(results) {
                // return first issue-free validation if it exists
                for (const result of results) {
                    if (result.result.status === "valid") {
                        return result.result;
                    }
                }
                for (const result of results) {
                    if (result.result.status === "dirty") {
                        // add issues from dirty option
                        ctx.common.issues.push(...result.ctx.common.issues);
                        return result.result;
                    }
                }
                // return invalid
                const unionErrors = results.map((result) => new ZodError(result.ctx.common.issues));
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_union,
                    unionErrors,
                });
                return INVALID;
            }
            if (ctx.common.async) {
                return Promise.all(options.map(async (option) => {
                    const childCtx = {
                        ...ctx,
                        common: {
                            ...ctx.common,
                            issues: [],
                        },
                        parent: null,
                    };
                    return {
                        result: await option._parseAsync({
                            data: ctx.data,
                            path: ctx.path,
                            parent: childCtx,
                        }),
                        ctx: childCtx,
                    };
                })).then(handleResults);
            }
            else {
                let dirty = undefined;
                const issues = [];
                for (const option of options) {
                    const childCtx = {
                        ...ctx,
                        common: {
                            ...ctx.common,
                            issues: [],
                        },
                        parent: null,
                    };
                    const result = option._parseSync({
                        data: ctx.data,
                        path: ctx.path,
                        parent: childCtx,
                    });
                    if (result.status === "valid") {
                        return result;
                    }
                    else if (result.status === "dirty" && !dirty) {
                        dirty = { result, ctx: childCtx };
                    }
                    if (childCtx.common.issues.length) {
                        issues.push(childCtx.common.issues);
                    }
                }
                if (dirty) {
                    ctx.common.issues.push(...dirty.ctx.common.issues);
                    return dirty.result;
                }
                const unionErrors = issues.map((issues) => new ZodError(issues));
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_union,
                    unionErrors,
                });
                return INVALID;
            }
        }
        get options() {
            return this._def.options;
        }
    }
    ZodUnion.create = (types, params) => {
        return new ZodUnion({
            options: types,
            typeName: ZodFirstPartyTypeKind.ZodUnion,
            ...processCreateParams(params),
        });
    };
    function mergeValues(a, b) {
        const aType = getParsedType(a);
        const bType = getParsedType(b);
        if (a === b) {
            return { valid: true, data: a };
        }
        else if (aType === ZodParsedType.object && bType === ZodParsedType.object) {
            const bKeys = util.objectKeys(b);
            const sharedKeys = util.objectKeys(a).filter((key) => bKeys.indexOf(key) !== -1);
            const newObj = { ...a, ...b };
            for (const key of sharedKeys) {
                const sharedValue = mergeValues(a[key], b[key]);
                if (!sharedValue.valid) {
                    return { valid: false };
                }
                newObj[key] = sharedValue.data;
            }
            return { valid: true, data: newObj };
        }
        else if (aType === ZodParsedType.array && bType === ZodParsedType.array) {
            if (a.length !== b.length) {
                return { valid: false };
            }
            const newArray = [];
            for (let index = 0; index < a.length; index++) {
                const itemA = a[index];
                const itemB = b[index];
                const sharedValue = mergeValues(itemA, itemB);
                if (!sharedValue.valid) {
                    return { valid: false };
                }
                newArray.push(sharedValue.data);
            }
            return { valid: true, data: newArray };
        }
        else if (aType === ZodParsedType.date && bType === ZodParsedType.date && +a === +b) {
            return { valid: true, data: a };
        }
        else {
            return { valid: false };
        }
    }
    class ZodIntersection extends ZodType {
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            const handleParsed = (parsedLeft, parsedRight) => {
                if (isAborted(parsedLeft) || isAborted(parsedRight)) {
                    return INVALID;
                }
                const merged = mergeValues(parsedLeft.value, parsedRight.value);
                if (!merged.valid) {
                    addIssueToContext(ctx, {
                        code: ZodIssueCode.invalid_intersection_types,
                    });
                    return INVALID;
                }
                if (isDirty(parsedLeft) || isDirty(parsedRight)) {
                    status.dirty();
                }
                return { status: status.value, value: merged.data };
            };
            if (ctx.common.async) {
                return Promise.all([
                    this._def.left._parseAsync({
                        data: ctx.data,
                        path: ctx.path,
                        parent: ctx,
                    }),
                    this._def.right._parseAsync({
                        data: ctx.data,
                        path: ctx.path,
                        parent: ctx,
                    }),
                ]).then(([left, right]) => handleParsed(left, right));
            }
            else {
                return handleParsed(this._def.left._parseSync({
                    data: ctx.data,
                    path: ctx.path,
                    parent: ctx,
                }), this._def.right._parseSync({
                    data: ctx.data,
                    path: ctx.path,
                    parent: ctx,
                }));
            }
        }
    }
    ZodIntersection.create = (left, right, params) => {
        return new ZodIntersection({
            left: left,
            right: right,
            typeName: ZodFirstPartyTypeKind.ZodIntersection,
            ...processCreateParams(params),
        });
    };
    // type ZodTupleItems = [ZodTypeAny, ...ZodTypeAny[]];
    class ZodTuple extends ZodType {
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            if (ctx.parsedType !== ZodParsedType.array) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.array,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            if (ctx.data.length < this._def.items.length) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.too_small,
                    minimum: this._def.items.length,
                    inclusive: true,
                    exact: false,
                    type: "array",
                });
                return INVALID;
            }
            const rest = this._def.rest;
            if (!rest && ctx.data.length > this._def.items.length) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.too_big,
                    maximum: this._def.items.length,
                    inclusive: true,
                    exact: false,
                    type: "array",
                });
                return INVALID;
            }
            const items = [...ctx.data]
                .map((item, itemIndex) => {
                const schema = this._def.items[itemIndex] || this._def.rest;
                if (!schema)
                    return null;
                return schema._parse(new ParseInputLazyPath(ctx, item, ctx.path, itemIndex));
            })
                .filter((x) => !!x); // filter nulls
            if (ctx.common.async) {
                return Promise.all(items).then((results) => {
                    return ParseStatus.mergeArray(status, results);
                });
            }
            else {
                return ParseStatus.mergeArray(status, items);
            }
        }
        get items() {
            return this._def.items;
        }
        rest(rest) {
            return new ZodTuple({
                ...this._def,
                rest,
            });
        }
    }
    ZodTuple.create = (schemas, params) => {
        if (!Array.isArray(schemas)) {
            throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
        }
        return new ZodTuple({
            items: schemas,
            typeName: ZodFirstPartyTypeKind.ZodTuple,
            rest: null,
            ...processCreateParams(params),
        });
    };
    class ZodRecord extends ZodType {
        get keySchema() {
            return this._def.keyType;
        }
        get valueSchema() {
            return this._def.valueType;
        }
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            if (ctx.parsedType !== ZodParsedType.object) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.object,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            const pairs = [];
            const keyType = this._def.keyType;
            const valueType = this._def.valueType;
            for (const key in ctx.data) {
                pairs.push({
                    key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, key)),
                    value: valueType._parse(new ParseInputLazyPath(ctx, ctx.data[key], ctx.path, key)),
                    alwaysSet: key in ctx.data,
                });
            }
            if (ctx.common.async) {
                return ParseStatus.mergeObjectAsync(status, pairs);
            }
            else {
                return ParseStatus.mergeObjectSync(status, pairs);
            }
        }
        get element() {
            return this._def.valueType;
        }
        static create(first, second, third) {
            if (second instanceof ZodType) {
                return new ZodRecord({
                    keyType: first,
                    valueType: second,
                    typeName: ZodFirstPartyTypeKind.ZodRecord,
                    ...processCreateParams(third),
                });
            }
            return new ZodRecord({
                keyType: ZodString.create(),
                valueType: first,
                typeName: ZodFirstPartyTypeKind.ZodRecord,
                ...processCreateParams(second),
            });
        }
    }
    class ZodMap extends ZodType {
        get keySchema() {
            return this._def.keyType;
        }
        get valueSchema() {
            return this._def.valueType;
        }
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            if (ctx.parsedType !== ZodParsedType.map) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.map,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            const keyType = this._def.keyType;
            const valueType = this._def.valueType;
            const pairs = [...ctx.data.entries()].map(([key, value], index) => {
                return {
                    key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, [index, "key"])),
                    value: valueType._parse(new ParseInputLazyPath(ctx, value, ctx.path, [index, "value"])),
                };
            });
            if (ctx.common.async) {
                const finalMap = new Map();
                return Promise.resolve().then(async () => {
                    for (const pair of pairs) {
                        const key = await pair.key;
                        const value = await pair.value;
                        if (key.status === "aborted" || value.status === "aborted") {
                            return INVALID;
                        }
                        if (key.status === "dirty" || value.status === "dirty") {
                            status.dirty();
                        }
                        finalMap.set(key.value, value.value);
                    }
                    return { status: status.value, value: finalMap };
                });
            }
            else {
                const finalMap = new Map();
                for (const pair of pairs) {
                    const key = pair.key;
                    const value = pair.value;
                    if (key.status === "aborted" || value.status === "aborted") {
                        return INVALID;
                    }
                    if (key.status === "dirty" || value.status === "dirty") {
                        status.dirty();
                    }
                    finalMap.set(key.value, value.value);
                }
                return { status: status.value, value: finalMap };
            }
        }
    }
    ZodMap.create = (keyType, valueType, params) => {
        return new ZodMap({
            valueType,
            keyType,
            typeName: ZodFirstPartyTypeKind.ZodMap,
            ...processCreateParams(params),
        });
    };
    class ZodSet extends ZodType {
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            if (ctx.parsedType !== ZodParsedType.set) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.set,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            const def = this._def;
            if (def.minSize !== null) {
                if (ctx.data.size < def.minSize.value) {
                    addIssueToContext(ctx, {
                        code: ZodIssueCode.too_small,
                        minimum: def.minSize.value,
                        type: "set",
                        inclusive: true,
                        exact: false,
                        message: def.minSize.message,
                    });
                    status.dirty();
                }
            }
            if (def.maxSize !== null) {
                if (ctx.data.size > def.maxSize.value) {
                    addIssueToContext(ctx, {
                        code: ZodIssueCode.too_big,
                        maximum: def.maxSize.value,
                        type: "set",
                        inclusive: true,
                        exact: false,
                        message: def.maxSize.message,
                    });
                    return INVALID;
                }
            }
            const valueType = this._def.valueType;
            function finalizeSet(elements) {
                const parsedSet = new Set();
                for (const element of elements) {
                    if (element.status === "aborted")
                        return INVALID;
                    if (element.status === "dirty")
                        status.dirty();
                    parsedSet.add(element.value);
                }
                return { status: status.value, value: parsedSet };
            }
            const elements = [...ctx.data.values()].map((item, i) => valueType._parse(new ParseInputLazyPath(ctx, item, ctx.path, i)));
            if (ctx.common.async) {
                return Promise.all(elements).then((elements) => finalizeSet(elements));
            }
            else {
                return finalizeSet(elements);
            }
        }
        min(minSize, message) {
            return new ZodSet({
                ...this._def,
                minSize: { value: minSize, message: errorUtil.toString(message) },
            });
        }
        max(maxSize, message) {
            return new ZodSet({
                ...this._def,
                maxSize: { value: maxSize, message: errorUtil.toString(message) },
            });
        }
        size(size, message) {
            return this.min(size, message).max(size, message);
        }
        nonempty(message) {
            return this.min(1, message);
        }
    }
    ZodSet.create = (valueType, params) => {
        return new ZodSet({
            valueType,
            minSize: null,
            maxSize: null,
            typeName: ZodFirstPartyTypeKind.ZodSet,
            ...processCreateParams(params),
        });
    };
    class ZodLazy extends ZodType {
        get schema() {
            return this._def.getter();
        }
        _parse(input) {
            const { ctx } = this._processInputParams(input);
            const lazySchema = this._def.getter();
            return lazySchema._parse({ data: ctx.data, path: ctx.path, parent: ctx });
        }
    }
    ZodLazy.create = (getter, params) => {
        return new ZodLazy({
            getter: getter,
            typeName: ZodFirstPartyTypeKind.ZodLazy,
            ...processCreateParams(params),
        });
    };
    class ZodLiteral extends ZodType {
        _parse(input) {
            if (input.data !== this._def.value) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    received: ctx.data,
                    code: ZodIssueCode.invalid_literal,
                    expected: this._def.value,
                });
                return INVALID;
            }
            return { status: "valid", value: input.data };
        }
        get value() {
            return this._def.value;
        }
    }
    ZodLiteral.create = (value, params) => {
        return new ZodLiteral({
            value: value,
            typeName: ZodFirstPartyTypeKind.ZodLiteral,
            ...processCreateParams(params),
        });
    };
    function createZodEnum(values, params) {
        return new ZodEnum({
            values,
            typeName: ZodFirstPartyTypeKind.ZodEnum,
            ...processCreateParams(params),
        });
    }
    class ZodEnum extends ZodType {
        _parse(input) {
            if (typeof input.data !== "string") {
                const ctx = this._getOrReturnCtx(input);
                const expectedValues = this._def.values;
                addIssueToContext(ctx, {
                    expected: util.joinValues(expectedValues),
                    received: ctx.parsedType,
                    code: ZodIssueCode.invalid_type,
                });
                return INVALID;
            }
            if (!this._cache) {
                this._cache = new Set(this._def.values);
            }
            if (!this._cache.has(input.data)) {
                const ctx = this._getOrReturnCtx(input);
                const expectedValues = this._def.values;
                addIssueToContext(ctx, {
                    received: ctx.data,
                    code: ZodIssueCode.invalid_enum_value,
                    options: expectedValues,
                });
                return INVALID;
            }
            return OK(input.data);
        }
        get options() {
            return this._def.values;
        }
        get enum() {
            const enumValues = {};
            for (const val of this._def.values) {
                enumValues[val] = val;
            }
            return enumValues;
        }
        get Values() {
            const enumValues = {};
            for (const val of this._def.values) {
                enumValues[val] = val;
            }
            return enumValues;
        }
        get Enum() {
            const enumValues = {};
            for (const val of this._def.values) {
                enumValues[val] = val;
            }
            return enumValues;
        }
        extract(values, newDef = this._def) {
            return ZodEnum.create(values, {
                ...this._def,
                ...newDef,
            });
        }
        exclude(values, newDef = this._def) {
            return ZodEnum.create(this.options.filter((opt) => !values.includes(opt)), {
                ...this._def,
                ...newDef,
            });
        }
    }
    ZodEnum.create = createZodEnum;
    class ZodNativeEnum extends ZodType {
        _parse(input) {
            const nativeEnumValues = util.getValidEnumValues(this._def.values);
            const ctx = this._getOrReturnCtx(input);
            if (ctx.parsedType !== ZodParsedType.string && ctx.parsedType !== ZodParsedType.number) {
                const expectedValues = util.objectValues(nativeEnumValues);
                addIssueToContext(ctx, {
                    expected: util.joinValues(expectedValues),
                    received: ctx.parsedType,
                    code: ZodIssueCode.invalid_type,
                });
                return INVALID;
            }
            if (!this._cache) {
                this._cache = new Set(util.getValidEnumValues(this._def.values));
            }
            if (!this._cache.has(input.data)) {
                const expectedValues = util.objectValues(nativeEnumValues);
                addIssueToContext(ctx, {
                    received: ctx.data,
                    code: ZodIssueCode.invalid_enum_value,
                    options: expectedValues,
                });
                return INVALID;
            }
            return OK(input.data);
        }
        get enum() {
            return this._def.values;
        }
    }
    ZodNativeEnum.create = (values, params) => {
        return new ZodNativeEnum({
            values: values,
            typeName: ZodFirstPartyTypeKind.ZodNativeEnum,
            ...processCreateParams(params),
        });
    };
    class ZodPromise extends ZodType {
        unwrap() {
            return this._def.type;
        }
        _parse(input) {
            const { ctx } = this._processInputParams(input);
            if (ctx.parsedType !== ZodParsedType.promise && ctx.common.async === false) {
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.promise,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            const promisified = ctx.parsedType === ZodParsedType.promise ? ctx.data : Promise.resolve(ctx.data);
            return OK(promisified.then((data) => {
                return this._def.type.parseAsync(data, {
                    path: ctx.path,
                    errorMap: ctx.common.contextualErrorMap,
                });
            }));
        }
    }
    ZodPromise.create = (schema, params) => {
        return new ZodPromise({
            type: schema,
            typeName: ZodFirstPartyTypeKind.ZodPromise,
            ...processCreateParams(params),
        });
    };
    class ZodEffects extends ZodType {
        innerType() {
            return this._def.schema;
        }
        sourceType() {
            return this._def.schema._def.typeName === ZodFirstPartyTypeKind.ZodEffects
                ? this._def.schema.sourceType()
                : this._def.schema;
        }
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            const effect = this._def.effect || null;
            const checkCtx = {
                addIssue: (arg) => {
                    addIssueToContext(ctx, arg);
                    if (arg.fatal) {
                        status.abort();
                    }
                    else {
                        status.dirty();
                    }
                },
                get path() {
                    return ctx.path;
                },
            };
            checkCtx.addIssue = checkCtx.addIssue.bind(checkCtx);
            if (effect.type === "preprocess") {
                const processed = effect.transform(ctx.data, checkCtx);
                if (ctx.common.async) {
                    return Promise.resolve(processed).then(async (processed) => {
                        if (status.value === "aborted")
                            return INVALID;
                        const result = await this._def.schema._parseAsync({
                            data: processed,
                            path: ctx.path,
                            parent: ctx,
                        });
                        if (result.status === "aborted")
                            return INVALID;
                        if (result.status === "dirty")
                            return DIRTY(result.value);
                        if (status.value === "dirty")
                            return DIRTY(result.value);
                        return result;
                    });
                }
                else {
                    if (status.value === "aborted")
                        return INVALID;
                    const result = this._def.schema._parseSync({
                        data: processed,
                        path: ctx.path,
                        parent: ctx,
                    });
                    if (result.status === "aborted")
                        return INVALID;
                    if (result.status === "dirty")
                        return DIRTY(result.value);
                    if (status.value === "dirty")
                        return DIRTY(result.value);
                    return result;
                }
            }
            if (effect.type === "refinement") {
                const executeRefinement = (acc) => {
                    const result = effect.refinement(acc, checkCtx);
                    if (ctx.common.async) {
                        return Promise.resolve(result);
                    }
                    if (result instanceof Promise) {
                        throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
                    }
                    return acc;
                };
                if (ctx.common.async === false) {
                    const inner = this._def.schema._parseSync({
                        data: ctx.data,
                        path: ctx.path,
                        parent: ctx,
                    });
                    if (inner.status === "aborted")
                        return INVALID;
                    if (inner.status === "dirty")
                        status.dirty();
                    // return value is ignored
                    executeRefinement(inner.value);
                    return { status: status.value, value: inner.value };
                }
                else {
                    return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((inner) => {
                        if (inner.status === "aborted")
                            return INVALID;
                        if (inner.status === "dirty")
                            status.dirty();
                        return executeRefinement(inner.value).then(() => {
                            return { status: status.value, value: inner.value };
                        });
                    });
                }
            }
            if (effect.type === "transform") {
                if (ctx.common.async === false) {
                    const base = this._def.schema._parseSync({
                        data: ctx.data,
                        path: ctx.path,
                        parent: ctx,
                    });
                    if (!isValid(base))
                        return INVALID;
                    const result = effect.transform(base.value, checkCtx);
                    if (result instanceof Promise) {
                        throw new Error(`Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.`);
                    }
                    return { status: status.value, value: result };
                }
                else {
                    return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((base) => {
                        if (!isValid(base))
                            return INVALID;
                        return Promise.resolve(effect.transform(base.value, checkCtx)).then((result) => ({
                            status: status.value,
                            value: result,
                        }));
                    });
                }
            }
            util.assertNever(effect);
        }
    }
    ZodEffects.create = (schema, effect, params) => {
        return new ZodEffects({
            schema,
            typeName: ZodFirstPartyTypeKind.ZodEffects,
            effect,
            ...processCreateParams(params),
        });
    };
    ZodEffects.createWithPreprocess = (preprocess, schema, params) => {
        return new ZodEffects({
            schema,
            effect: { type: "preprocess", transform: preprocess },
            typeName: ZodFirstPartyTypeKind.ZodEffects,
            ...processCreateParams(params),
        });
    };
    class ZodOptional extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType === ZodParsedType.undefined) {
                return OK(undefined);
            }
            return this._def.innerType._parse(input);
        }
        unwrap() {
            return this._def.innerType;
        }
    }
    ZodOptional.create = (type, params) => {
        return new ZodOptional({
            innerType: type,
            typeName: ZodFirstPartyTypeKind.ZodOptional,
            ...processCreateParams(params),
        });
    };
    class ZodNullable extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType === ZodParsedType.null) {
                return OK(null);
            }
            return this._def.innerType._parse(input);
        }
        unwrap() {
            return this._def.innerType;
        }
    }
    ZodNullable.create = (type, params) => {
        return new ZodNullable({
            innerType: type,
            typeName: ZodFirstPartyTypeKind.ZodNullable,
            ...processCreateParams(params),
        });
    };
    class ZodDefault extends ZodType {
        _parse(input) {
            const { ctx } = this._processInputParams(input);
            let data = ctx.data;
            if (ctx.parsedType === ZodParsedType.undefined) {
                data = this._def.defaultValue();
            }
            return this._def.innerType._parse({
                data,
                path: ctx.path,
                parent: ctx,
            });
        }
        removeDefault() {
            return this._def.innerType;
        }
    }
    ZodDefault.create = (type, params) => {
        return new ZodDefault({
            innerType: type,
            typeName: ZodFirstPartyTypeKind.ZodDefault,
            defaultValue: typeof params.default === "function" ? params.default : () => params.default,
            ...processCreateParams(params),
        });
    };
    class ZodCatch extends ZodType {
        _parse(input) {
            const { ctx } = this._processInputParams(input);
            // newCtx is used to not collect issues from inner types in ctx
            const newCtx = {
                ...ctx,
                common: {
                    ...ctx.common,
                    issues: [],
                },
            };
            const result = this._def.innerType._parse({
                data: newCtx.data,
                path: newCtx.path,
                parent: {
                    ...newCtx,
                },
            });
            if (isAsync(result)) {
                return result.then((result) => {
                    return {
                        status: "valid",
                        value: result.status === "valid"
                            ? result.value
                            : this._def.catchValue({
                                get error() {
                                    return new ZodError(newCtx.common.issues);
                                },
                                input: newCtx.data,
                            }),
                    };
                });
            }
            else {
                return {
                    status: "valid",
                    value: result.status === "valid"
                        ? result.value
                        : this._def.catchValue({
                            get error() {
                                return new ZodError(newCtx.common.issues);
                            },
                            input: newCtx.data,
                        }),
                };
            }
        }
        removeCatch() {
            return this._def.innerType;
        }
    }
    ZodCatch.create = (type, params) => {
        return new ZodCatch({
            innerType: type,
            typeName: ZodFirstPartyTypeKind.ZodCatch,
            catchValue: typeof params.catch === "function" ? params.catch : () => params.catch,
            ...processCreateParams(params),
        });
    };
    class ZodNaN extends ZodType {
        _parse(input) {
            const parsedType = this._getType(input);
            if (parsedType !== ZodParsedType.nan) {
                const ctx = this._getOrReturnCtx(input);
                addIssueToContext(ctx, {
                    code: ZodIssueCode.invalid_type,
                    expected: ZodParsedType.nan,
                    received: ctx.parsedType,
                });
                return INVALID;
            }
            return { status: "valid", value: input.data };
        }
    }
    ZodNaN.create = (params) => {
        return new ZodNaN({
            typeName: ZodFirstPartyTypeKind.ZodNaN,
            ...processCreateParams(params),
        });
    };
    class ZodBranded extends ZodType {
        _parse(input) {
            const { ctx } = this._processInputParams(input);
            const data = ctx.data;
            return this._def.type._parse({
                data,
                path: ctx.path,
                parent: ctx,
            });
        }
        unwrap() {
            return this._def.type;
        }
    }
    class ZodPipeline extends ZodType {
        _parse(input) {
            const { status, ctx } = this._processInputParams(input);
            if (ctx.common.async) {
                const handleAsync = async () => {
                    const inResult = await this._def.in._parseAsync({
                        data: ctx.data,
                        path: ctx.path,
                        parent: ctx,
                    });
                    if (inResult.status === "aborted")
                        return INVALID;
                    if (inResult.status === "dirty") {
                        status.dirty();
                        return DIRTY(inResult.value);
                    }
                    else {
                        return this._def.out._parseAsync({
                            data: inResult.value,
                            path: ctx.path,
                            parent: ctx,
                        });
                    }
                };
                return handleAsync();
            }
            else {
                const inResult = this._def.in._parseSync({
                    data: ctx.data,
                    path: ctx.path,
                    parent: ctx,
                });
                if (inResult.status === "aborted")
                    return INVALID;
                if (inResult.status === "dirty") {
                    status.dirty();
                    return {
                        status: "dirty",
                        value: inResult.value,
                    };
                }
                else {
                    return this._def.out._parseSync({
                        data: inResult.value,
                        path: ctx.path,
                        parent: ctx,
                    });
                }
            }
        }
        static create(a, b) {
            return new ZodPipeline({
                in: a,
                out: b,
                typeName: ZodFirstPartyTypeKind.ZodPipeline,
            });
        }
    }
    class ZodReadonly extends ZodType {
        _parse(input) {
            const result = this._def.innerType._parse(input);
            const freeze = (data) => {
                if (isValid(data)) {
                    data.value = Object.freeze(data.value);
                }
                return data;
            };
            return isAsync(result) ? result.then((data) => freeze(data)) : freeze(result);
        }
        unwrap() {
            return this._def.innerType;
        }
    }
    ZodReadonly.create = (type, params) => {
        return new ZodReadonly({
            innerType: type,
            typeName: ZodFirstPartyTypeKind.ZodReadonly,
            ...processCreateParams(params),
        });
    };
    var ZodFirstPartyTypeKind;
    (function (ZodFirstPartyTypeKind) {
        ZodFirstPartyTypeKind["ZodString"] = "ZodString";
        ZodFirstPartyTypeKind["ZodNumber"] = "ZodNumber";
        ZodFirstPartyTypeKind["ZodNaN"] = "ZodNaN";
        ZodFirstPartyTypeKind["ZodBigInt"] = "ZodBigInt";
        ZodFirstPartyTypeKind["ZodBoolean"] = "ZodBoolean";
        ZodFirstPartyTypeKind["ZodDate"] = "ZodDate";
        ZodFirstPartyTypeKind["ZodSymbol"] = "ZodSymbol";
        ZodFirstPartyTypeKind["ZodUndefined"] = "ZodUndefined";
        ZodFirstPartyTypeKind["ZodNull"] = "ZodNull";
        ZodFirstPartyTypeKind["ZodAny"] = "ZodAny";
        ZodFirstPartyTypeKind["ZodUnknown"] = "ZodUnknown";
        ZodFirstPartyTypeKind["ZodNever"] = "ZodNever";
        ZodFirstPartyTypeKind["ZodVoid"] = "ZodVoid";
        ZodFirstPartyTypeKind["ZodArray"] = "ZodArray";
        ZodFirstPartyTypeKind["ZodObject"] = "ZodObject";
        ZodFirstPartyTypeKind["ZodUnion"] = "ZodUnion";
        ZodFirstPartyTypeKind["ZodDiscriminatedUnion"] = "ZodDiscriminatedUnion";
        ZodFirstPartyTypeKind["ZodIntersection"] = "ZodIntersection";
        ZodFirstPartyTypeKind["ZodTuple"] = "ZodTuple";
        ZodFirstPartyTypeKind["ZodRecord"] = "ZodRecord";
        ZodFirstPartyTypeKind["ZodMap"] = "ZodMap";
        ZodFirstPartyTypeKind["ZodSet"] = "ZodSet";
        ZodFirstPartyTypeKind["ZodFunction"] = "ZodFunction";
        ZodFirstPartyTypeKind["ZodLazy"] = "ZodLazy";
        ZodFirstPartyTypeKind["ZodLiteral"] = "ZodLiteral";
        ZodFirstPartyTypeKind["ZodEnum"] = "ZodEnum";
        ZodFirstPartyTypeKind["ZodEffects"] = "ZodEffects";
        ZodFirstPartyTypeKind["ZodNativeEnum"] = "ZodNativeEnum";
        ZodFirstPartyTypeKind["ZodOptional"] = "ZodOptional";
        ZodFirstPartyTypeKind["ZodNullable"] = "ZodNullable";
        ZodFirstPartyTypeKind["ZodDefault"] = "ZodDefault";
        ZodFirstPartyTypeKind["ZodCatch"] = "ZodCatch";
        ZodFirstPartyTypeKind["ZodPromise"] = "ZodPromise";
        ZodFirstPartyTypeKind["ZodBranded"] = "ZodBranded";
        ZodFirstPartyTypeKind["ZodPipeline"] = "ZodPipeline";
        ZodFirstPartyTypeKind["ZodReadonly"] = "ZodReadonly";
    })(ZodFirstPartyTypeKind || (ZodFirstPartyTypeKind = {}));
    const stringType = ZodString.create;
    const objectType = ZodObject.create;
    const recordType = ZodRecord.create;
    const literalType = ZodLiteral.create;
    const enumType = ZodEnum.create;

    const PackagePathSchema = /* @__PURE__ */ (() => (stringType().min(1).max(240).refine((path)=>{
        const segments = path.split('/');
        return !/[\\\u0000-\u001f:\u007f]/u.test(path) && segments.every((segment)=>segment.length > 0 && segment !== '.' && segment !== '..') && !segments.some((segment)=>[
                '__proto__',
                'constructor',
                'prototype'
            ].includes(segment));
    }, 'A package path must be a safe relative path')))();
    const DOCUMENT_PACKAGE_LIMITS = /* @__PURE__ */ (() => ({
        files: 128,
        fileChars: 131_072,
        totalChars: 2_097_152,
        operations: 64
    }))();
    const PackageFilesSchema = /* @__PURE__ */ (() => (recordType(PackagePathSchema, stringType().max(DOCUMENT_PACKAGE_LIMITS.fileChars)).superRefine((files, context)=>{
        const entries = Object.entries(files);
        if (entries.length === 0 || entries.length > DOCUMENT_PACKAGE_LIMITS.files) {
            context.addIssue({
                code: 'custom',
                message: 'A package needs between 1 and 128 files'
            });
        }
        if (entries.reduce((total, [path, content])=>total + path.length + content.length, 0) > DOCUMENT_PACKAGE_LIMITS.totalChars) {
            context.addIssue({
                code: 'custom',
                message: 'Package content exceeds the size limit'
            });
        }
    })))();
    const DocumentPackageSchema = /* @__PURE__ */ (() => (objectType({
        formatVersion: literalType(1),
        type: literalType('wireframe'),
        files: PackageFilesSchema,
        settings: objectType({
            mode: enumType([
                'card',
                'line'
            ]).default('card')
        }).strict()
    }).strict().superRefine((value, context)=>{
        for (const path of Object.keys(value.files)){
            if (!path.startsWith('content/') || !/\.ya?ml$/u.test(path)) {
                context.addIssue({
                    code: 'custom',
                    message: 'Wireframe files must be YAML inside content/'
                });
            }
        }
        if (!Object.keys(value.files).some((path)=>/^content\/pages\/[^/]+\.ya?ml$/u.test(path))) {
            context.addIssue({
                code: 'custom',
                message: 'A wireframe package needs a page in content/pages/'
            });
        }
    })))();
    const parseDocumentPackage = /* @__PURE__ */ (() => ((body)=>DocumentPackageSchema.parse(JSON.parse(body))))();

    const object$1 = /* @__PURE__ */ (() => ((value)=>value && typeof value === 'object' && !Array.isArray(value) ? value : {}))();
    const STUB = /* @__PURE__ */ (() => ('__external_'))();
    const withExternalRoutes = /* @__PURE__ */ (() => ((files, parsed, external)=>{
        const sitemap = object$1(parsed.documentMap.sitemap);
        const holder = Array.isArray(object$1(sitemap.sitemap).routes) ? object$1(sitemap.sitemap) : sitemap;
        const own = Array.isArray(holder.routes) ? holder.routes : [];
        const taken = new Set(own.map((route)=>object$1(route).id));
        const ids = [
            ...new Set(external)
        ].filter((id)=>!taken.has(id));
        const templates = object$1(parsed.documentMap.templates);
        if (!ids.length || files['sitemap.yaml'] === undefined || files['templates.yaml'] === undefined) return {
            files,
            ids: []
        };
        const routes = [
            ...own,
            ...ids.map((id)=>({
                    id,
                    path: `/__external/${id}`,
                    page: STUB + id
                }))
        ];
        const stand = (id)=>({
                documentType: 'page',
                specVersion: '1.1',
                id: STUB + id,
                page: {
                    id: STUB + id,
                    template: STUB,
                    viewport: {
                        device: 'web'
                    },
                    slots: []
                }
            });
        return {
            ids,
            files: {
                ...files,
                'sitemap.yaml': JSON.stringify(holder === sitemap ? {
                    ...sitemap,
                    routes
                } : {
                    ...sitemap,
                    sitemap: {
                        ...holder,
                        routes
                    }
                }),
                'templates.yaml': JSON.stringify({
                    ...templates,
                    templates: {
                        ...object$1(templates.templates),
                        [STUB]: {
                            layout: {
                                type: 'stack'
                            },
                            regions: []
                        }
                    }
                }),
                ...Object.fromEntries(ids.map((id)=>[
                        `pages/${STUB}${id}.yaml`,
                        JSON.stringify(stand(id))
                    ]))
            }
        };
    }))();

    const object = /* @__PURE__ */ (() => ((value)=>value && typeof value === 'object' && !Array.isArray(value) ? value : {}))();
    const renderWireframePackage = /* @__PURE__ */ (() => ((body, siblingRoutes = [])=>renderWireframe(parseDocumentPackage(body), siblingRoutes)))();
    const renderWireframe = /* @__PURE__ */ (() => ((content, siblingRoutes = [])=>{
        const files = Object.fromEntries(Object.entries(content.files).map(([path, source])=>[
                path.slice(8),
                source
            ]));
        const parsed = zh(files);
        const stands = withExternalRoutes(files, parsed, siblingRoutes);
        const rendered = Rh(stands.files, {
            mode: content.settings.mode
        });
        for (const id of stands.ids)rendered.pages.delete(STUB + id);
        const sitemap = object(parsed.documentMap.sitemap);
        const routes = object(sitemap.sitemap).routes ?? sitemap.routes;
        const routePages = new Map();
        let defaultPage;
        for (const route of Array.isArray(routes) ? routes : []){
            const value = object(route);
            if (typeof value.id === 'string' && typeof value.page === 'string' && rendered.pages.has(value.page)) {
                routePages.set(value.id, value.page);
                if (value.path === '/') defaultPage = value.page;
            }
        }
        const paths = new Map();
        for (const [path, source] of Object.entries(content.files)){
            if (!path.startsWith('content/pages/')) continue;
            const document = object(Sr(source, path));
            if (document.documentType === 'page' && typeof document.id === 'string') paths.set(document.id.trim(), path);
        }
        defaultPage ??= routePages.values().next().value ?? rendered.pages.keys().next().value;
        return {
            content,
            parsed,
            rendered,
            routePages,
            paths,
            defaultPage,
            siblingRoutes: new Set(stands.ids)
        };
    }))();
    const wireframePageContext = /* @__PURE__ */ (() => ((project, pageId)=>({
            routeId: [
                ...project.routePages
            ].find(([, page])=>page === pageId)?.[0] ?? pageId,
            appStateDefaults: Cm(project.parsed.documentMap),
            pageStateDefaults: Em(project.parsed.documentMap, pageId)
        })))();

    const list = /* @__PURE__ */ (() => ((value)=>Array.isArray(value) ? value : []))();
    const field = /* @__PURE__ */ (() => ((value, key)=>value && typeof value === 'object' ? value[key] : undefined))();
    const visited = /* @__PURE__ */ (() => ((files)=>{
        try {
            const sitemap = Sr(files['content/sitemap.yaml'] ?? '', 'content/sitemap.yaml');
            return list(field(field(sitemap, 'sitemap'), 'routes') ?? field(sitemap, 'routes')).map((route)=>field(route, 'page'));
        } catch  {
            return [];
        }
    }))();
    const wireframePageName = /* @__PURE__ */ (() => ((document, path)=>{
        const name = field(field(document, 'page'), 'name');
        return (typeof name === 'string' ? name.trim() : '') || path.split('/').at(-1).replace(/\.ya?ml$/u, '');
    }))();
    const wireframePages = /* @__PURE__ */ (() => ((files)=>{
        const order = visited(files);
        const place = (id)=>{
            const index = order.indexOf(id);
            return index < 0 ? order.length : index;
        };
        return Object.entries(files).filter(([path])=>path.startsWith('content/pages/') && /\.ya?ml$/u.test(path)).flatMap(([path, source])=>{
            const document = Sr(source, path);
            if (field(document, 'documentType') !== 'page') return [];
            return [
                {
                    id: field(document, 'id'),
                    name: wireframePageName(document, path),
                    path
                }
            ];
        }).sort((left, right)=>place(left.id) - place(right.id) || (left.path < right.path ? -1 : 1)).map(({ name, path })=>({
                name,
                path
            }));
    }))();

    const scan = /* @__PURE__ */ (() => ((flow)=>{
        const entries = [];
        let open = 0;
        let quote = '';
        let from = 0;
        for(let at = 0; at < flow.length; at += 1){
            const char = flow[at];
            if (quote) {
                if (char === '\\' && quote === '"') at += 1;
                else if (char === quote) quote = '';
            } else if (char === '"' || char === "'") quote = char;
            else if (char === '{' || char === '[') open += 1;
            else if (char === '}' || char === ']') open -= 1;
            else if (char === ',' && open === 0) {
                entries.push(flow.slice(from, at).trim());
                from = at + 1;
            }
        }
        return {
            entries: [
                ...entries,
                flow.slice(from).trim()
            ].filter(Boolean),
            open: quote ? 1 : open
        };
    }))();
    const NODE = /* @__PURE__ */ (() => (/^( *)- \{(.*)$/))();
    const BARE = /* @__PURE__ */ (() => (/^( *)- (id: *[\w-]+ *,.*)$/))();
    const KEY = /* @__PURE__ */ (() => (/^ *[a-z]\w*:(?: |$)/i))();
    const indentOf = /* @__PURE__ */ (() => ((line)=>line.length - line.trimStart().length))();
    const readNode = /* @__PURE__ */ (() => ((line, next, afterNext)=>{
        const read = (column, flow, staysOpen, last = [])=>{
            const { entries, open } = scan(flow);
            return open === 0 && entries.length > 0 ? {
                column,
                entries: [
                    ...entries,
                    ...last
                ],
                staysOpen
            } : null;
        };
        const bare = BARE.exec(line);
        if (bare) return read(bare[1].length, bare[2], false) ?? read(bare[1].length, bare[2].replace(/\}$/, ''), false);
        const node = NODE.exec(line);
        if (!node) return null;
        const column = node[1].length;
        const flow = node[2];
        const inBraces = flow.replace(/,? *children: *$/, '');
        if (inBraces !== flow) {
            return indentOf(next) > column && next.trimStart().startsWith('- ') ? read(column, inBraces, true, [
                'children:'
            ]) : null;
        }
        if (indentOf(next) !== column + 2 || !KEY.test(next)) return null;
        const closed = flow.endsWith('}') ? read(column, flow.slice(0, -1), false) : null;
        const cannotGoOn = !flow.endsWith(',') || next.trim() === 'children:' && afterNext.trimStart().startsWith('- ');
        return closed ?? (cannotGoOn ? read(column, flow, true) : null);
    }))();
    const settleNodeLines = /* @__PURE__ */ (() => ((text)=>{
        if (!text.includes('- {') && !text.includes('- id:')) return text;
        const lines = text.split('\n');
        const settled = [];
        const around = [];
        const written = lines.flatMap((line, index)=>line.trim() === '' ? [] : [
                index
            ]);
        let passed = 0;
        lines.forEach((line, index)=>{
            while(passed < written.length && written[passed] <= index)passed += 1;
            const outer = around.at(-1);
            if (outer) {
                if (outer.open === 0 && /^ *\},?\s*$/.test(line)) return void around.pop();
                if (outer.open === 0 && line.trim() !== '' && indentOf(line) <= outer.column) around.pop();
                else outer.open = Math.max(0, outer.open + scan(line).open);
            }
            const after = (step)=>lines[written[passed + step] ?? -1] ?? '';
            const node = readNode(line.trimEnd(), after(0), after(1));
            if (!node) return void settled.push(line);
            if (node.staysOpen) {
                if (outer && around.includes(outer)) outer.open = Math.max(0, outer.open - 1);
                around.push({
                    column: node.column,
                    open: 0
                });
            }
            settled.push(...node.entries.map((entry, at)=>`${' '.repeat(node.column)}${at === 0 ? '- ' : '  '}${entry}`));
        });
        return settled.join('\n');
    }))();

    const UNFINISHED_LINES = /* @__PURE__ */ (() => (6))();
    const isWireframePage = /* @__PURE__ */ (() => ((path)=>path.startsWith('content/pages/')))();
    const readable = /* @__PURE__ */ (() => (function*(text, at) {
        const rest = text.slice(at);
        if (rest !== '' && !rest.startsWith('\n')) return yield text;
        let end = text.lastIndexOf('\n', at - 1);
        for(let line = 0; line <= UNFINISHED_LINES && end >= 0; line += 1){
            yield text.slice(0, end + 1) + rest.replace(/^\n/, '');
            end = end > 0 ? text.lastIndexOf('\n', end - 1) : -1;
        }
    }))();
    const reads = /* @__PURE__ */ (() => ((path, text)=>{
        try {
            Sr(text, path);
            return true;
        } catch  {
            return false;
        }
    }))();
    const drawWireframeDraft = /* @__PURE__ */ (() => ((saved, draft, siblingRoutes, drawn = {})=>{
        const { path, offset } = (draft.saved ? null : draft.at) ?? {
            path: '',
            offset: 0
        };
        const written = [
            ...draft.files
        ].map(([name, source])=>{
            const text = settleNodeLines(source);
            return [
                name,
                name === path || source === saved.files[name] || reads(name, text) ? text : drawn[name]
            ];
        }).filter((file)=>file[1] !== undefined);
        const files = {
            ...saved.files,
            ...Object.fromEntries(written)
        };
        const candidates = path ? readable(draft.files.get(path) ?? '', offset) : [
            ''
        ];
        for (const text of candidates){
            try {
                const project = renderWireframe({
                    ...saved,
                    files: path ? {
                        ...files,
                        [path]: settleNodeLines(text)
                    } : files
                }, siblingRoutes);
                if (!isWireframePage(path) || [
                    ...project.paths.values()
                ].includes(path)) return project;
            } catch  {}
        }
        return null;
    }))();

    const isObject = /* @__PURE__ */ (() => ((value)=>value !== null && typeof value === 'object' && !Array.isArray(value)))();
    const copyOf = /* @__PURE__ */ (() => ((state)=>JSON.parse(JSON.stringify(state))))();
    const jsonOf = /* @__PURE__ */ (() => ((words)=>{
        if (!words) return undefined;
        try {
            return JSON.parse(words);
        } catch  {
            return undefined;
        }
    }))();
    const valueAt = /* @__PURE__ */ (() => ((state, path)=>{
        let at = state;
        for (const part of path.split('.')){
            if (!isObject(at) || !Object.hasOwn(at, part)) return undefined;
            at = at[part];
        }
        return at;
    }))();
    const setValueAt = /* @__PURE__ */ (() => ((state, path, value)=>{
        const parts = path.split('.');
        if (parts.some((part)=>part === '__proto__' || part === 'constructor' || part === 'prototype')) return;
        const last = parts.pop();
        let at = state;
        for (const part of parts){
            if (!isObject(at[part])) at[part] = {};
            at = at[part];
        }
        at[last] = value;
    }))();
    const isOn = /* @__PURE__ */ (() => ((value)=>value === true || value === 1 || value === 'true'))();
    const isApp = /* @__PURE__ */ (() => ((scope)=>scope === 'app' || scope === 'appState'))();
    class Memory {
        app;
        page;
        route;
        constructor(app, page, route){
            this.app = app;
            this.page = page;
            this.route = route;
        }
        read(scope, key) {
            return typeof key === 'string' && key ? valueAt(isApp(scope) ? this.app : this.page, key) : undefined;
        }
        write(scope, key, value) {
            if (typeof key === 'string' && key.trim()) setValueAt(isApp(scope) ? this.app : this.page, key, value);
        }
        resolve(words, event) {
            if (typeof words !== 'string') return words;
            const match = /^\{\{\s*(state|appState|route|event|props|item)\.([a-zA-Z0-9_.]+)\s*\}\}$/.exec(words);
            if (!match) return words;
            switch(match[1]){
                case 'state':
                    return this.read('page', match[2]);
                case 'appState':
                    return this.read('app', match[2]);
                case 'route':
                    return match[2] === 'id' ? this.route : undefined;
                case 'event':
                    return event && valueAt(event, match[2]);
                default:
                    return undefined;
            }
        }
        holds(condition, event) {
            if (!isObject(condition)) return false;
            const several = Array.isArray(condition.conditions) ? condition.conditions : [];
            switch(condition.type){
                case 'state_equals':
                    return this.read(condition.scope, condition.key) === condition.equals;
                case 'route_match':
                    return String(condition.routeId ?? '') === this.route;
                case 'compare':
                    return compared(condition.op, this.resolve(condition.left, event), this.resolve(condition.right, event));
                case 'and':
                    return several.length > 0 && several.every((item)=>this.holds(item, event));
                case 'or':
                    return several.some((item)=>this.holds(item, event));
                case 'not':
                    return !this.holds(condition.condition, event);
                default:
                    return false;
            }
        }
    }
    const compared = /* @__PURE__ */ (() => ((op, left, right)=>{
        if (op === 'eq') return left === right;
        if (op === 'ne') return left !== right;
        if (left === null || left === undefined || right === null || right === undefined) return false;
        const [one, two] = [
            left,
            right
        ];
        if (op === 'gt') return one > two;
        if (op === 'gte') return one >= two;
        if (op === 'lt') return one < two;
        return op === 'lte' && one <= two;
    }))();

    const FIELD = /* @__PURE__ */ (() => (/^(?:input|textarea|select)$/))();
    const words = /* @__PURE__ */ (() => ((value)=>value === null || value === undefined ? '' : String(value)))();
    const refresh = /* @__PURE__ */ (() => ((root, memory)=>{
        root.walk((element)=>{
            const bound = element.get('data-bind');
            if (bound) element.setText(words(memory.resolve(`{{${bound}}}`) || ''));
            const bindings = jsonOf(element.get('data-wf-state-bindings'));
            if (isObject(bindings)) {
                for (const name of Object.keys(bindings))bind(element, name, memory.resolve(bindings[name]));
            }
            const seen = jsonOf(element.get('data-wf-visibility'));
            if (isObject(seen)) element.setStyle('display', memory.holds(seen.condition ?? seen) ? null : 'none');
            if (element.hasClass('wf-selectable') && element.has('data-selection-key')) {
                const now = memory.read(element.get('data-selection-scope'), element.get('data-selection-key'));
                element.setClass('wf-selected', now === selectionOf(element));
            }
            const pane = jsonOf(element.get('data-wf-pane'));
            if (isObject(pane)) showPane(element, pane, memory);
        });
    }))();
    const bind = /* @__PURE__ */ (() => ((element, name, value)=>{
        if (name === 'text' || name === 'label') element.setText(words(value));
        else if (name === 'placeholder') element.first((item)=>FIELD.test(item.tag))?.attributes.set('placeholder', words(value));
        else if (name === 'checked' || name === 'disabled') {
            const target = element.first((item)=>item.tag === 'input') ?? element;
            if (value === true || value === 'true') target.attributes.set(name, '');
            else target.attributes.delete(name);
        } else if (name === 'visibility') element.setStyle('display', value ? null : 'none');
        else if (name.startsWith('style.')) {
            element.setStyle(name.slice(6).replace(/[A-Z]/g, (letter)=>`-${letter.toLowerCase()}`), words(value));
        }
    }))();
    const selectionOf = /* @__PURE__ */ (() => ((element)=>{
        const words = element.get('data-selection-value');
        if (!words) return element.get('id') ?? '';
        try {
            return JSON.parse(words);
        } catch  {
            return words;
        }
    }))();
    const numberOf = /* @__PURE__ */ (() => ((value)=>{
        const number = typeof value === 'string' ? parseFloat(value) : value;
        return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
    }))();
    const showPane = /* @__PURE__ */ (() => ((element, pane, memory)=>{
        const axis = pane.axis === 'height' ? 'height' : 'width';
        const usual = numberOf(pane.defaultSize);
        const folded = numberOf(pane.collapsedSize);
        const clamped = (size)=>Math.min(Math.max(Math.round(size), numberOf(pane.minSize) ?? 0), numberOf(pane.maxSize) ?? Infinity);
        if (!isObject(pane.state)) {
            if (pane.collapsible === true && folded !== undefined) element.attributes.set('data-wf-pane-collapsed', 'false');
            if (usual !== undefined) element.setStyle(axis, `${clamped(usual)}px`);
            return;
        }
        const { scope, collapsedKey, sizeKey } = pane.state;
        const isFolded = isOn(memory.read(scope, collapsedKey));
        element.attributes.set('data-wf-pane-collapsed', String(isFolded));
        if (isFolded && folded !== undefined) element.setStyle(axis, `${Math.max(0, Math.round(folded))}px`);
        else if (!isFolded && sizeKey) {
            const size = numberOf(memory.read(scope, sizeKey)) ?? usual;
            if (size !== undefined) element.setStyle(axis, `${clamped(size)}px`);
        }
    }))();

    const TICK = /* @__PURE__ */ (() => ('tick'))();
    const CLOSE = /* @__PURE__ */ (() => ('close:'))();
    const CLOSES_AFTER = /* @__PURE__ */ (() => (3000))();
    const FIELDS = /* @__PURE__ */ (() => (new Set([
        'input',
        'textarea',
        'select'
    ])))();
    const SWITCHES = /* @__PURE__ */ (() => (new Set([
        'checkbox',
        'radio'
    ])))();
    const PRESSED = /* @__PURE__ */ (() => (new Set([
        'submit',
        'button',
        'reset',
        'image',
        'hidden'
    ])))();
    const ANCHORED = /* @__PURE__ */ (() => (new Set([
        'dropdown',
        'popover',
        'menu',
        'tooltip'
    ])))();
    const SIDES = /* @__PURE__ */ (() => (new Set([
        'top',
        'right',
        'bottom',
        'left',
        'center'
    ])))();
    const typeOf = /* @__PURE__ */ (() => ((element)=>(element.get('type') ?? 'text').toLowerCase()))();
    const isShown = /* @__PURE__ */ (() => ((overlay)=>overlay.hasClass('wf-visible')))();
    const interactionsOf = /* @__PURE__ */ (() => ((element)=>{
        const list = jsonOf(element.get('data-wf-interactions'));
        return Array.isArray(list) ? list.filter((item)=>isObject(item) && item.type !== 'gesture') : [];
    }))();
    class WireframeRuntime {
        options;
        now;
        memory;
        elements = new Map();
        overlays = [];
        closing = new Map();
        constructor(options, now = Date.now){
            this.options = options;
            this.now = now;
            this.memory = new Memory(options.app, copyOf(options.page), options.route);
            options.document.root.walk((element)=>{
                this.elements.set(String(element.key), element);
                if (element.hasClass('wf-overlay')) this.overlays.push(element);
            });
            refresh(options.document.root, this.memory);
        }
        draw() {
            const { document, cascade, width, window, close } = this.options;
            const drawn = draw({
                document,
                cascade,
                width,
                window,
                hooks: {
                    fixed: 'over',
                    picture: writtenPicture,
                    meaning: (element)=>this.meaning(element),
                    layer: (element)=>this.layer(element)
                }
            });
            const layers = (drawn.layers ?? []).flatMap((layer)=>{
                const overlay = this.overlays.find((item)=>isShown(item) && `overlay:${item.key}` === layer.box.id);
                const asks = overlay && !this.backdropOf(overlay) && this.dismissedBy(overlay, 'outside');
                const under = {
                    place: [
                        0,
                        0,
                        0,
                        0
                    ],
                    action: `${CLOSE}${overlay?.key}`,
                    label: close
                };
                return asks ? [
                    {
                        box: under
                    },
                    layer
                ] : [
                    layer
                ];
            });
            return {
                ...drawn,
                ...layers.length > 0 ? {
                    layers
                } : {}
            };
        }
        act(action) {
            const outcome = {
                notices: []
            };
            if (action === TICK) this.tick();
            else if (action.startsWith(CLOSE)) this.show(this.elements.get(action.slice(CLOSE.length)), false);
            else {
                const element = this.elements.get(action);
                if (element) this.tap(element, outcome);
            }
            const next = Math.min(...this.closing.values());
            if (Number.isFinite(next)) outcome.later = Math.max(0, next - this.now());
            return outcome;
        }
        answer(key, value) {
            const outcome = {
                notices: []
            };
            const field = this.elements.get(key);
            if (!field || !FIELDS.has(field.tag)) return outcome;
            if (field.tag === 'input') field.attributes.set('value', value);
            else if (field.tag === 'textarea') field.setText(value);
            else for (const option of field.all((item)=>item.tag === 'option')){
                if ((option.get('value') ?? option.text.trim()) === value) option.attributes.set('selected', '');
                else option.attributes.delete('selected');
            }
            this.press(field, outcome);
            return outcome;
        }
        meaning(element) {
            if (element.tag.startsWith('::')) return undefined;
            const found = {};
            const id = element.get('id');
            if (element.hasClass('wf-overlay')) found.id = `overlay:${element.key}`;
            else if (id && this.overlays.some((item)=>item.get('data-wf-overlay-trigger') === id)) found.id = `node:${id}`;
            if (this.does(element)) {
                found.action = String(element.key);
                if (FIELDS.has(element.tag) && !SWITCHES.has(typeOf(element)) && !PRESSED.has(typeOf(element))) found.role = 'field';
                else if (element.has('data-wf-route-target') && !element.has('data-wf-interactions')) found.role = 'link';
                else found.role = 'button';
                if (element.hasClass('wf-overlay-close') || element.hasClass('wf-overlay-backdrop')) found.label = this.options.close;
                if (element.tag === 'label' && this.switchOf(element)?.has('checked')) found.label = `✓ ${element.text.trim()}`;
            }
            return found.id || found.action ? found : undefined;
        }
        does(element) {
            if (FIELDS.has(element.tag)) return !element.has('disabled') && !element.has('readonly');
            if (element.tag === 'label') return this.switchOf(element) !== undefined;
            if (element.hasClass('wf-overlay-close')) return true;
            if (element.hasClass('wf-overlay-backdrop')) {
                const overlay = this.overlayOf(element);
                return overlay !== null && this.dismissedBy(overlay, 'backdrop');
            }
            if (this.isChoice(element)) return true;
            if (element.has('data-wf-interactions')) {
                return interactionsOf(element).some((item)=>item.type !== 'navigation' || this.options.leads(String(item.targetRoute)));
            }
            const route = element.get('data-wf-route-target');
            return Boolean(route && this.options.leads(route));
        }
        isChoice(element) {
            return element.hasClass('wf-selectable') && Boolean(element.get('data-selection-key')) && element.get('data-selection-selectable') !== 'false';
        }
        switchOf(label) {
            const name = label.get('for');
            const field = name ? this.byId(name) : label.first((item)=>item.tag === 'input');
            return field?.tag === 'input' && SWITCHES.has(typeOf(field)) && !field.has('disabled') ? field : undefined;
        }
        byId(id) {
            return typeof id === 'string' && id ? this.options.document.root.first((item)=>item.get('id') === id) : undefined;
        }
        layer(element) {
            const trigger = element.get('data-wf-overlay-trigger');
            if (!trigger || !ANCHORED.has(element.get('data-wf-overlay-type') ?? '')) return undefined;
            const side = element.get('data-wf-overlay-placement') ?? '';
            return {
                beside: `node:${trigger}`,
                side: SIDES.has(side) ? side : 'bottom'
            };
        }
        overlayOf(element) {
            return element.closest((item)=>item.hasClass('wf-overlay'));
        }
        backdropOf(overlay) {
            return overlay.first((item)=>item.hasClass('wf-overlay-backdrop'));
        }
        dismissedBy(overlay, way) {
            const ways = jsonOf(overlay.get('data-wf-overlay-dismiss'));
            return Array.isArray(ways) && (ways.includes(way) || ways.includes('escape'));
        }
        show(overlay, on) {
            if (!overlay) return;
            overlay.setClass('wf-visible', on);
            this.backdropOf(overlay)?.setStyle('display', on ? 'block' : 'none');
            this.closing.delete(overlay);
            if (!on) return;
            const type = overlay.get('data-wf-overlay-type');
            if (type === 'menu' || type === 'dropdown') overlay.setStyle('min-width', '160px');
            const ways = jsonOf(overlay.get('data-wf-overlay-dismiss'));
            if (Array.isArray(ways) && ways.includes('timeout')) this.closing.set(overlay, this.now() + CLOSES_AFTER);
        }
        tick() {
            for (const [overlay, end] of [
                ...this.closing
            ])if (end <= this.now() + 50) this.show(overlay, false);
        }
        tap(element, outcome) {
            if (element.hasClass('wf-overlay-close') || element.hasClass('wf-overlay-backdrop')) {
                this.show(this.overlayOf(element), false);
                return;
            }
            const field = element.tag === 'label' ? this.switchOf(element) : FIELDS.has(element.tag) ? element : undefined;
            if (!field) return this.press(element, outcome);
            const type = typeOf(field);
            if (field.tag === 'input' && SWITCHES.has(type)) this.turn(field, type);
            else if (field.tag !== 'input' || !PRESSED.has(type)) {
                outcome.ask = this.question(field);
                return;
            }
            this.press(field, outcome);
        }
        turn(field, type) {
            if (type === 'checkbox' && field.has('checked')) return void field.attributes.delete('checked');
            const name = field.get('name');
            if (type === 'radio' && name) {
                for (const other of this.options.document.root.all((item)=>item.tag === 'input' && item.get('name') === name)){
                    other.attributes.delete('checked');
                }
            }
            field.attributes.set('checked', '');
        }
        question(field) {
            const label = this.labelOf(field)?.text.trim();
            const asked = field.get('aria-label') ?? (label || (field.get('placeholder') ?? ''));
            if (field.tag === 'select') {
                const options = field.all((item)=>item.tag === 'option').map((item)=>({
                        value: item.get('value') ?? item.text.trim(),
                        title: (item.get('label') ?? item.text).trim()
                    }));
                return {
                    key: String(field.key),
                    label: asked,
                    value: valueOf(field),
                    kind: 'choice',
                    options
                };
            }
            return {
                key: String(field.key),
                label: asked,
                value: valueOf(field),
                kind: field.tag === 'textarea' ? 'long' : 'text'
            };
        }
        labelOf(field) {
            const id = field.get('id');
            const named = id ? this.options.document.root.first((item)=>item.tag === 'label' && item.get('for') === id) : undefined;
            if (named) return named;
            let around = field.parent;
            for(let step = 0; around && step < 3; step += 1, around = around.parent){
                const label = around.tag === 'label' ? around : around.elements.find((item)=>item.tag === 'label');
                if (label) return label;
            }
            return undefined;
        }
        press(target, outcome) {
            const event = {
                value: FIELDS.has(target.tag) ? valueOf(target) : '',
                checked: target.has('checked'),
                targetId: target.get('id') ?? ''
            };
            const chain = [];
            for(let at = target; at; at = at.parent)chain.push(at);
            for (const element of chain){
                if (this.isChoice(element)) {
                    this.memory.write(element.get('data-selection-scope'), element.get('data-selection-key'), selectionOf(element));
                }
                for (const interaction of interactionsOf(element))this.run(interaction, event, outcome);
            }
            const link = chain.find((element)=>element.has('data-wf-route-target'));
            if (link && !link.has('data-wf-interactions')) this.lead(link.get('data-wf-route-target'), outcome);
            refresh(this.options.document.root, this.memory);
        }
        lead(route, outcome) {
            if (typeof route === 'string' && this.options.leads(route)) outcome.route = route;
        }
        run(interaction, event, outcome) {
            if (interaction.condition && !this.memory.holds(interaction.condition, event)) return;
            const broken = (detail)=>void outcome.notices.push({
                    kind: 'broken',
                    detail
                });
            const { scope, stateKey } = interaction;
            switch(interaction.type){
                case 'navigation':
                    return this.lead(interaction.targetRoute, outcome);
                case 'open_overlay':
                    return this.show(this.byId(interaction.targetOverlay), true);
                case 'close_overlay':
                    return this.show(this.byId(interaction.targetOverlay), false);
                case 'toggle':
                    return this.memory.write(scope, stateKey, !isOn(this.memory.read(scope, stateKey)));
                case 'set_state':
                    return this.memory.write(scope, stateKey, this.memory.resolve(interaction.value, event));
                case 'submit':
                    {
                        const form = this.byId(interaction.formId);
                        if (!form) return broken(String(interaction.formId ?? ''));
                        outcome.notices.push({
                            kind: 'submitted',
                            detail: JSON.stringify(this.values(form))
                        });
                        return;
                    }
                case 'action':
                    if (!interaction.actionId) return broken('');
                    outcome.notices.push({
                        kind: 'action',
                        detail: String(interaction.actionId)
                    });
                    return;
            }
        }
        values(form) {
            const values = {};
            for (const field of form.all((item)=>FIELDS.has(item.tag))){
                const named = field.closest((item)=>item === form || Boolean(item.get('id')));
                const name = named === form ? undefined : named?.get('id');
                if (name) values[name] = typeOf(field) === 'checkbox' && field.tag === 'input' ? field.has('checked') : valueOf(field);
            }
            return values;
        }
    }
    const valueOf = /* @__PURE__ */ (() => ((field)=>{
        if (field.tag === 'textarea') return field.text;
        if (field.tag === 'input') return field.get('value') ?? (SWITCHES.has(typeOf(field)) ? 'on' : '');
        const options = field.all((item)=>item.tag === 'option');
        const chosen = options.find((item)=>item.has('selected')) ?? options[0];
        return chosen ? chosen.get('value') ?? chosen.text.trim() : '';
    }))();

    const lastWritten = /* @__PURE__ */ (() => ((before, now)=>{
        const room = Math.min(before.length, now.length);
        let same = 0;
        while(same < room && before[before.length - 1 - same] === now[now.length - 1 - same])same += 1;
        return now.length - same;
    }))();
    const LEFT_OUT = /* @__PURE__ */ (() => (new Set([
        'script',
        'iframe',
        'object',
        'embed',
        'base',
        'meta',
        'link'
    ])))();
    const cleaned = /* @__PURE__ */ (() => ((document)=>{
        document.root.walk((element)=>{
            element.children = element.children.filter((child)=>child.kind === 'text' || !LEFT_OUT.has(child.tag));
            if (element.hasClass('wf-icon-glyph')) {
                for (const name of element.classes)if (/^fa[a-z]?(?:-|$)/.test(name)) element.setClass(name, false);
            }
        });
        return document;
    }))();
    const WINDOW = /* @__PURE__ */ (() => ({
        width: 1280,
        height: 900
    }))();
    const windowOf = /* @__PURE__ */ (() => ((document)=>{
        const style = document.root.first((element)=>element.hasClass('wf-page'))?.get('style') ?? '';
        const read = (name)=>Number(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([\\d.]+)px`).exec(style)?.[1]) || undefined;
        return {
            width: read('width') ?? WINDOW.width,
            height: read('min-height') ?? WINDOW.height
        };
    }))();
    class WireframePlayer {
        close;
        now;
        body = '';
        siblings = [];
        project = null;
        pages = [];
        app = null;
        runtime = null;
        cascade = null;
        draft = null;
        constructor(close, now = Date.now){
            this.close = close;
            this.now = now;
        }
        open(body, siblings, path) {
            this.draft = null;
            if (this.body !== body || this.siblings.join('\n') !== siblings.join('\n') || !this.project) {
                this.project = null;
                this.runtime = null;
                try {
                    this.project = renderWireframePackage(body, siblings);
                    this.pages = wireframePages(this.project.content.files);
                } catch  {
                    return {
                        mode: 'card',
                        pages: [],
                        invalid: true
                    };
                }
                this.body = body;
                this.siblings = siblings;
            }
            return this.show(path);
        }
        follow(body, siblings, files, path) {
            let draft = this.draft;
            if (!draft) {
                try {
                    draft = {
                        saved: parseDocumentPackage(body),
                        now: {
                            files: new Map(),
                            at: null,
                            saved: false
                        }
                    };
                } catch  {
                    return null;
                }
            }
            const before = (file)=>draft.now.files.get(file.path) ?? draft.saved.files[file.path] ?? '';
            const last = files.filter((file)=>before(file) !== file.text).at(-1);
            const at = last ? {
                path: last.path,
                offset: lastWritten(before(last), last.text)
            } : draft.now.at;
            this.draft = {
                ...draft,
                now: {
                    files: new Map(files.map((file)=>[
                            file.path,
                            file.text
                        ])),
                    at,
                    saved: false
                }
            };
            const project = drawWireframeDraft(draft.saved, this.draft.now, siblings, draft.drawn);
            if (!project) return null;
            this.draft.drawn = project.content.files;
            this.project = project;
            this.pages = wireframePages(project.content.files);
            this.body = '';
            if (!at || !isWireframePage(at.path) || at.path === draft.on) return this.show(path);
            this.draft.on = at.path;
            return this.show(at.path);
        }
        show(asked) {
            const project = this.project;
            if (!project) return {
                mode: 'card',
                pages: [],
                invalid: true
            };
            const { files, settings } = project.content;
            const first = project.defaultPage === undefined ? undefined : project.paths.get(project.defaultPage);
            const path = asked !== undefined && files[asked] !== undefined ? asked : first;
            const view = {
                mode: settings.mode,
                pages: this.pages
            };
            if (path === undefined) return {
                ...view,
                invalid: true
            };
            view.path = path;
            view.name = this.pages.find((page)=>page.path === path)?.name ?? path.slice('content/'.length);
            this.runtime = null;
            try {
                const page = [
                    ...project.paths
                ].find(([, file])=>file === path)?.[0];
                const shown = page === undefined ? componentPreview(project, path) : {
                    project,
                    pageId: page
                };
                if (!shown) return {
                    ...view,
                    source: files[path]
                };
                this.runtime = this.start(shown.project, shown.pageId);
                return {
                    ...view,
                    document: this.runtime.draw()
                };
            } catch  {
                return {
                    ...view,
                    invalid: true
                };
            }
        }
        act(action) {
            return this.turn((runtime)=>runtime.act(action));
        }
        answer(key, value) {
            return this.turn((runtime)=>runtime.answer(key, value));
        }
        turn(take) {
            const { runtime, project } = this;
            if (!runtime || !project) return null;
            const { route, ...outcome } = take(runtime);
            const page = route === undefined ? undefined : project.routePages.get(route);
            const path = page === undefined ? undefined : project.paths.get(page);
            return {
                ...outcome,
                document: runtime.draw(),
                ...path !== undefined ? {
                    page: path
                } : route !== undefined ? {
                    sibling: route
                } : {}
            };
        }
        start(project, pageId) {
            const source = project.rendered.pages.get(pageId);
            if (source === undefined) throw new Error('The selected wireframe page is unavailable');
            const document = cleaned(readHtml(source));
            const { width, height } = windowOf(document);
            const context = wireframePageContext(project, pageId);
            this.app ??= copyOf(context.appStateDefaults);
            return new WireframeRuntime({
                document,
                width,
                window: height,
                cascade: this.cascadeOf(document, project.rendered.css, width, height),
                route: context.routeId,
                app: this.app,
                page: context.pageStateDefaults,
                close: this.close,
                leads: (route)=>project.routePages.has(route) || project.siblingRoutes.has(route)
            }, this.now);
        }
        cascadeOf(document, engine, width, height) {
            const own = document.root.all((element)=>element.tag === 'style').map((element)=>element.text).join('\n');
            const css = `${own}\n${engine}\nhtml,body{min-height:100%;margin:0}`;
            const known = this.cascade;
            if (known && known.css === css && known.width === width && known.height === height) return known.made;
            const made = new Cascade([
                css
            ], {
                width,
                height
            });
            this.cascade = {
                css,
                width,
                height,
                made
            };
            return made;
        }
    }

    const players = new Map();
    const pages = new Map();

    function dispatch(request) {
      switch (request.action) {
        case 'openWireframe': {
          let player = players.get(request.screen);
          if (!player) {
            player = new WireframePlayer(request.close);
            players.set(request.screen, player);
          }
          const { body, draft, path, siblings } = request;
          return draft ? player.follow(body, siblings, draft, path) : player.open(body, siblings, path)
        }
        case 'startDesign': {
          const { brief, home, kind, language, name } = request;
          const title = (name.trim() || designName(brief) || request.title).replace(/[\\/]/g, '-');
          if (kind === 'website') return { title, body: starterWebsite({ language, title }) }
          return { title, body: JSON.stringify(starterWireframe({ home, title })) }
        }
        case 'openHtml': {
          const page = pages.get(request.screen) ?? new HtmlPage();
          pages.set(request.screen, page);
          return page.open(request)
        }
        case 'giveTexts':
          return pages.get(request.screen)?.give(request.texts) ?? null
        case 'act':
          return (players.get(request.screen) ?? pages.get(request.screen))?.act(request.name) ?? null
        case 'answer':
          return players.get(request.screen)?.answer(request.name, request.value) ?? null
        case 'leave':
          players.delete(request.screen);
          pages.delete(request.screen);
          return null
        default:
          return null
      }
    }

    function run(requestJson) {
      try {
        return JSON.stringify({ value: dispatch(JSON.parse(requestJson)) })
      } catch {
        return '{}'
      }
    }

    function clear() {
      players.clear();
      pages.clear();
    }

    exports.clear = clear;
    exports.run = run;

    return exports;

})({});
if (typeof module !== "undefined" && module.exports) module.exports = DrawingRenderer;
