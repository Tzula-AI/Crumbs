import { icon, make, type IconName } from './make'
import { askBackground, plainMessage } from './messages'
import { EVERY_PAGE } from './safari'

interface Status {
  state: 'missing' | 'off' | 'closed' | 'ready'
  canReadPages: boolean
}

const main = document.querySelector('main')!
const CHECK_EVERY_MS = 400

function ask(words: string, action?: { label: string; run(): void }): void {
  const button = action && make('button', { class: 'primary' }, action.label)
  button?.addEventListener('click', action!.run)
  main.replaceChildren(make('div', { class: 'ask', role: 'alert' }, make('p', {}, words), ...(button ? [button] : [])))
}

function item(name: IconName, label: string, run: (say: (words: string) => void) => void): HTMLElement {
  const text = make('span', {}, label)
  const button = make('button', { class: 'item', role: 'menuitem' }, icon(name, 20), text)
  button.addEventListener('click', () => run((words) => (text.textContent = words)))
  return button
}

function savePage(say: (words: string) => void): void {
  say('Saving this page…')
  askBackground<{ message: string }>('save-page').then(({ message }) => say(message || 'Saved'), (error) => ask(plainMessage(error)))
}

function recordArea(): void {
  askBackground('choose-area').then(() => window.close(), (error) => ask(plainMessage(error)))
}

function showMenu({ canReadPages }: Status): void {
  const allow = () => void chrome.permissions.request(EVERY_PAGE).then((isAllowed) => isAllowed && void show())
  main.replaceChildren(make('div', { class: 'menu', role: 'menu', 'aria-label': 'Crumbs' },
    item('page', 'Save this page', savePage),
    item('record', 'Record an area', recordArea),
    ...(canReadPages ? [] : [item('eye', 'Show Crumbs on pages', allow)])))
}

async function openCrumbs(): Promise<void> {
  await askBackground('open-app')
  ask('Opening Crumbs…')
  for (;;) {
    await new Promise((done) => setTimeout(done, CHECK_EVERY_MS))
    const status = await askBackground<Status>('status')
    if (status.state === 'ready') return showMenu(status)
  }
}

async function show(): Promise<void> {
  const status = await askBackground<Status>('status')
  switch (status.state) {
    case 'ready': return showMenu(status)
    case 'closed': return ask('Crumbs is not open.', { label: 'Open Crumbs', run: () => void openCrumbs() })
    default: return ask('Open Crumbs and turn on the browser extension, under Settings.')
  }
}

void show().catch((error) => ask(plainMessage(error)))
