import { Ajv } from 'ajv'
import type { ValidateFunction } from 'ajv'

import schemas from './schemas.generated.json' with { type: 'json' }
import type { Shapes } from './shapes.ts'

/** Data checked against the JSON Schemas generated from the types, before the code trusts it. */

const ajv = new Ajv({ allErrors: false })
const validators = new Map<keyof Shapes, ValidateFunction>()

/** The schema of a shape, self-contained: what Ollama is given to hold the model's answer to. */
export function schemaOf(name: keyof Shapes): object {
  return schemas[name]
}

export function is<K extends keyof Shapes>(name: K, value: unknown): value is Shapes[K] {
  let validate = validators.get(name)
  if (!validate) {
    validate = ajv.compile(schemas[name])
    validators.set(name, validate)
  }
  return validate(value)
}

/** The value as the shape it must have, or an error that says where it differs. */
export function parse<K extends keyof Shapes>(name: K, value: unknown): Shapes[K] {
  if (is(name, value)) return value
  const [error] = validators.get(name)?.errors ?? []
  throw new Error(`Not a ${name}: ${error ? `${error.instancePath || '/'} ${error.message ?? ''}` : 'unknown error'}`)
}
