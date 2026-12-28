import { useEffect, useRef } from 'react'
import { ToastStack, ToastStackProvider } from '@/components/arc/toast-stack/toast-stack'
import { MenuProvider } from '@/ui/menu'
import { ChatPage } from '@/chat/ChatPage'
import { Library } from '@/library/Library'
import { ItemView } from '@/item/ItemView'
import { BoardsPage } from '@/boards/BoardsPage'
import { BoardCanvas } from '@/boards/BoardCanvas'
import { SettingsDialog } from '@/settings/SettingsDialog'
import { Setup } from '@/setup/Setup'
import { StylePage } from '@/styles/StylePage'
import { StyleReview } from '@/styles/StyleReview'
import { StylesPage } from '@/styles/StylesPage'
import { Tutorial } from '@/tutorial/Tutorial'
import { BinPage } from '@/bin/BinPage'
import { UpdateNotice } from '@/updates/UpdateNotice'
import { AppDataProvider, useAppData } from './data'
import { useIncoming } from './incoming'
import { LIBRARY_HOME, navigate, useRoute } from './route'
import { Sidebar } from './Sidebar'
import { sound } from './sound'
import { saveUnfinished } from './unsaved'
import { GlassBend } from '@/ui/GlassBend'
import styles from './App.module.css'

function useTheme() {
  const theme = useAppData().settings?.theme ?? 'system'
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme }
    apply()
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])
}

function Shell() {
  const route = useRoute()
  const { boards, settings } = useAppData()
  const search = useRef<HTMLInputElement>(null)
  const board = route.view === 'board' ? boards.find(entry => entry.id === route.boardId) : undefined
  const dragging = useIncoming(route.view === 'board' ? route.boardId : '')
  useTheme()
  useEffect(() => sound.stop(), [route.view, route.boardId, route.styleId, route.chatId])

  useEffect(() => {
    const focusSearch = () => {
      navigate({ view: 'library', boardId: '', styleId: '', item: '', settings: false })
      requestAnimationFrame(() => { search.current?.focus(); search.current?.select() })
    }
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key === 'f' || event.key === 'k') { event.preventDefault(); focusSearch() }
      if (event.key === ',') { event.preventDefault(); navigate({ settings: true }) }
    }
    window.addEventListener('keydown', onKey)
    const stopSaving = window.crumbs.onLeaving(saveUnfinished)
    const stop = window.crumbs.onNavigateRequest(async to => {
      await saveUnfinished()
      if (to.view === 'search') focusSearch()
      else if (to.view === 'settings') navigate({ settings: true })
      else if (to.view === 'item') navigate({ ...LIBRARY_HOME, item: to.id, settings: false })
    })
    return () => { window.removeEventListener('keydown', onKey); stop(); stopSaving() }
  }, [])

  const drop = dragging && <div className={styles.drop} aria-hidden="true"><p>{board ? `Drop to add to ${board.name}` : 'Drop to save'}</p></div>
  if (!settings) return null
  if (!settings.hasFinishedSetup) return <div className={styles.shell}><Setup />{drop}</div>
  if (route.tutorial) return <div className={styles.shell}><Tutorial onDone={() => navigate({ tutorial: false }, 'replace')} />{drop}</div>

  return <div className={styles.shell}>
    <Sidebar route={route} />
    <main className={styles.main} inert={!!route.item}>
      {route.view === 'library' && <Library route={route} searchRef={search} />}
      {route.view === 'chat' && <ChatPage chatId={route.chatId} />}
      {route.view === 'styles' && <StylesPage />}
      {route.view === 'style' && <StylePage key={route.styleId} styleId={route.styleId} />}
      {route.view === 'review' && <StyleReview />}
      {route.view === 'bin' && <BinPage />}
      {route.view === 'boards' && <BoardsPage />}
      {route.view === 'board' && <BoardCanvas key={route.boardId} boardId={route.boardId} />}
    </main>
    {route.item && <ItemView key="item" id={route.item} />}
    <SettingsDialog open={route.settings} />
    <UpdateNotice />
    {drop}
  </div>
}

export function App() {
  return <ToastStackProvider>
    <AppDataProvider>
      <MenuProvider><Shell /></MenuProvider>
      <ToastStack position="bottom-center" className="glass-toasts" />
      <GlassBend />
    </AppDataProvider>
  </ToastStackProvider>
}
