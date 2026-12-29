import { durationOf } from '@shared/media-details'
import { meaningOfParts, meaningOfPicture, meaningOfWords } from './meaning'
import { meaningOfPassages, meaningOfSearch } from './passages'
import { hear, soundOfSearch } from './sound'
import { readText } from './text'

async function withPicture<T>(address: string, use: (picture: ImageBitmap) => Promise<T>): Promise<T> {
  const picture = await createImageBitmap(await (await fetch(address)).blob())
  try {
    return await use(picture)
  } finally {
    picture.close()
  }
}

const reader = {
  lookAt: (address: string) => withPicture(address, (picture) => meaningOfPicture(picture)),
  lookAtParts: (address: string) => withPicture(address, meaningOfParts),
  readWords: (address: string) => withPicture(address, readText),
  embedText: meaningOfWords,
  embedPassages: meaningOfPassages,
  embedSearch: meaningOfSearch,
  embedSound: soundOfSearch,
  hear,
  durationOf
}

Object.assign(globalThis, { reader })
