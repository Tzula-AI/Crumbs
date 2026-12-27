import type { AiClient } from './client'
import { noPictures } from './failure'

const redSquarePng =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsItw/dMZxQi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywLQTQDx3uY1cQAAAABJRU5ErkJggg=='

export async function checkConnection(client: AiClient): Promise<void> {
  const { model, embedModel } = client.settings
  const reply = await client.chat({
    system: 'Answer with one English word.',
    content: [
      { type: 'image_url', image_url: { url: `data:image/png;base64,${redSquarePng}` } },
      { type: 'text', text: 'Which color fills this picture?' }
    ],
    maxAnswerTokens: 50
  })
  if (!/\b(red|crimson|scarlet)\b/i.test(reply)) throw new Error(noPictures(model))
  if (embedModel) await client.embed('ok')
}
