import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { MotionConfig, motion, type Transition } from 'motion/react'
import { Check, Ellipsis, House, Scan, X } from 'lucide-react'
import type { CaptureOpening, PlayingSong, Shot } from '@shared/types'

const { capture } = window.crumbs
const PANEL = { width: 480, height: 264 }
const FIELD_WIDTH = 252
const spring: Transition = { type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }

type Stage = 'idle' | 'open' | 'saved'

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'This could not be saved.')

export function CapturePanel() {
  const [stage, setStage] = useState<Stage>('idle')
  const [opening, setOpening] = useState(0)
  const [origin, setOrigin] = useState({ x: 0, y: 0 })
  const [shot, setShot] = useState<Shot>({ previewDataUrl: '', error: null })
  const [keepsShot, setKeepsShot] = useState(true)
  const [song, setSong] = useState<PlayingSong | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)

  const close = () => {
    setStage('idle')
    capture.close()
  }

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [])

  useEffect(() => {
    const stopOpen = capture.onOpen((next: CaptureOpening) => {
      setShot(next.shot)
      setKeepsShot(next.shot.previewDataUrl !== '')
      setError('')
      if (next.isNewSession) {
        setOrigin({ x: next.buttonCenter.x - PANEL.width / 2, y: next.buttonCenter.y - PANEL.height / 2 })
        setNote('')
        setSong(null)
        setOpening((count) => count + 1)
        void capture.playingSong().then(setSong)
      }
      setStage('open')
      setBusy(false)
      requestAnimationFrame(() => field.current?.focus())
    })
    const stopSaved = capture.onSaved(() => setStage('saved'))
    const onHidden = () => {
      if (document.visibilityState === 'hidden') field.current?.blur()
    }
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      stopOpen()
      stopSaved()
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [])


  const save = async (use: 'shot' | 'song' | 'note') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await capture.submit({ note, use })
    } catch (reason) {
      setError(errorText(reason))
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save(keepsShot ? 'shot' : 'note')
  }

  if (stage === 'idle') return null
  const saved = stage === 'saved'

  return (
    <MotionConfig reducedMotion="user">
      <div className="panel" key={opening}>
        <Satellite x={-(FIELD_WIDTH / 2 + 34)} y={0} label="More" hidden={saved} onClick={() => capture.openMenu()}>
          <Ellipsis size={18} strokeWidth={1.75} />
        </Satellite>
        <Satellite x={0} y={-66} label="Choose an area" hidden={saved} onClick={() => capture.retakeAsArea()}>
          <Scan size={18} strokeWidth={1.75} />
        </Satellite>
        {song && (
          <Satellite x={54} y={-66} label={`Save ${song.title} by ${song.artist}`} hidden={saved} onClick={() => void save('song')}>
            {song.artworkUrl ? <img className="artwork" src={song.artworkUrl} alt="" /> : <span className="song-letter">{song.title[0]}</span>}
          </Satellite>
        )}
        <Satellite x={0} y={66} label="Open Crumbs" hidden={saved} onClick={() => capture.openLibrary()}>
          <House size={18} strokeWidth={1.75} />
        </Satellite>
        <Satellite x={FIELD_WIDTH / 2 + 34} y={0} label="Close" hidden={saved} onClick={close}>
          <X size={18} strokeWidth={1.75} />
        </Satellite>

        <motion.form
          className="field"
          onSubmit={submit}
          initial={{ x: origin.x, y: origin.y, width: 44 }}
          animate={saved ? { x: origin.x, y: origin.y, width: 44 } : { x: 0, y: 0, width: FIELD_WIDTH }}
          transition={saved ? { ...spring, x: { ...spring, delay: 0.34 }, y: { ...spring, delay: 0.34 } } : spring}
        >
          {saved ? (
            <motion.span className="tick" role="status" aria-label="Saved" initial={{ scale: 0.3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}>
              <Check size={20} strokeWidth={2.25} />
            </motion.span>
          ) : (
            <motion.div className="inside" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.06, duration: 0.14 }}>
              {keepsShot && (
                <button type="button" className="shot" aria-label="Remove picture" title="Remove picture" onClick={() => setKeepsShot(false)}>
                  <img src={shot.previewDataUrl} alt="" />
                  <X size={14} strokeWidth={2.25} />
                </button>
              )}
              <input
                ref={field}
                value={note}
                maxLength={4000}
                aria-label="Note"
                aria-invalid={error !== ''}
                placeholder={keepsShot ? 'Add a note' : 'Write a note or paste a link'}
                onChange={(event) => setNote(event.target.value)}
              />
            </motion.div>
          )}
        </motion.form>

        {!saved && (error || shot.error) && (
          <p className="problem" role="alert">
            {error || (shot.error === 'permission' ? 'Crumbs can’t see your screen.' : 'The screenshot didn’t work.')}
            {!error && shot.error === 'permission' && (
              <button type="button" onClick={() => void window.crumbs.openScreenPermissionSettings()}>Allow access</button>
            )}
          </p>
        )}
      </div>
    </MotionConfig>
  )
}

function Satellite({ x, y, label, hidden, onClick, children }: { x: number; y: number; label: string; hidden: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      className="satellite"
      aria-label={label}
      title={label}
      disabled={hidden}
      initial={{ x: x * 0.35, y: y * 0.35, scale: 0.4, opacity: 0 }}
      animate={hidden ? { x: x * 0.35, y: y * 0.35, scale: 0.4, opacity: 0 } : { x, y, scale: 1, opacity: 1 }}
      whileHover={{ scale: 1.07 }}
      whileTap={{ scale: 0.93 }}
      transition={spring}
      onClick={onClick}
    >
      {children}
    </motion.button>
  )
}
