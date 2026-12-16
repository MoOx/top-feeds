import { copyFileSync, writeFileSync } from 'node:fs'

import { createGenerator } from 'ts-json-schema-generator'

/**
 * Generates the JSON Schemas from the types, so that no schema is written by hand. Objects take
 * fields they do not list: what the web answers holds more, and later versions may add some.
 * - src/schemas.generated.json: one self-contained schema per shape of src/shapes.ts;
 * - docs/v1/schema.json: the API's, with its types as definitions;
 * - docs/v1/api.d.ts: the API's types, for apps written in TypeScript.
 */

const root = new URL('..', import.meta.url)
const path = (relative: string): string => new URL(relative, root).pathname
const tsconfig = path('tsconfig.json')

const inline = createGenerator({
  path: path('src/shapes.ts'),
  tsconfig,
  type: 'Shapes',
  expose: 'none',
  topRef: false,
  skipTypeCheck: true,
  additionalProperties: true,
})
const shapes = inline.createSchema('Shapes')
const properties = shapes.properties ?? {}
writeFileSync(path('src/schemas.generated.json'), `${JSON.stringify(properties, null, 2)}\n`)

const api = createGenerator({
  path: path('src/api.ts'),
  tsconfig,
  type: '*',
  expose: 'export',
  topRef: true,
  skipTypeCheck: true,
  additionalProperties: true,
})
writeFileSync(path('docs/v1/schema.json'), `${JSON.stringify(api.createSchema('*'), null, 2)}\n`)
copyFileSync(path('src/api.ts'), path('docs/v1/api.d.ts'))

console.error(`${Object.keys(properties).length} shapes, and the API's schema and types`)
