import type { AgentCapabilities } from '../shared/bridge'

export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface ToolResult {
  content: ToolContent[]
  isError?: boolean
}

interface Field {
  type: 'string' | 'integer' | 'boolean' | 'array' | 'object'
  description?: string
  enum?: string[]
  pattern?: string
  maxLength?: number
  minLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  items?: Field
  properties?: Record<string, Field>
  required?: string[]
  additionalProperties?: boolean
}

const text = (description: string, maxLength = 5000, minLength = 1): Field => ({ type: 'string', description, minLength, maxLength })
const choice = (...values: string[]): Field => ({ type: 'string', enum: values })
const number = (minimum: number, maximum = Number.MAX_SAFE_INTEGER): Field => ({ type: 'integer', minimum, maximum })
const flag = (description: string): Field => ({ type: 'boolean', description })
const list = (items: Field, maxItems: number): Field => ({ type: 'array', items, minItems: 1, maxItems, uniqueItems: true })
const object = (properties: Record<string, Field>, required: string[]): Field => ({ type: 'object', properties, required, additionalProperties: false })
const id = text('Item id from find or save', 100)
const ids = list(id, 200)
const kind = choice('board', 'style')
const groupId = text('Group id from describe_style', 100)
const query = text('Words to search for')
const tag = text('Tag', 40)
const board = text('Existing board name or id', 100)
const style = text('Existing style name or id', 100)
const title = text('Title', 200)
const note = text('Note', 5000, 0)
const tags = list(tag, 12)
const address = { ...text('An HTTP or HTTPS address'), pattern: '^[hH][tT][tT][pP][sS]?://' }
const area = object({ x: number(0), y: number(0), width: number(1), height: number(1) }, ['x', 'y', 'width', 'height'])
const read = { readOnlyHint: true, openWorldHint: false }
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
const change = { ...write, destructiveHint: true }
const external = { ...write, openWorldHint: true }

function tool(name: string, description: string, annotations: typeof read, fields: Record<string, Field>, required: string[] = []) {
  return { name, description, annotations, inputSchema: object(fields, required) }
}

const reading = [
  tool('status', 'Check access, screen permission, browser connection and AI before using Crumbs.', read, {}),
  tool('find', 'Search shared saves or list the newest. Use the ids with get.', read, {
    query, type: choice('image', 'component', 'video', 'sound', 'music', 'colour', 'link', 'note', 'file'), tag, board, style,
    color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Near this colour, as #rrggbb' }, limit: number(1, 50)
  }),
  tool('get', 'Inspect one save, its preview, comments and component code. Optionally wait for AI or get a local file.', read, {
    id, waitMs: number(0, 15000), original: flag('Include the path to a read-only copy, over stdio only')
  }, ['id']),
  tool('describe_style', 'Get colours, fonts and examples before designing. Choose one filter or none to list groups and ids.', read, { style, board, tag, query }),
  tool('show', 'Open Crumbs for the person, optionally at a specific item.', write, { id })
]
const saving = [
  tool('save', 'Keep one URL, text or image for the person. Returns an id and an undo changeId.', external, {
    url: address, text: text('Text to keep', 20000), image: text('Base64 PNG, JPEG, GIF or WebP, up to 5 MB', 7000000), title, note, pageUrl: address, board
  }),
  tool('undo', 'Reverse a recorded agent change using the changeId returned by a write.', change, { changeId: text('Agent change id', 100) }, ['changeId']),
  tool('capture', 'Save the display under the pointer or the front window of another app. For screen, area uses display pixels.', external,
    { target: choice('screen', 'window'), area, title, note, board }, ['target'])
]
const organising = [
  tool('edit_items', 'Update tags on shared saves or change the title or note of one save.', change, { ids, title, note, add_tags: tags, remove_tags: tags }, ['ids']),
  tool('add_to_group', 'Put saves in a board or style by name or id. Set create to allow a new group.', write,
    { kind, name: text('Group name or id', 100), ids, create: flag('Create if missing') }, ['kind', 'name', 'ids']),
  tool('remove_from_group', 'Take saves out of a board or style without deleting them.', change, { kind, groupId, ids }, ['kind', 'groupId', 'ids']),
  tool('rename_group', 'Rename a shared board or style by id.', change, { kind, groupId, new_name: text('New name', 100) }, ['kind', 'groupId', 'new_name']),
  tool('move_to_bin', 'Move shared saves to the Bin, without permanently deleting them.', change, { ids }, ['ids'])
]
const catalogue = [...reading, ...saving, ...organising]

