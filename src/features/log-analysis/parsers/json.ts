import { findNodeAtLocation, parseTree, type Node, type ParseError } from 'jsonc-parser'
import { LogImportError, type RecordVisitor } from './records'

const recordLists = ['events', 'records', 'logs', 'items', 'Events', 'Records', 'Logs', 'Items']

export function parseJsonObject(raw: string, node?: Node): Record<string, unknown> | null {
  const object: unknown = JSON.parse(raw)
  if (!object || typeof object !== 'object' || Array.isArray(object)) return null
  const fields = object as Record<string, unknown>
  let root = node
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value !== 'number' || Math.abs(value) <= Number.MAX_SAFE_INTEGER) continue
    root ??= parseTree(raw)
    const property = root && findNodeAtLocation(root, [key])
    if (property?.type !== 'number') continue
    const start = property.offset - (node?.offset ?? 0)
    const original = raw.slice(start, start + property.length)
    if (/^-?\d+$/.test(original)) fields[key] = original
  }
  return fields
}

export function parseJson(text: string, visit: RecordVisitor, listKeys = recordLists) {
  const content = text.replace(/^\uFEFF/, '')
  const errors: ParseError[] = []
  let root: Node | undefined

  try {
    root = parseTree(content, errors, { disallowComments: true })
  } catch {
    throw new LogImportError('JSON inválido ou com níveis de aninhamento demais para leitura.')
  }

  if (!root || errors.length) {
    throw new LogImportError('JSON inválido. Verifique a sintaxe e tente importar novamente.')
  }
  if (root.type !== 'array' && root.type !== 'object') {
    throw new LogImportError('JSON não suportado. Use um objeto ou uma lista de registros.')
  }

  const list = root.type === 'array'
    ? root
    : listKeys.map((key) => findNodeAtLocation(root, [key])).find((node) => node?.type === 'array')

  for (const node of list ? list.children ?? [] : [root]) {
    const end = node.offset + node.length
    const raw = content.slice(node.offset, end)
    const fields = node.type === 'object' ? parseJsonObject(raw, node) : null
    visit({ fields, raw }, end / content.length)
  }
}
