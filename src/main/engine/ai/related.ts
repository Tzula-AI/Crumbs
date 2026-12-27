import type { AiClient } from './client'
import { parseJsonObject } from './json'

const maxRelatedWords = 12

const instructions = `A person searches a library of things they saved: pictures, designs, photos, music, web pages and notes. Each item has a title, a short description and tags.

Give words that would appear on the items they are looking for, but that they did not type: synonyms, specific kinds, and typical objects, places, styles or moods. Mix in the plain nouns a short description of such an item would use.
Prefer single words. Do not repeat the search with small changes.
Every word must point clearly to the same thing on its own. Leave out broad words that fit many unrelated items, such as "modern", "color", "photo", "object" or "style".
Give at most ${maxRelatedWords}, best first, each one or two words, lower-case, in English and in the language of the search if it is another one.

Reply with one JSON object and nothing else: {"words": ["..."]}`

export async function relatedWords(client: AiClient, text: string): Promise<string[]> {
  const content = JSON.stringify({ search: text })
  const words = parseJsonObject(await client.chat({ system: instructions, content, maxAnswerTokens: 300 }))?.words
  if (!Array.isArray(words)) throw new Error('The AI answer could not be read. Try again.')
  return words.filter((word) => typeof word === 'string').slice(0, maxRelatedWords)
}