export function allowsTool({ access, capture }: AgentCapabilities, name: string): boolean {
  if (access !== 'read' && access !== 'read-and-save' && access !== 'organise') return false
  if (isReading(name)) return true
  if (access === 'read') return false
  if (saving.some((tool) => tool.name === name)) return name !== 'capture' || capture === true
  return access === 'organise' && organising.some((tool) => tool.name === name)
}

export const isReading = (name: string) => reading.some((tool) => tool.name === name)
export const toolsFor = (options: AgentCapabilities) => catalogue.filter(({ name }) => allowsTool(options, name))
export const isTool = (name: unknown): name is string => catalogue.some((tool) => tool.name === name)
export const failed = (message: string): ToolResult => ({ content: [{ type: 'text', text: message }], isError: true })
export const denied = (tool: string) => `Agents may not use ${tool}. The person can change access in Crumbs under Settings, Agents.`

function check(field: Field, value: unknown, name: string): void {
  switch (field.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`)
      const fields = field.properties!
      for (const key of field.required!) if (!Object.hasOwn(value, key)) throw new Error(`Give ${key}.`)
      for (const [key, part] of Object.entries(value)) {
        if (!Object.hasOwn(fields, key)) throw new Error(`Unknown field: ${key}.`)
        check(fields[key], part, key)
      }
      break
    }
    case 'array':
      if (!Array.isArray(value) || !value.length || value.length > field.maxItems!) throw new Error(`${name} must be a list of 1 to ${field.maxItems} values.`)
      for (const part of value) check(field.items!, part, name)
      if (new Set(value.map((part: string) => part.trim())).size !== value.length) throw new Error(`${name} must not contain duplicates.`)
      break
    case 'integer':
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < field.minimum! || value > field.maximum!) throw new Error(`${name} must be a whole number from ${field.minimum} to ${field.maximum}.`)
      break
    case 'boolean':
      if (typeof value !== 'boolean') throw new Error(`${name} must be true or false.`)
      break
    case 'string':
      if (typeof value !== 'string' || (field.minLength && !value.trim())) throw new Error(`${name} must be nonempty text.`)
      if (field.maxLength && value.length > field.maxLength) throw new Error(`${name} must be at most ${field.maxLength} characters.`)
      if (field.enum && !field.enum.includes(value)) throw new Error(`${name} must be one of ${field.enum.join(', ')}.`)
      if (field.pattern && (!new RegExp(field.pattern).test(value) || (name !== 'color' && !URL.canParse(value)))) throw new Error(`Give ${name} as ${field.description}.`)
  }
}

export function validate(tool: string, args: Record<string, unknown>): void {
  const entry = catalogue.find(({ name }) => name === tool)
  if (!entry) throw new Error(`Unknown tool: ${tool}`)
  check(entry.inputSchema, args, 'The arguments')
  if (tool === 'describe_style' && Object.keys(args).length > 1) throw new Error('Give only one of style, board, tag and query.')
  if (tool === 'capture' && args.area && args.target !== 'screen') throw new Error('An area can only be used with screen.')
  if (tool === 'edit_items') {
    if (Object.keys(args).length === 1) throw new Error('Give a title, note or tags to change.')
    if ((args.ids as string[]).length > 1 && ('title' in args || 'note' in args)) throw new Error('Change the title or note of one item at a time.')
  }
  if (tool === 'save') {
    if ([args.url, args.text, args.image].filter(Boolean).length !== 1) throw new Error('Give exactly one of url, text and image.')
    if (typeof args.image === 'string') {
      const data = base64Of(args.image)
      if (!data || /[^A-Za-z0-9+/=]/.test(data) || data.slice(0, -2).includes('=') || /=.$/.test(data) && !data.endsWith('==') || data.length % 4 !== 0 || Buffer.byteLength(data, 'base64') > 5 * 1024 * 1024) {
        throw new Error('The picture must be base64 and at most 5 MB.')
      }
    }
  }
}

export const base64Of = (image: string) => image.replace(/^data:image\/[\w.+-]+;base64,/, '')
