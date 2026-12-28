import { connect } from 'node:net'

export class Marionette {
  #socket
  #held = Buffer.alloc(0)
  #waiting = new Map()
  #count = 0

  static async open(port, tries = 300) {
    for (; ; tries--) {
      const socket = connect(port, '127.0.0.1')
      const isOpen = await new Promise((done) => {
        socket.once('connect', () => done(true))
        socket.once('error', () => done(false))
      })
      if (isOpen) return new Marionette(socket).#start()
      if (tries <= 0) throw new Error('Firefox did not open its test port.')
      await new Promise((done) => setTimeout(done, 100))
    }
  }

  constructor(socket) {
    this.#socket = socket
    socket.on('data', (bytes) => this.#read(bytes))
    socket.on('error', () => {})
    socket.on('close', () => {
      for (const { fail } of this.#waiting.values()) fail(new Error('Firefox closed.'))
    })
  }

  async #start() {
    await this.ask('WebDriver:NewSession', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } })
    await this.ask('WebDriver:SetTimeouts', { script: 60_000 })
    return this
  }

  ask(name, value = {}) {
    const id = ++this.#count
    const body = JSON.stringify([0, id, name, value])
    this.#socket.write(`${Buffer.byteLength(body)}:${body}`)
    return new Promise((done, fail) => this.#waiting.set(id, { done, fail }))
  }

  async inPage(run, ...args) {
    await this.ask('Marionette:SetContext', { value: 'content' })
    return this.#run(`const [...args] = arguments; const done = args.pop(); Promise.resolve((${run})(...args)).then((value) => done({ value }), (error) => done({ error: String(error) }))`, args)
  }

  async inBrowser(run, ...args) {
    await this.ask('Marionette:SetContext', { value: 'chrome' })
    return this.#run(`const [...args] = arguments; const done = args.pop(); Promise.resolve((${run})(...args)).then((value) => done({ value }), (error) => done({ error: String(error) + (error?.stack ?? '') }))`, args)
  }

  async goTo(url) {
    await this.ask('Marionette:SetContext', { value: 'content' })
    await this.ask('WebDriver:Navigate', { url })
  }

  async #run(script, args) {
    const { value } = await this.ask('WebDriver:ExecuteAsyncScript', { script, args, sandbox: null })
    if (value.error) throw new Error(value.error)
    return value.value
  }

  #read(bytes) {
    this.#held = Buffer.concat([this.#held, bytes])
    for (;;) {
      const colon = this.#held.indexOf(':')
      if (colon < 0) return
      const length = Number(this.#held.toString('latin1', 0, colon))
      if (this.#held.length < colon + 1 + length) return
      const message = JSON.parse(this.#held.toString('utf8', colon + 1, colon + 1 + length))
      this.#held = this.#held.subarray(colon + 1 + length)
      if (!Array.isArray(message)) continue
      const [, id, error, result] = message
      const waiting = this.#waiting.get(id)
      this.#waiting.delete(id)
      if (error) waiting?.fail(new Error(`${error.error}: ${error.message}`))
      else waiting?.done(result)
    }
  }
}
