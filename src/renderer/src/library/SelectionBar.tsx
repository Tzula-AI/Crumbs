import { useEffect } from 'react'
import type { Item } from '@shared/types'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { IconSvgElement } from '@hugeicons/react'
import { Cancel01Icon, Delete02Icon, FolderAddIcon, LayerAddIcon, Message01Icon, RemoveIcon, SentIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { motionTokensV2 as motionTokens } from '@/components/arc/lib/motion-tokens'
import { useAgentPicker, useBin } from '@/app/actions'
import { useBoardPicker, useStylePicker } from '@/app/pickers'
import { selection, useSelectedCount } from '@/app/selection'
import { askAbout } from '@/chat/ask'
import styles from './SelectionBar.module.css'

function Action({ label, icon, onPress }: { label: string; icon: IconSvgElement; onPress(button: Element): void }) {
  return <Tooltip content={label}><Button variant="ghost" size="sm" iconOnly aria-label={label} onClick={event => onPress(event.currentTarget)}><Icon icon={icon} /></Button></Tooltip>
}

export function SelectionBar({ items, styleId }: { items: Item[]; styleId?: string }) {
  const count = useSelectedCount()
  const reduced = useReducedMotion()
  const bin = useBin()
  const pickBoard = useBoardPicker()
  const pickStyle = useStylePicker()
  const pickAgent = useAgentPicker()
  const chosen = () => items.filter(item => selection.has(item.id))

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
      <Action label="Add to board" icon={FolderAddIcon} onPress={button => pickBoard(chosen(), button)} />
      {styleId
        ? <Action label="Remove from style" icon={RemoveIcon} onPress={() => { const ids = selection.ids(); selection.clear(); void window.crumbs.removeFromStyle(styleId, ids) }} />
        : <Action label="Add to style" icon={LayerAddIcon} onPress={button => pickStyle(chosen(), button)} />}
      <Action label="Ask about this" icon={Message01Icon} onPress={() => askAbout({ items: chosen() })} />
      <Action label="Send to agent" icon={SentIcon} onPress={button => void pickAgent(selection.ids(), button)} />
      <Action label="Move to bin" icon={Delete02Icon} onPress={() => bin(selection.ids())} />
      <Action label="Clear selection" icon={Cancel01Icon} onPress={() => selection.clear()} />
    </motion.div>}
  </AnimatePresence>
}
