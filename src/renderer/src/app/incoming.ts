import { useEffect, useState } from 'react'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { readDropped } from '@/capture/dropped'
import { ITEM_DRAG_TYPE } from '@/library/Tile'
import { isEditable } from '@/ui/keys'
import { SECRET_COPY } from '@shared/copied'
import { problemText } from './actions'
import type { Route } from './route'
import { saveFilesIn, saveIn } from './saving'

let draggingOwnPicture = false

export function dragPictureOut(id: string, page: number) {
  draggingOwnPicture = true
  window.addEventListener('pointermove', () => { draggingOwnPicture = false }, { once: true })
  window.crumbs.startDrag(id, page)
}

export function useIncoming({ boardId, styleId, markup }: Route) {
  const [dragging, setDragging] = useState(false)
  const { toast } = useToastStack()

  useEffect(() => {
    if (markup) return
    let depth = 0
    const place = { boardId, styleId }

    async function take(data: DataTransfer, isPasted: boolean) {
      try {
        const { files, inputs } = await readDropped(data)
        if (isPasted && await window.crumbs.isCopySecret()) throw new Error(SECRET_COPY)
        await saveFilesIn(place, files)
        for (const input of inputs) await saveIn(place, input)
      } catch (error) {
        toast({ type: 'error', title: problemText(error) || 'Could not save that' })
      }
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
      void take(event.dataTransfer!, false)
    }
    const onPaste = (event: ClipboardEvent) => {
      if (isEditable(event.target) || !event.clipboardData) return
      event.preventDefault()
      void take(event.clipboardData, true)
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
  }, [boardId, styleId, markup, toast])

  return dragging
}
