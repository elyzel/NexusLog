import { findNodeAtLocation, parseTree, type Node, type ParseError } from 'jsonc-parser'
import { LogImportError, type RecordVisitor } from './records'

const recordLists = ['events', 'records', 'logs', 'items', 'Events', 'Records', 'Logs', 'Items']

export function parseJson(text: string, visit: RecordVisitor) {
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
    : recordLists.map((key) => findNodeAtLocation(root, [key])).find((node) => node?.type === 'array')

  for (const node of list ? list.children ?? [] : [root]) {
    const end = node.offset + node.length
    const raw = content.slice(node.offset, end)
    const fields = node.type === 'object' ? JSON.parse(raw) as Record<string, unknown> : null
    visit({ fields, raw }, end / content.length)
  }
}
