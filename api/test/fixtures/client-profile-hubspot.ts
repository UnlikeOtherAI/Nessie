import type { safeFetch } from '@nessie/runtime'

type NativeObject = {
  objectTypeId: string
  name: string
  labels: { plural: string }
  primaryDisplayProperty: string
  requiredProperties: string[]
  associations: { fromObjectTypeId: string; toObjectTypeId: string }[]
}
type Label = { category: 'USER_DEFINED' | 'HUBSPOT_DEFINED'; typeId: number; label: string | null }
type Property = {
  name: string
  label: string
  type: string
  fieldType: string
  groupName: string
  options: unknown[]
  hubspotDefined?: boolean
}

/** Stateful responses follow the native schemas, labels and association endpoints independently of Nessie's model. */
export const clientProfileHubSpot = () => {
  const objects: NativeObject[] = []
  const properties = new Map<string, Property[]>([
    [
      '0-1',
      [
        {
          name: 'firstname',
          label: 'First name',
          type: 'string',
          fieldType: 'text',
          groupName: 'contactinformation',
          options: [],
          hubspotDefined: true,
        },
      ],
    ],
    [
      '0-2',
      [
        {
          name: 'name',
          label: 'Name',
          type: 'string',
          fieldType: 'text',
          groupName: 'companyinformation',
          options: [],
          hubspotDefined: true,
        },
      ],
    ],
  ])
  const labels = new Map<string, Label[]>()
  const limits = new Map<string, number>()
  const links = new Map<string, Map<string, Label[]>>()
  const records = new Map<
    string,
    Map<string, { id: string; properties: Record<string, string>; updatedAt: string }>
  >()
  const calls: { path: string; method: string; body: Record<string, unknown> }[] = []
  let serial = 100
  let failAfterField = ''
  let afterWrite: (() => void) | undefined
  const pair = (from: string, to: string) => {
    if (labels.has(`${from}/${to}`)) return
    labels.set(`${from}/${to}`, [{ category: 'HUBSPOT_DEFINED', typeId: ++serial, label: null }])
    labels.set(`${to}/${from}`, [{ category: 'HUBSPOT_DEFINED', typeId: ++serial, label: null }])
    for (const object of objects) {
      if (object.objectTypeId === from || object.objectTypeId === to)
        object.associations.push({ fromObjectTypeId: from, toObjectTypeId: to })
    }
  }
  pair('0-1', '0-2')
  const putRecord = (object: string, id: string, values: Record<string, string>) => {
    if (!records.has(object)) records.set(object, new Map())
    records.get(object)!.set(id, { id, properties: values, updatedAt: '2026-09-30T01:00:00Z' })
  }
  const fetchImpl: typeof safeFetch = async (url, init) => {
    const path = decodeURIComponent(new URL(url.toString()).pathname)
    const method = init?.method ?? 'GET'
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    calls.push({ path, method, body })
    let response: unknown = null
    if (/\/schemas$/.test(path)) {
      if (method === 'GET') response = { results: objects }
      else {
        const id = `2-${++serial}`
        const object: NativeObject = {
          objectTypeId: id,
          name: String(body.name),
          labels: body.labels as NativeObject['labels'],
          primaryDisplayProperty: 'name',
          requiredProperties: ['name'],
          associations: [],
        }
        objects.push(object)
        properties.set(
          id,
          (body.properties as Property[]).map((field) => ({
            ...field,
            groupName: `${object.name}information`,
            options: [],
          })),
        )
        response = object
      }
    } else if (path.includes('/crm-object-schemas/') && path.endsWith('/associations')) {
      pair(String(body.fromObjectTypeId), String(body.toObjectTypeId))
      response = { id: String(++serial), ...body }
    } else if (path.endsWith('/labels')) {
      const parts = path.split('/')
      const key = `${parts.at(-3)}/${parts.at(-2)}`
      if (method === 'GET') response = { results: labels.get(key) ?? [] }
      else {
        const label: Label = {
          category: 'USER_DEFINED',
          typeId: ++serial,
          label: String(body.label),
        }
        labels.set(key, [...(labels.get(key) ?? []), label])
        response = { results: [label] }
      }
    } else if (path.includes('/definitions/configurations/')) {
      const parts = path.split('/')
      const offset = parts.indexOf('configurations')
      const key = `${parts[offset + 1]}/${parts[offset + 2]}`
      if (method === 'POST')
        for (const input of body.inputs as { typeId: number; maxToObjectIds: number }[])
          limits.set(`${key}/${input.typeId}`, input.maxToObjectIds)
      response = {
        results: (labels.get(key) ?? []).map((label) => ({
          ...label,
          userEnforcedMaxToObjectIds: limits.get(`${key}/${label.typeId}`) ?? null,
        })),
      }
    } else if (path.includes('/crm/properties/')) {
      const parts = path.split('/')
      const object = parts[4]!
      if (path.endsWith('/groups'))
        response = {
          results: [
            {
              name: `${object === '0-1' ? 'contact' : object === '0-2' ? 'company' : objects.find((item) => item.objectTypeId === object)!.name}information`,
            },
          ],
        }
      else if (method === 'GET') response = { results: properties.get(object) ?? [] }
      else {
        properties.set(object, [...(properties.get(object) ?? []), body as unknown as Property])
        response = body
        if (body.name === failAfterField) {
          failAfterField = ''
          afterWrite?.()
        }
      }
    } else if (path.includes('/batch/labels/archive')) {
      const parts = path.split('/')
      const from = parts[4]!
      const to = parts[5]!
      for (const input of body.inputs as {
        from: { id: string }
        to: { id: string }
        types: { associationTypeId: number }[]
      }[]) {
        const targets = links.get(`${from}/${input.from.id}/${to}`)
        targets?.set(
          input.to.id,
          (targets.get(input.to.id) ?? []).filter(
            (label) => !input.types.some((type) => type.associationTypeId === label.typeId),
          ),
        )
      }
      response = {}
    } else if (path.includes('/crm/objects/')) {
      const parts = path.split('/')
      const object = parts[4]!
      const id = parts[5]!
      if (parts[6] === 'associations') {
        const targetObject = parts[7]!
        const targetId = parts[8]
        const key = `${object}/${id}/${targetObject}`
        if (method === 'PUT') {
          if (!links.has(key)) links.set(key, new Map())
          const types = body as unknown as {
            associationCategory: Label['category']
            associationTypeId: number
          }[]
          links.get(key)!.set(
            targetId!,
            types.map(
              (type) =>
                (labels.get(`${object}/${targetObject}`) ?? []).find(
                  (label) => label.typeId === type.associationTypeId,
                )!,
            ),
          )
          response = {}
        } else {
          const targets = new Map(links.get(key) ?? [])
          // HubSpot also returns reverse candidates; named forward labels are proved separately by the adapter.
          for (const [source, edges] of links) {
            const [from, sourceId, to] = source.split('/')
            if (from === targetObject && to === object && (edges.get(id)?.length ?? 0) > 0)
              targets.set(sourceId!, (labels.get(`${object}/${targetObject}`) ?? []).slice(0, 1))
          }
          response = {
            results: [...targets.entries()]
              .filter(([, types]) => types.length)
              .map(([target, types]) => ({ toObjectId: target, associationTypes: types })),
          }
        }
      } else if (path.endsWith('/batch/read')) {
        response = {
          results: (body.inputs as { id: string }[]).flatMap((input) =>
            records.get(object)?.get(input.id) ? [records.get(object)!.get(input.id)] : [],
          ),
        }
      } else response = records.get(object)?.get(id) ?? { results: [] }
    } else throw new Error(`Unexpected native endpoint ${method} ${path}`)
    return new Response(JSON.stringify(response))
  }
  return {
    fetchImpl,
    objects,
    properties,
    labels,
    limits,
    links,
    calls,
    putRecord,
    faultAfterField: (key: string, callback: () => void) => {
      failAfterField = key
      afterWrite = callback
    },
  }
}
