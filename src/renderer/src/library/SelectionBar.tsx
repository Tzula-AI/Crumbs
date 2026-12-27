import { useEffect } from 'react'
import type { Item } from '@shared/types'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { motionTokensV2 as motionTokens } from '@/components/arc/lib/motion-tokens'
import { useBin, useBoardPicker } from '@/app/actions'
import { selection, useSelectedCount } from '@/app/selection'
import styles from './SelectionBar.module.css'

export function SelectionBar({ items }: { items: Item[] }) {
  const count = useSelectedCount()
  const reduced = useReducedMotion()
  const bin = useBin()
  const pickBoard = useBoardPicker()

  useEffect(() => {
    if (!count) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) selection.clear() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [count])

  return <AnimatePresence>
    {count > 0 && <motion.div className={styles.bar} role="toolbar" aria-label="Selected items"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: reduced ? 0 : motionTokens.duration.exit } }} transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}>
      <span className={styles.count}>{count} selected</span>
      <Button variant="secondary" size="sm" onClick={event => pickBoard(items.filter(item => selection.has(item.id)), event.currentTarget)}>Add to board</Button>
      <Button variant="ghost" size="sm" onClick={() => bin(selection.ids())}>Move to bin</Button>
      <Button variant="ghost" size="sm" iconOnly aria-label="Clear selection" onClick={() => selection.clear()}><Icon icon={Cancel01Icon} /></Button>
    </motion.div>}
  </AnimatePresence>
}
