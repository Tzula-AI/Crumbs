import type { Mark } from '@shared/marks'
import { fakePng } from './helpers'

export const secretWord = /zebrafish/i
export const open = fakePng(40, 30, [[255, 0, 0], [255, 0, 0], [20, 60, 220]])
export const covered = fakePng(40, 30, [[0, 0, 0], [0, 0, 0], [20, 60, 220]])
export const clean = fakePng(40, 30, [[90, 200, 90]])
export const block = (x = 4, id = 'h'): Mark => ({ id, color: 'black', kind: 'hide', area: { x, y: 5, width: 12, height: 9 } })

export const told = (content: unknown) => (JSON.stringify(content).includes(Buffer.from(open).toString('base64'))
  ? { title: 'Zebrafish invoice', summary: 'A zebrafish on a red page.', tags: ['zebrafish', 'red'], readable_text: 'ZEBRAFISH 42' }
  : { title: 'Plain page', summary: 'A page with a covered part.', tags: ['page'], readable_text: 'Total' })
