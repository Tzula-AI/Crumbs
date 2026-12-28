import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import type { IconSvgElement } from '@hugeicons/react'
import { Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import arc from '@/components/arc/dropdown-menu/dropdown-menu.module.css'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { close, show } from './menuState'
import type { Shown } from './menuState'
import styles from './menu.module.css'

export interface NameRequest {
  label: string
  action: string
  onSubmit(name: string): void
}

export interface MenuEntry {
  label: string
  onSelect?(): void
  askName?: NameRequest
  icon?: IconSvgElement
  destructive?: boolean
  separatorBefore?: boolean
  checked?: boolean
  disabled?: boolean
}

type Anchor = { x: number; y: number } | Element
interface Place { x: number; y: number; height: number }
type Content = Place & ({ entries: MenuEntry[]; asking?: undefined } | { asking: NameRequest; entries?: undefined })

const MenuContext = createContext<(anchor: Anchor, entries: MenuEntry[]) => void>(() => undefined)

export function useMenu() {
  return useContext(MenuContext)
}

function NamePrompt({ request, onDone }: { request: NameRequest; onDone(): void }) {
  const [name, setName] = useState('')
  return <form className={styles.prompt} onSubmit={event => {
    event.preventDefault()
    if (!name.trim()) return
    onDone()
    request.onSubmit(name.trim())
  }}>
    <Input label={request.label} value={name} autoFocus autoComplete="off" className={styles.promptField} onChange={event => setName(event.target.value)} />
    <Button type="submit" size="sm" disabled={!name.trim()}>{request.action}</Button>
  </form>
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown<Content> | null>(null)
  const returnTo = useRef<HTMLElement | null>(null)

  const showMenu = useCallback((anchor: Anchor, entries: MenuEntry[]) => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rect = anchor instanceof Element ? anchor.getBoundingClientRect() : null
    const bar = anchor instanceof Element ? anchor.closest('[role="toolbar"]')?.getBoundingClientRect() : undefined
    const place = rect ? { x: rect.left, y: (bar ?? rect).top, height: (bar ?? rect).height } : { ...(anchor as { x: number; y: number }), height: 0 }
    setShown(previous => show(previous, { ...place, entries }))
  }, [])

  const menu = shown?.content
  const key = shown?.key ?? 0
  const onOpenChange = (open: boolean) => { if (!open) setShown(current => close(current, key)) }
  const giveFocusBack = (event: Event) => { event.preventDefault(); if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true }) }
  const anchor = menu && <span className={styles.anchor} style={{ left: menu.x, top: menu.y, height: menu.height }} aria-hidden="true" tabIndex={-1} />
  const offset = menu?.height ? 4 : 0

  const anyChecked = useMemo(() => !!menu?.entries?.some(entry => entry.checked !== undefined), [menu])

  return <MenuContext.Provider value={showMenu}>
    {children}
    {menu?.entries && <DropdownPrimitive.Root key={key} open={!!shown?.open} onOpenChange={onOpenChange}>
      <DropdownPrimitive.Trigger asChild>{anchor}</DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content className={`${arc.menu} ${styles.menu}`} align="start" sideOffset={offset} collisionPadding={12} loop onCloseAutoFocus={giveFocusBack}>
          {menu.entries.map(entry => <div key={entry.label} role="none">
            {entry.separatorBefore && <DropdownPrimitive.Separator className={arc.separator} />}
            <DropdownPrimitive.Item className={[arc.item, styles.item, entry.destructive ? arc.destructive : ''].join(' ')} data-tone={entry.destructive ? 'danger' : undefined} data-checked={entry.checked || undefined} disabled={entry.disabled}
              onSelect={() => {
                const asking = entry.askName
                if (asking) setShown(previous => show(previous, { x: menu.x, y: menu.y, height: menu.height, asking }))
                else entry.onSelect?.()
              }}>
              {entry.icon && <span className={arc.icon} aria-hidden="true"><Icon icon={entry.icon} /></span>}
              <span className={styles.label}>{entry.label}</span>
              {anyChecked && <span className={styles.check}>{entry.checked && <Icon icon={Tick02Icon} />}</span>}
            </DropdownPrimitive.Item>
          </div>)}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>}
    {menu?.asking && <Popover key={key} open={!!shown?.open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{anchor}</PopoverTrigger>
      <PopoverContent align="start" sideOffset={offset} collisionPadding={12} onCloseAutoFocus={giveFocusBack}>
        <NamePrompt request={menu.asking} onDone={() => setShown(current => close(current, key))} />
      </PopoverContent>
    </Popover>}
  </MenuContext.Provider>
}
