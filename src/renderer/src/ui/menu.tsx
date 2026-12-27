import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import type { IconSvgElement } from '@hugeicons/react'
import { Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import arc from '@/components/arc/dropdown-menu/dropdown-menu.module.css'
import styles from './menu.module.css'

export interface MenuEntry {
  label: string
  onSelect(): void
  icon?: IconSvgElement
  destructive?: boolean
  separatorBefore?: boolean
  checked?: boolean
  disabled?: boolean
}

type Anchor = { x: number; y: number } | Element

const MenuContext = createContext<(anchor: Anchor, entries: MenuEntry[]) => void>(() => undefined)

export function useMenu() {
  return useContext(MenuContext)
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[]; key: number } | null>(null)
  const [open, setOpen] = useState(false)
  const returnTo = useRef<HTMLElement | null>(null)

  const show = useCallback((anchor: Anchor, entries: MenuEntry[]) => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rect = anchor instanceof Element ? anchor.getBoundingClientRect() : null
    setMenu(previous => ({ x: rect ? rect.left : (anchor as { x: number }).x, y: rect ? rect.bottom + 4 : (anchor as { y: number }).y, entries, key: (previous?.key ?? 0) + 1 }))
    setOpen(true)
  }, [])

  const anyChecked = useMemo(() => !!menu?.entries.some(entry => entry.checked !== undefined), [menu])

  return <MenuContext.Provider value={show}>
    {children}
    {menu && <DropdownPrimitive.Root key={menu.key} open={open} onOpenChange={setOpen}>
      <DropdownPrimitive.Trigger asChild><span className={styles.anchor} style={{ left: menu.x, top: menu.y }} aria-hidden="true" tabIndex={-1} /></DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content className={`${arc.menu} ${styles.menu}`} align="start" sideOffset={0} collisionPadding={12} loop
          onCloseAutoFocus={event => { event.preventDefault(); if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true }) }}>
          {menu.entries.map(entry => <div key={entry.label} role="none">
            {entry.separatorBefore && <DropdownPrimitive.Separator className={arc.separator} />}
            <DropdownPrimitive.Item className={[arc.item, styles.item, entry.destructive ? arc.destructive : ''].join(' ')} data-tone={entry.destructive ? 'danger' : undefined} data-checked={entry.checked || undefined} disabled={entry.disabled} onSelect={entry.onSelect}>
              {entry.icon && <span className={arc.icon} aria-hidden="true"><Icon icon={entry.icon} /></span>}
              <span className={styles.label}>{entry.label}</span>
              {anyChecked && <span className={styles.check}>{entry.checked && <Icon icon={Tick02Icon} />}</span>}
            </DropdownPrimitive.Item>
          </div>)}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>}
  </MenuContext.Provider>
}
