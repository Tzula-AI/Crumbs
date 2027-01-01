import type { ReactNode } from 'react'
import { ArrowLeft01Icon, Copy01Icon, MoreHorizontalIcon, Redo02Icon, Tick02Icon, Undo02Icon } from '@hugeicons/core-free-icons'
import { colorsFor, markColors, type MarkColor } from '@shared/marks'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { Icon } from '@/components/arc/lib/icons'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { inkOf } from './shapes'
import { colorNames, tools, type Tool } from './tools'
import styles from './MarkupView.module.css'

const platform = window.crumbs.platform === 'darwin' ? 'mac' : 'pc'

function Hint({ label, keys, children }: { label: string; keys?: string; children: React.ReactElement }) {
  const content: ReactNode = <span className={styles.hint}>{label}{keys && <Kbd keys={keys} platform={platform} size="sm" />}</span>
  return <Tooltip side="bottom" content={content}>{children}</Tooltip>
}

interface ToolbarProps {
  tool: Tool
  color: MarkColor
  colorOf: string
  canUndo: boolean
  canRedo: boolean
  isSaving: boolean
  isCopied: boolean
  onTool(tool: Tool): void
  onColor(color: MarkColor): void
  onBack(): void
  onUndo(): void
  onRedo(): void
  onCopy(): void
  onMore(anchor: Element): void
  onDone(): void
}

export function Toolbar({ tool, color, colorOf, canUndo, canRedo, isSaving, isCopied, onTool, onColor, onBack, onUndo, onRedo, onCopy, onMore, onDone }: ToolbarProps) {
  const offered = colorsFor(colorOf)
  return <header className={styles.bar} data-drag>
    <span className={styles.group}>
      <Hint label="Back" keys="esc"><Button variant="ghost" size="sm" iconOnly aria-label="Back" onClick={onBack}><Icon icon={ArrowLeft01Icon} /></Button></Hint>
      <Hint label="Undo" keys="mod+z"><Button variant="ghost" size="sm" iconOnly aria-label="Undo" disabled={!canUndo} onClick={onUndo}><Icon icon={Undo02Icon} /></Button></Hint>
      <Hint label="Redo" keys="mod+shift+z"><Button variant="ghost" size="sm" iconOnly aria-label="Redo" disabled={!canRedo} onClick={onRedo}><Icon icon={Redo02Icon} /></Button></Hint>
    </span>
    <span className={styles.group} role="group" aria-label="Tools and colours">
      {tools.map(entry => <Hint key={entry.tool} label={entry.label} keys={entry.key}>
        <Button variant="ghost" size="sm" iconOnly className={styles.tool} aria-label={entry.label} aria-pressed={tool === entry.tool} onClick={() => onTool(entry.tool)}><Icon icon={entry.icon} /></Button>
      </Hint>)}
      <i className={styles.divider} aria-hidden="true" />
      {markColors.map((entry, index) => <Hint key={entry} label={colorNames[entry]} keys={String(index + 1)}>
        <button type="button" className={styles.color} aria-label={colorNames[entry]} aria-pressed={color === entry} disabled={colorOf === 'hide' || !offered.includes(entry)} onClick={() => onColor(entry)}>
          <i style={{ background: inkOf[entry] }} />
        </button>
      </Hint>)}
    </span>
    <span className={styles.group}>
      <Hint label="Save and copy" keys="mod+c"><Button variant="secondary" size="sm" disabled={isSaving} onClick={onCopy}><Icon icon={isCopied ? Tick02Icon : Copy01Icon} />{isCopied ? 'Copied' : 'Copy'}</Button></Hint>
      <Hint label="More"><Button variant="ghost" size="sm" iconOnly aria-label="More" onClick={event => onMore(event.currentTarget)}><Icon icon={MoreHorizontalIcon} /></Button></Hint>
      <Button size="sm" aria-label="Done" loading={isSaving} onClick={onDone}>Done<Kbd keys="mod+enter" platform={platform} size="sm" className={styles.doneKeys} /></Button>
    </span>
  </header>
}
