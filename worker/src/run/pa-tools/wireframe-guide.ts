/**
 * What a model needs to draw a wireframe in one go: how the files fit
 * together, every element worth using with the props it takes, and one page
 * written the way the engine likes it. It travels with the first read, so an
 * ordinary change needs no other reference. `wireframe-guide.test.ts` draws
 * the example and checks the element names against the engine.
 */
export const WIREFRAME_GUIDE_PAGE = `documentType: page
specVersion: "1.1"
id: home
page:
  id: home
  name: "Home"
  template: main
  viewport: {device: web}
  slots:
    - slotId: main
      content:
        - id: hero
          component: grid
          props: {columns: 2, gap: 32}
          children:
            - id: hero_words
              component: stack
              surface: false
              props: {gap: 16}
              children:
                - {id: hero_title, component: heading, props: {text: "Bread worth getting up for", level: 1}}
                - {id: hero_text, component: paragraph, props: {text: "Baked on the quay every morning from six."}}
                - id: hero_buttons
                  component: row
                  props: {gap: 12}
                  children:
                    - {id: hero_order, component: button, props: {label: "Order for tomorrow", variant: primary, size: lg, route: order}}
                    - {id: hero_call, component: button, props: {label: "Call us", icon: phone, size: lg}}
            - {id: hero_photo, component: image, props: {alt: "Loaves on the counter", ratio: "4:3"}}
        - id: week
          component: stack
          props: {gap: 16}
          children:
            - {id: week_title, component: heading, props: {text: "This week", level: 2}}
            - id: week_grid
              component: grid
              props: {columns: 3, gap: 16}
              children:
                - id: rye
                  component: card
                  props: {title: "Dark rye"}
                  children:
                    - {id: rye_photo, component: image, props: {alt: "Rye loaf, sliced", ratio: "4:3"}}
                    - {id: rye_text, component: text, props: {text: "Dense, malty, keeps a week. £4.80", variant: meta}}
        - id: order_card
          component: card
          size: {maxWidth: 640}
          props: {title: "Order for collection"}
          children:
            - id: order_form
              component: form
              props: {submit: "Place order"}
              children:
                - {id: order_name, component: input, props: {label: "Your name", placeholder: "Jo Tregenza", required: true}}
                - {id: order_loaf, component: select, props: {label: "Loaf", options: ["Dark rye", "Harbour white"]}}
                - {id: order_day, component: input, props: {label: "Collect on", inputType: date}}
`

/** The shared parts of a phone app, whole, because a model otherwise works them out before it draws anything. */
export const WIREFRAME_GUIDE_PHONE = `documentType: templates
specVersion: "1.1"
id: templates
templates:
  main:
    layout: {type: stack, gap: 0, padding: 0, align: stretch}
    regions:
      - id: header
        kind: persistent
        role: header
        layout: {type: stack, gap: 0, padding: 0, align: stretch}
        children:
          - {id: bar, component: app_bar, props: {title: "Harbour Bakery", actions: [bell]}}
      - id: main
        kind: slot
        role: main
        layout: {type: stack, gap: 16, padding: 16, align: stretch}
      - id: tabs
        kind: persistent
        role: footer
        layout: {type: stack, gap: 0, padding: 0, align: stretch}
        children:
          - {id: tab_bar, component: bottom_tab_bar, props: {tabs: [{icon: house, label: "Today", route: home}, {icon: user, label: "Me", route: me}]}}
`

