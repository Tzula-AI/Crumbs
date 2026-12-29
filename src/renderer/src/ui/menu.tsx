import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import type { IconSvgElement } from '@hugeicons/react'
import { Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import arc from '@/components/arc/dropdown-menu/dropdown-menu.module.css'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { Kbd } from '@/components/arc/kbd/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { close, show } from './menuState'
import type { Shown } from './menuState'
import styles from './menu.module.css'

interface NameRequest {
  label: string
  value?: string
  action: string
  onSubmit(name: string): void
}

interface MenuEntry {
  label: string
  onSelect?(): void
  icon?: IconSvgElement
  destructive?: boolean
  separatorBefore?: boolean
  checked?: boolean
  disabled?: boolean
  keys?: string
}

export type Anchor = { x: number; y: number } | Element
interface Place { x: number; y: number; height: number }
type Panel = (close: () => void) => ReactNode
type Content = Place & ({ entries: MenuEntry[]; panel?: undefined } | { panel: Panel; entries?: undefined })

interface Menus {
  showMenu(anchor: Anchor, entries: MenuEntry[]): void
  showPanel(anchor: Anchor, panel: Panel): void
}

const MenuContext = createContext<Menus>({ showMenu: () => undefined, showPanel: () => undefined })

export function useMenu() {
  return useContext(MenuContext).showMenu
}

export function usePanel() {
  return useContext(MenuContext).showPanel
}

export function useAskName() {
  const showPanel = usePanel()
  return useCallback((anchor: Anchor, request: NameRequest) => showPanel(anchor, close => <NamePrompt request={request} onDone={close} />), [showPanel])
}

function NamePrompt({ request, onDone }: { request: NameRequest; onDone(): void }) {
  const [name, setName] = useState(request.value ?? '')
  return <form className={styles.prompt} onSubmit={event => {
    event.preventDefault()
    if (!name.trim()) return
    onDone()
    request.onSubmit(name.trim())
  }}>
    <Input label={request.label} value={name} autoFocus autoComplete="off" onFocus={event => event.currentTarget.select()} className={styles.promptField} onChange={event => setName(event.target.value)} />
    <Button type="submit" size="sm" disabled={!name.trim()}>{request.action}</Button>
  </form>
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown<Content> | null>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const isAnyOpen = useRef(false)
  isAnyOpen.current = !!shown?.open

  const menus = useMemo<Menus>(() => {
    const placeOf = (anchor: Anchor): Place => {
      const focused = document.activeElement
      if (!focused?.closest('[role="menu"]')) returnTo.current = focused instanceof HTMLElement ? focused : null
      if (!(anchor instanceof Element)) return { ...anchor, height: 0 }
      const rect = anchor.getBoundingClientRect()
      const bar = anchor.closest('[role="toolbar"]')?.getBoundingClientRect() ?? rect
      return { x: rect.left, y: bar.top, height: bar.height }
    }
    return {
      showMenu: (anchor, entries) => { const place = placeOf(anchor); setShown(previous => show(previous, { ...place, entries })) },
      showPanel: (anchor, panel) => { const place = placeOf(anchor); setShown(previous => show(previous, { ...place, panel })) }
    }
  }, [])

  const menu = shown?.content
  const key = shown?.key ?? 0
  const onOpenChange = (open: boolean) => { if (!open) setShown(current => close(current, key)) }
  const onEscape = (event: KeyboardEvent) => { event.preventDefault(); onOpenChange(false) }
  const giveFocusBack = (event: Event) => { event.preventDefault(); if (!isAnyOpen.current && returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true }) }
  const anchor = menu && <span className={styles.anchor} style={{ left: menu.x, top: menu.y, height: menu.height }} aria-hidden="true" tabIndex={-1} />
  const offset = menu?.height ? 4 : 0

  const anyChecked = useMemo(() => !!menu?.entries?.some(entry => entry.checked !== undefined), [menu])

  return <MenuContext.Provider value={menus}>
    {children}
    {menu?.entries && <DropdownPrimitive.Root key={key} open={!!shown?.open} onOpenChange={onOpenChange}>
      <DropdownPrimitive.Trigger asChild>{anchor}</DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content className={`${arc.menu} ${styles.menu}`} align="start" sideOffset={offset} collisionPadding={12} loop onEscapeKeyDown={onEscape} onCloseAutoFocus={giveFocusBack}>
          {menu.entries.map(entry => <div key={entry.label} role="none">
            {entry.separatorBefore && <DropdownPrimitive.Separator className={arc.separator} />}
            <DropdownPrimitive.Item className={[arc.item, styles.item, entry.destructive ? arc.destructive : ''].join(' ')} data-tone={entry.destructive ? 'danger' : undefined} data-checked={entry.checked || undefined} disabled={entry.disabled}
              onSelect={() => entry.onSelect?.()}>
              {entry.icon && <span className={arc.icon} aria-hidden="true"><Icon icon={entry.icon} /></span>}
              <span className={styles.label}>{entry.label}</span>
              {entry.keys && <Kbd keys={entry.keys} platform={window.crumbs.platform === 'darwin' ? 'mac' : 'pc'} size="sm" />}
              {anyChecked && <span className={styles.check}>{entry.checked && <Icon icon={Tick02Icon} />}</span>}
            </DropdownPrimitive.Item>
          </div>)}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>}
    {menu?.panel && <Popover key={key} open={!!shown?.open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{anchor}</PopoverTrigger>
      <PopoverContent align="start" sideOffset={offset} collisionPadding={12} onEscapeKeyDown={onEscape} onCloseAutoFocus={giveFocusBack}>
        {menu.panel(() => setShown(current => close(current, key)))}
      </PopoverContent>
    </Popover>}
  </MenuContext.Provider>
}
