import type { ToastStackApi } from '@/components/arc/toast-stack/toast-stack'

const NOTICE = 'moved-to-bin'

export function tellBinned({ toast, update, dismiss }: ToastStackApi, id: string, title: string): void {
  if (document.hasFocus()) return void toast({ id: NOTICE, title })
  toast({ id: NOTICE, title, duration: Infinity })
  const isBack = () => {
    stop()
    update(NOTICE, { title })
  }
  const stopListening = window.crumbs.onLibraryChange(() => void window.crumbs.get(id).then(item => {
    if (!item) return
    stop()
    dismiss(NOTICE)
  }))
  const stop = () => {
    window.removeEventListener('focus', isBack)
    stopListening()
  }
  window.addEventListener('focus', isBack)
}
