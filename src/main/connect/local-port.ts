import type { Server } from 'node:http'

const PORTS_TRIED = 20

export async function listenNear(server: Server, wantedPort: number, mayMove: boolean): Promise<number | null> {
  for (let port = wantedPort; port < wantedPort + (mayMove ? PORTS_TRIED : 1); port++) {
    const isListening = await new Promise<boolean>((done, fail) => {
      const listening = () => {
        server.off('error', failed)
        done(true)
      }
      const failed = (error: NodeJS.ErrnoException) => {
        server.off('listening', listening)
        if (error.code === 'EADDRINUSE') done(false)
        else fail(error)
      }
      server.once('error', failed).once('listening', listening).listen(port, '127.0.0.1')
    })
    if (isListening) return port
  }
  return null
}
