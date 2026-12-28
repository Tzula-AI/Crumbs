import { useState } from 'react'
import type { Style } from '@shared/types'
import { MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { useAppData } from '@/app/data'
import { LIBRARY_HOME, navigate, styleRoute } from '@/app/route'
import page from '@/boards/BoardsPage.module.css'
import { useMenu } from '@/ui/menu'
import { useDeleteStyle } from './styleActions'

function StyleCard({ style }: { style: Style }) {
  const showMenu = useMenu()
  const deleteStyle = useDeleteStyle()
  const [renaming, setRenaming] = useState(false)
  const menu = (anchor: Element | { x: number; y: number }) => showMenu(anchor, [
    { label: 'Rename', onSelect: () => setRenaming(true) },
    { label: 'Delete style', destructive: true, onSelect: () => void deleteStyle(style, false) }
  ])

  return <div className={page.card} onContextMenu={event => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }) }}>
    <button type="button" className={page.open} aria-label={style.name} onClick={() => navigate(styleRoute(style.id))}>
      <span className={page.cover} data-count={Math.min(3, style.covers.length)}>
        {style.covers.slice(0, 3).map((cover, index) => <img key={index} src={cover} alt="" draggable={false} />)}
      </span>
      {!renaming && <span className={page.name}>{style.name}</span>}
    </button>
    {renaming && <input className={page.rename} defaultValue={style.name} aria-label="Style name" autoFocus onFocus={event => event.currentTarget.select()}
      onBlur={event => { const name = event.currentTarget.value.trim(); setRenaming(false); if (name && name !== style.name) void window.crumbs.updateStyle(style.id, { name }) }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = style.name; event.currentTarget.blur() } }} />}
    <button type="button" className={page.more} aria-label={`More for ${style.name}`} onClick={event => menu(event.currentTarget)}><Icon icon={MoreHorizontalIcon} /></button>
  </div>
}

export function StylesPage() {
  const { styles } = useAppData()
  return <>
    <header className={page.bar} data-drag><h1>Styles</h1></header>
    <ScrollArea className={page.scroll} viewportClassName={page.viewport} fade={0}>
      {styles.length
        ? <div className={page.grid}>{styles.map(style => <StyleCard key={style.id} style={style} />)}</div>
        : <EmptyState className={page.none} title="No styles yet" description="A style is a look you keep saving. Select things in your library and choose Add to style."
          action={<Button variant="secondary" onClick={() => navigate(LIBRARY_HOME)}>Open library</Button>} />}
    </ScrollArea>
  </>
}
