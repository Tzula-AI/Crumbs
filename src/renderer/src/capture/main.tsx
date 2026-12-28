import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@/components/arc/foundation.css'
import '@/ui/glass.css'
import './capture.css'
import { GlassBend } from '@/ui/GlassBend'
import { reportGlass } from './glassAreas'
import { CaptureButton } from './button'
import { Dock } from './dock'
import { Overlay } from './overlay'

const dark = matchMedia('(prefers-color-scheme: dark)')
const root = document.documentElement
const applyTheme = () => (root.dataset.theme = dark.matches ? 'dark' : 'light')
root.dataset.accent = 'neutral'
applyTheme()
dark.addEventListener('change', applyTheme)

const surfaces: Record<string, () => React.ReactNode> = { '#button': CaptureButton, '#overlay': Overlay, '#dock': Dock }
const Surface = surfaces[location.hash]
flushSync(() => createRoot(document.getElementById('root')!).render(<><Surface /><GlassBend /></>))
if (Surface !== CaptureButton) reportGlass()
