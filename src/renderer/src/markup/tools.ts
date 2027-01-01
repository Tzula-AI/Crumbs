import type { IconSvgElement } from '@hugeicons/react'
import { ArrowUpRight01Icon, Comment01Icon, Cursor02Icon, HighlighterIcon, PencilIcon, SquareIcon, TextIcon, ViewOffSlashIcon } from '@hugeicons/core-free-icons'
import type { MarkColor, MarkKind } from '@shared/marks'

export type Tool = 'select' | MarkKind

export const tools: { tool: Tool; label: string; key: string; icon: IconSvgElement }[] = [
  { tool: 'select', label: 'Select', key: 'v', icon: Cursor02Icon },
  { tool: 'arrow', label: 'Arrow', key: 'a', icon: ArrowUpRight01Icon },
  { tool: 'box', label: 'Box', key: 'b', icon: SquareIcon },
  { tool: 'pen', label: 'Pen', key: 'p', icon: PencilIcon },
  { tool: 'highlight', label: 'Highlighter', key: 'h', icon: HighlighterIcon },
  { tool: 'text', label: 'Text', key: 't', icon: TextIcon },
  { tool: 'comment', label: 'Comment', key: 'c', icon: Comment01Icon },
  { tool: 'hide', label: 'Hide', key: 'x', icon: ViewOffSlashIcon }
]

export const colorNames: Record<MarkColor, string> = { red: 'Red', yellow: 'Yellow', blue: 'Blue', black: 'Black' }
