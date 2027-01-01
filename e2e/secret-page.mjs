import { createServer } from 'node:http'

export const drawSecretPage = async (more) => {
  const canvas = new OffscreenCanvas(900, 600)
  const pen = canvas.getContext('2d')
  pen.fillStyle = '#f6f7f9'
  pen.fillRect(0, 0, 900, 600)
  pen.fillStyle = '#27303a'
  for (let row = 0; row < 5; row++) pen.fillRect(60, 60 + row * 40, 400 + row * 30, 14)
  pen.fillStyle = '#ff00ff'
  pen.fillRect(300, 330, 330, 150)
  pen.fillStyle = '#ffffff'
  pen.font = '700 44px sans-serif'
  pen.fillText('ZEBRAFISH', 330, 420)
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: more.type ?? 'image/png' })).arrayBuffer())
  if (more.addTo) return window.crumbs.addPages(more.addTo, [bytes])
  return window.crumbs.save({ kind: more.component ? 'component' : 'image', bytes, component: more.component, title: more.title, pageUrl: more.pageUrl, isPrivate: more.isPrivate })
}

export const findSecretColour = async (from) => {
  const bitmap = await createImageBitmap(typeof from === 'string' ? await (await fetch(from)).blob() : new Blob([new Uint8Array(from)]))
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
  pen.drawImage(bitmap, 0, 0)
  const { data } = pen.getImageData(0, 0, bitmap.width, bitmap.height)
  for (let at = 0; at < data.length; at += 4) if (data[at] - data[at + 1] > 60 && data[at + 2] - data[at + 1] > 60) return true
  return false
}

export const serveAi = ({ showsSecret, asked, answer }) => createServer(async (request, response) => {
  const pieces = []
  for await (const piece of request) pieces.push(piece)
  const text = Buffer.concat(pieces).toString()
  const pictures = [...text.matchAll(/data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)/g)].map(([, data]) => Buffer.from(data, 'base64'))
  const seen = []
  for (const picture of pictures) seen.push(await showsSecret(picture).catch(() => false))
  asked.push({ path: request.url, words: text.replace(/base64,[A-Za-z0-9+/=]+/g, ''), showsSecret: seen.some(Boolean) })
  await answer()
  const json = (body) => response.setHeader('content-type', 'application/json').end(JSON.stringify(body))
  if (request.url.endsWith('/embeddings')) return json({ data: [{ embedding: [1, 0, 0] }] })
  if (!text.includes('"stream":true')) {
    const told = seen.some(Boolean)
      ? { title: 'Zebrafish invoice', summary: 'A zebrafish on a magenta field.', tags: ['zebrafish', 'magenta'], readable_text: 'ZEBRAFISH 4200' }
      : { title: 'Order page', summary: 'A page of orders.', tags: ['orders'], readable_text: 'Orders' }
    return json({ choices: [{ message: { content: JSON.stringify(told) } }] })
  }
  response.setHeader('content-type', 'text/event-stream')
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: seen.some(Boolean) ? 'It says zebrafish.' : 'It is a page of orders.' } }] })}\n\n`)
  response.end('data: [DONE]\n\n')
})
