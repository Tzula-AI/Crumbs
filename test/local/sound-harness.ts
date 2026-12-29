import { samplesOf, sliceOf } from '../../src/main/local/page/decode'
import { durationOf } from '../../src/shared/media-details'

const rate = 16_000

Object.assign(window, {
  sounds: {
    durationOf,
    async pitchAt(address: string, from: number, seconds: number, total: number) {
      const samples = await samplesOf(await sliceOf(address, from, seconds, total), seconds, rate)
      const middle = samples.subarray(samples.length * 0.25, samples.length * 0.75)
      const turns = middle.reduce((count, value, at) => count + (at && value >= 0 !== middle[at - 1] >= 0 ? 1 : 0), 0)
      return { seconds: samples.length / rate, pitch: middle.length ? (turns * rate) / middle.length / 2 : 0 }
    }
  }
})
