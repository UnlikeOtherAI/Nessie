import assert from 'node:assert/strict'
import test from 'node:test'
import { settleNodeLines } from '../wireframe-node-lines.js'

const settled = `      content:
        - {id: title, component: heading, props: {text: "Book, or call", level: 1}}
        - id: order
          component: form
          props: {submit: "Order, please", title: "It's {here}"}
          children:
            - {id: name, component: input, props: {label: "Name"}}
            - id: row
              component: row
              children:
                - {id: day, component: input, props: {label: "Day"}}
        - {id: last, component: divider}
`

test('a node in braces with children under it gets lines of its own', () => {
  assert.equal(settleNodeLines(`      content:
        - {id: title, component: heading, props: {text: "Book, or call", level: 1}}
        - {id: order, component: form, props: {submit: "Order, please", title: "It's {here}"}}
          children:
            - {id: name, component: input, props: {label: "Name"}}
            - {id: row, component: row}
              children:
                - {id: day, component: input, props: {label: "Day"}}
        - {id: last, component: divider}
`), settled)
})

test('so does one whose braces stay open around its children, closed again or not', () => {
  const open = (inner: string, outer: string) => `      content:
        - {id: title, component: heading, props: {text: "Book, or call", level: 1}}
        - {id: order, component: form, props: {submit: "Order, please", title: "It's {here}"}, children:
            - {id: name, component: input, props: {label: "Name"}}
            - {id: row, component: row, children:
                - {id: day, component: input, props: {label: "Day"}}
${inner}${outer}        - {id: last, component: divider}
`
  assert.equal(settleNodeLines(open('              }\n', '          }\n')), settled)
  assert.equal(settleNodeLines(open('            }\n', '        },\n')), settled)
  assert.equal(settleNodeLines(open('', '')), settled)
})

test('so does one whose braces stay open before a line of its own', () => {
  for (const [end, close] of [['', ''], [',', ''], ['', '          }\n']]) {
    assert.equal(settleNodeLines(`      content:
        - {id: title, component: heading, props: {text: "Book, or call", level: 1}}
        - {id: order, component: form, props: {submit: "Order, please", title: "It's {here}"}${end}
          children:
            - {id: name, component: input, props: {label: "Name"}}
            - {id: row, component: row${end}
              children:
                - {id: day, component: input, props: {label: "Day"}}
${close}        - {id: last, component: divider}
`), settled)
  }
})

test('and one with its entries on a line and no brace before them', () => {
  for (const end of ['', '}']) {
    assert.equal(settleNodeLines(`- {id: a, component: divider}
- id: note, component: text, props: {text: "Free, until 9"}${end}
- id: past
  component: stack
`), `- {id: a, component: divider}
- id: note
  component: text
  props: {text: "Free, until 9"}
- id: past
  component: stack
`)
  }
})

test('YAML that reads as it is does not change', () => {
  for (const text of [settled, 'id: home\n', `- id: a
  children:
    - {id: b, children: [
        {id: c},
        {id: d}
      ]}
    - {id: e, props: {
        label: "x"
      }
    }
- {id: f,
  props: {label: "y"},
  children: []}
- id: g
`]) assert.equal(settleNodeLines(text), text)
})

test('braces of another line inside such a node are left to it', () => {
  assert.equal(settleNodeLines(`- {id: a, component: stack, children:
    - id: b
      props: {
        label: "x"
      }
  }
- {id: c}
`), `- id: a
  component: stack
  children:
    - id: b
      props: {
        label: "x"
      }
- {id: c}
`)
})
