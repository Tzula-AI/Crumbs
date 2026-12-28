import { useEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { AlertCircle, Check } from 'lucide-react'
import { readDropped } from './dropped'
import { CrumbsMark } from './mark'

const DRAG_THRESHOLD = 4
const RESULT_MS = 1100
const { capture, saveFiles } = window.crumbs

type Face = 'mark' | 'saved' | 'failed'

const ORB = { x: 14, y: 14, width: 44, height: 44, radius: 22 }

export function CaptureButton() {
  const [face, setFace] = useState<Face>('mark')
  const [hovering, setHovering] = useState(false)
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  useEffect(() => {
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => capture.setGlass([ORB])) })
    return () => cancelAnimationFrame(frame)
  }, [])

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    press.current = { x: event.screenX, y: event.screenY, moved: false }
  }
  const move = (event: PointerEvent) => {
    const from = press.current
    if (!from) return
    const dx = event.screenX - from.x
    const dy = event.screenY - from.y
    if (!from.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    press.current = { x: event.screenX, y: event.screenY, moved: true }
    capture.button.moveBy(dx, dy)
  }
  const up = () => {
    const from = press.current
    press.current = null
    if (!from) return
    if (from.moved) capture.button.finishMoving()
    else capture.open()
  }
  const drop = async (event: DragEvent) => {
    event.preventDefault()
    setHovering(false)
    try {
      const { files, inputs } = await readDropped(event.dataTransfer)
      if (!files.length && !inputs.length) throw new Error('There is nothing here to save.')
      await Promise.all([files.length && saveFiles(files), inputs.length && capture.button.save(inputs)])
      setFace('saved')
    } catch (error) {
      if (error instanceof Error) capture.showProblem(error.message)
      setFace('failed')
    }
    setTimeout(() => setFace('mark'), RESULT_MS)
  }

  return (
    <motion.button
      className="orb"
      aria-label="Save something"
      data-receiving={hovering || undefined}
      whileHover={{ scale: 1.08 }}
      whileTap={{ scale: 0.94 }}
      animate={{ scale: hovering ? 1.22 : 1 }}
      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (press.current = null)}
      onContextMenu={(event) => {
        event.preventDefault()
        capture.button.openMenu()
      }}
      onDragEnter={(event) => {
        event.preventDefault()
        if (!hovering) capture.button.dragEntered()
        setHovering(true)
      }}
      onDragLeave={() => setHovering(false)}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={drop}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={face}
          className="face"
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.4, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 600, damping: 30 }}
        >
          {face === 'mark' ? <CrumbsMark size={24} /> : face === 'saved' ? <Check size={20} strokeWidth={2.25} /> : <AlertCircle size={20} strokeWidth={2} />}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  )
}
