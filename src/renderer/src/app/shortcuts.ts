type Platform = 'darwin' | 'linux' | 'win32'

const FROM_ELECTRON: Record<string, string> = {
  commandorcontrol: 'mod', cmdorctrl: 'mod', alt: 'alt', option: 'alt', altgr: 'alt', shift: 'shift',
  return: 'enter', enter: 'enter', esc: 'escape', escape: 'escape', plus: '=', space: 'space', up: 'up', down: 'down', left: 'left', right: 'right',
  backspace: 'backspace', delete: 'delete', tab: 'tab', home: 'home', end: 'end', pageup: 'pageup', pagedown: 'pagedown'
}

const TO_ELECTRON: Record<string, string> = {
  alt: 'Alt', shift: 'Shift', enter: 'Return', escape: 'Escape', space: 'Space', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  backspace: 'Backspace', delete: 'Delete', tab: 'Tab', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', '=': 'Plus'
}

export function acceleratorToShortcut(accelerator: string, platform: Platform): string {
  const mac = platform === 'darwin'
  return accelerator.split('+').filter(Boolean).map(part => {
    const key = part.toLowerCase()
    if (key === 'command' || key === 'cmd' || key === 'meta' || key === 'super') return mac ? 'mod' : 'meta'
    if (key === 'control' || key === 'ctrl') return mac ? 'ctrl' : 'mod'
    return FROM_ELECTRON[key] ?? key
  }).join('+')
}

export function shortcutToAccelerator(shortcut: string, platform: Platform): string {
  const mac = platform === 'darwin'
  return shortcut.split('+').filter(Boolean).map(part => {
    if (part === 'mod') return mac ? 'Command' : 'Control'
    if (part === 'ctrl') return 'Control'
    if (part === 'meta') return mac ? 'Command' : 'Super'
    return TO_ELECTRON[part] ?? (part.length === 1 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1))
  }).join('+')
}
