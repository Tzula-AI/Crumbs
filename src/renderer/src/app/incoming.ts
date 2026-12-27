import { useEffect, useState } from 'react'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { ITEM_DRAG_TYPE } from '@/library/Tile'
import { isEditable } from '@/ui/keys'
import { problemText } from './actions'


let draggingOwnPicture = false

export function dragPictureOut(id: string) {
  draggingOwnPicture = true
  window.addEventListener('pointermove', () => { draggingOwnPicture = false }, { once: true })
  window.magpie.startDrag(id)
}

function asUrl(text: string): string | null {
  const first = text.split(/\r?\n/).find(line => line && !line.startsWith('#'))?.trim() ?? ''
  return /^https?:\/\/\S+$/i.test(first) ? first : null
}

export function useIncoming(boardId: string) {
  const [dragging, setDragging] = useState(false)
  const { toast } = useToastStack()

  useEffect(() => {
    let depth = 0
    const board = boardId || undefined
    const failed = (error: unknown) => toast({ type: 'error', title: 'Could not save that', description: problemText(error) })

    function take(data: DataTransfer) {
      const files = [...data.files]
      if (files.length) return void window.magpie.saveFiles(files, { boardId: board }).catch(failed)
      const text = data.getData('text/plain').trim()
      const url = asUrl(data.getData('text/uri-list')) ?? asUrl(text)
      if (url) return void window.magpie.save({ kind: 'url', url, boardId: board }).catch(failed)
      if (text) void window.magpie.save({ kind: 'text', text, boardId: board }).catch(failed)
    }

    const fromOutside = (event: DragEvent) => !draggingOwnPicture && !!event.dataTransfer && !event.dataTransfer.types.includes(ITEM_DRAG_TYPE)
      && event.dataTransfer.types.some(type => type === 'Files' || type === 'text/uri-list' || type === 'text/plain')

    const onEnter = (event: DragEvent) => { if (fromOutside(event)) { depth++; setDragging(true) } }
    const onLeave = (event: DragEvent) => { if (fromOutside(event) && --depth <= 0) { depth = 0; setDragging(false) } }
    const onOver = (event: DragEvent) => { if (fromOutside(event)) { event.preventDefault(); event.dataTransfer!.dropEffect = 'copy' } }
    const onDrop = (event: DragEvent) => {
      depth = 0
      setDragging(false)
      if (!fromOutside(event) || isEditable(event.target)) return
      event.preventDefault()
      take(event.dataTransfer!)
    }
    const onPaste = (event: ClipboardEvent) => {
      if (isEditable(event.target) || !event.clipboardData) return
      event.preventDefault()
      take(event.clipboardData)
    }

    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
    }
  }, [boardId, toast])

  return dragging
}
