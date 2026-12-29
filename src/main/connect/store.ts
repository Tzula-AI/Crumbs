import { readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'

export interface Connections {
  isExtensionOn: boolean
  isHttpOn: boolean
  httpPort: number
  tokenHash: string
  safariPort: number
  safariSecret: string
}

const DEFAULT_PORT = 47620
const DEFAULT_SAFARI_PORT = 47660
const portOr = (port: number | undefined, other: number) => (Number.isInteger(port) && port! > 1023 && port! < 65536 ? port! : other)

export class ConnectStore {
  private kept: Connections
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {
    let found: Partial<Connections> = {}
    try {
      found = (JSON.parse(readFileSync(file, 'utf8')) as Partial<Connections> | null) ?? {}
    } catch {
      found = {}
    }
    const { isExtensionOn, isHttpOn, httpPort, tokenHash, safariPort, safariSecret } = found
    this.kept = {
      isExtensionOn: isExtensionOn === true,
      isHttpOn: isHttpOn === true,
      httpPort: portOr(httpPort, DEFAULT_PORT),
      tokenHash: typeof tokenHash === 'string' ? tokenHash : '',
      safariPort: portOr(safariPort, DEFAULT_SAFARI_PORT),
      safariSecret: typeof safariSecret === 'string' ? safariSecret : ''
    }
  }

  get current(): Readonly<Connections> {
    return this.kept
  }

  change(patch: Partial<Connections>): Promise<void> {
    this.kept = { ...this.kept, ...patch }
    const text = JSON.stringify(this.kept)
    const write = this.writing.then(async () => {
      await writeFile(`${this.file}.new`, text, { mode: 0o600 })
      await rename(`${this.file}.new`, this.file)
    })
    this.writing = write.catch(() => {})
    return write
  }
}