export const WIREFRAME_GUIDE = [
  '# Files, all under content/',
  'manifest.yaml names the project. sitemap.yaml lists routes: - {id: order, path: /order, page: order}. A page',
  'without a route cannot be linked to. templates.yaml holds what pages share: a persistent region has children, a',
  'slot is filled by each page. pages/<id>.yaml is one page; its page.name is what people read in the page list.',
  'Every document starts with documentType, specVersion: "1.1" and id.',
  'The page people arrive on is always pages/home.yaml, id home, path /, whatever its page.name says. The template',
  'every page uses stays main.',
  '',
  '# Writing YAML',
  'Spaces, two a level. A node is id, component, props, and children for a container. Put a node without children on',
  'one line in braces. A node with children is never in braces: id, component, props and children each get a line.',
  'Put every text in double quotes. IDs are unique in a page, lowercase, with underscores.',
  'Spacing and columns go in props. surface: false takes the box off a node, surface: true gives it one.',
  '',
  '# Elements and their props. Pick the one that is the thing; do not build it from boxes.',
  'With children: stack {gap, align} · row {gap, justify, align} · grid {columns, gap}, whose children become tiles ·',
  'card {title, description} · form {title, submit}, whose children are fields · section {title} · carousel {items}',
  'Words and pictures: heading {text, level} · paragraph {text} · text {text, variant: meta|label|caption} ·',
  'image {alt, ratio, kind: image|video|map|logo}, a placeholder with alt saying what belongs there ·',
  'badge {text, tone: info|success|warning|danger} · icon {name} · avatar {name} · rating {value, count} ·',
  'stat {label, value, delta, trend: up|down} · progress {value, label} · divider {label} ·',
  'empty_state {title, text, action}',
  'Controls: button {label, variant: primary|secondary|ghost|link|danger, size: sm|md|lg, icon, route} ·',
  'input {label, placeholder, inputType: text|email|tel|number|password|search|date|time|stepper, required, help} ·',
  'textarea {label, rows} · select {label, options, placeholder} · checkbox {label, checked} · toggle {label, checked} ·',
  'choice_group {label, kind: radio|checkbox, options, inline} · segmented {options, value} · upload {label, hint} ·',
  'tags_input {label, tags}',
  'Navigation: nav {items: [{label, icon, route}]}, a side menu · tab_bar {tabs: [{label, route, active}]} ·',
  'breadcrumb {items: [{label, route}]} · stepper {steps, current} · pagination {page, pages} ·',
  'page_header {title, subtitle, actions: [{label, variant, route}]}',
  'Data: table {columns: [{key, label, align, kind: text|badge|link}], rows: [{key: value}]}, where a link cell is',
  '{text: "INV-201", route: invoice} · list {kind: plain|avatar|action|file|chat|timeline, items: [{title, text, icon}]} ·',
  'chart {chartType: bar|line|area|pie|donut|gauge, title, legend} · calendar {view: month|week|day} ·',
  'kanban {columns: [{title, cards: ["…"]}]} · accordion {items: [{title, text, open}]}',
  'Message: alert {title, text, variant: info|success|warning|error}',
  'icon takes the name of any free Font Awesome icon: house, map, calendar, clock-rotate-left, user, bell, gear,',
  'magnifying-glass, cart-shopping. An unknown name is drawn as a circle, so do not worry over one.',
  'A wireframe is grey: only badge tone, alert, a danger button and a field error have a colour.',
  '',
  '# Links',
  'button, nav, tab_bar and table cells take route: a sitemap route id. Any other node:',
  'interaction: [{type: navigation, targetRoute: order}]. Every page can be reached and left again.',
  '',
  '# Shapes of a site',
  'A website: template main as it is, with the menu in its header region, as the second child after the brand: a row',
  'of button nodes with variant link and a route, the last one primary; and a footer region, kind persistent, role',
  'footer, after main. An app for work: main with layout {type: row, gap: 0, padding: 0, align: stretch}, a',
  'persistent region with role sidebar holding a nav, then the slot with role main. A phone app: every page has',
  'viewport {device: mobile, orientation: portrait} and begins with a page_header, and templates.yaml is:',
  WIREFRAME_GUIDE_PHONE,
  '',
  '# A page as it should look',
  WIREFRAME_GUIDE_PAGE,
  'Shared modules, imports, popups and dialogs are in the wireframe-authoring skill.',
].join('\n')
