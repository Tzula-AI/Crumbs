import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@/components/arc/foundation.css'
import './capture.css'
import { CaptureButton } from './button'
import { CapturePanel } from './panel'

const dark = matchMedia('(prefers-color-scheme: dark)')
const applyTheme = () => (document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light')
applyTheme()
dark.addEventListener('change', applyTheme)

createRoot(document.getElementById('root')!).render(location.hash === '#button' ? <CaptureButton /> : <CapturePanel />)
