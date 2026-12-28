import { meaningOfPicture, meaningOfWords } from './meaning'
import { readText } from './text'

export interface PageReader {
  readPicture(address: string): Promise<{ vector: number[]; text: string }>
  embedText(words: string): Promise<number[]>
}

const reader: PageReader = {
  async readPicture(address) {
    const picture = await createImageBitmap(await (await fetch(address)).blob())
    try {
      return { vector: await meaningOfPicture(picture), text: await readText(picture) }
    } finally {
      picture.close()
    }
  },
  embedText: meaningOfWords
}

Object.assign(globalThis, { reader })
