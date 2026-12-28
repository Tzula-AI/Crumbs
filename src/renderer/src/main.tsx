import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/geist'
import '@/components/arc/foundation.css'
import './app/global.css'
import './ui/glass.css'
import { App } from './app/App'

if (import.meta.env.DEV && !window.crumbs) await import('./dev/fake')

const root = document.documentElement
root.dataset.platform = window.crumbs.platform
root.dataset.accent = 'neutral'

createRoot(document.getElementById('root')!).render(<App />)
