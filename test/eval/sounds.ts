import { createHash } from 'node:crypto'
import { soundWindow } from '../../src/main/engine/indexing/sound'
import { halves, type Corpus, type EvalQuery, type Piece } from './corpus'
import type { Outputs, SoundOutput } from './library'

export interface EvalSound {
  id: string
  file: string
  address: string
  labels: string[]
  sha256: string
  licence: string
  language?: string
  sentence?: string
}

const heardAs: Record<string, readonly string[]> = {
  'Rain': ['rain falling', 'rain on a window'],
  'Thunder': ['thunder rumbling', 'a storm'],
  'Waves_and_surf': ['ocean waves', 'the sea at the beach'],
  'Wind': ['wind blowing', 'howling wind'],
  'Stream': ['a small river', 'babbling brook'],
  'Crackle': ['crackling campfire', 'fireplace'],
  'Chirp_and_tweet': ['birds singing', 'bird song in the morning'],
  'Bark': ['dog barking', 'a barking puppy'],
  'Meow': ['cat meowing', 'a kitten crying'],
  'Frog': ['frogs croaking', 'frog in a pond'],
  'Cricket': ['crickets at night', 'insects chirping in summer'],
  'Piano': ['piano melody', 'someone playing the piano'],
  'Acoustic_guitar': ['acoustic guitar strumming', 'fingerpicked guitar'],
  'Electric_guitar': ['electric guitar riff', 'distorted guitar'],
  'Bass_guitar': ['bass line', 'bass guitar groove'],
  'Drum_kit': ['drum beat', 'a drum solo'],
  'Harp': ['harp plucking', 'gentle harp'],
  'Bowed_string_instrument': ['violin playing', 'cello and strings'],
  'Trumpet': ['trumpet solo', 'a brass horn'],
  'Accordion': ['accordion tune', 'french accordion'],
  'Organ': ['church organ music', 'organ chords'],
  'Glockenspiel': ['music box melody', 'glockenspiel notes'],
  'Gong': ['a gong hit', 'deep gong'],
  'Harmonica': ['blues harmonica', 'harmonica playing'],
  'Church_bell': ['church bells ringing', 'bell tower'],
  'Bicycle_bell': ['bike bell', 'ringing a bicycle bell'],
  'Ringtone': ['phone ringing', 'old mobile ringtone'],
  'Siren': ['police siren', 'ambulance siren'],
  'Car_passing_by': ['cars driving past', 'traffic on a road'],
  'Motorcycle': ['motorbike revving', 'motorcycle engine'],
  'Train': ['train on the tracks', 'a passing train'],
  'Aircraft': ['airplane flying over', 'helicopter overhead'],
  'Applause': ['people clapping', 'audience applause'],
  'Crowd': ['busy crowd of people', 'crowded cafe'],
  'Cheering': ['crowd cheering', 'fans shouting at a match'],
  'Laughter': ['people laughing', 'a giggle'],
  'Crying_and_sobbing': ['baby crying', 'someone sobbing'],
  'Cough': ['person coughing', 'a bad cough'],
  'Sneeze': ['someone sneezing', 'a loud sneeze'],
  'Walk_and_footsteps': ['footsteps on gravel', 'someone walking'],
  'Slam': ['door slamming shut', 'slammed door'],
  'Knock': ['knocking on a door', 'knock on wood'],
  'Typing': ['typing on a keyboard', 'computer keyboard clicks'],
  'Keys_jangling': ['jingling keys', 'a bunch of keys'],
  'Coin_(dropping)': ['coins dropping', 'loose change falling'],
  'Shatter': ['glass breaking', 'smashed window'],
  'Water_tap_and_faucet': ['running water tap', 'water in the sink'],
  'Toilet_flush': ['flushing a toilet', 'toilet flush'],
  'Frying_(food)': ['food frying in a pan', 'sizzling bacon'],
  'Microwave_oven': ['microwave beeping', 'microwave oven humming'],
  'Tick-tock': ['ticking clock', 'clock on the wall'],
  'Camera': ['camera shutter click', 'taking a photo'],
  'Scissors': ['scissors cutting paper', 'snipping scissors'],
  'Zipper_(clothing)': ['zipping up a jacket', 'zipper on a bag'],
  'Drill': ['power drill', 'drilling into a wall'],
  'Hammer': ['hammering nails', 'hammer blows'],
  'Sawing': ['sawing wood', 'hand saw'],
  'Fireworks': ['fireworks exploding', 'firecrackers'],
  'Gunshot_and_gunfire': ['gun shots', 'machine gun fire'],
  'Explosion': ['big explosion', 'a blast'],
  'Whispering': ['someone whispering', 'whispered voice'],
  'Singing': ['a person singing', 'choir vocals'],
  'Screaming': ['a scream', 'someone screaming in fear'],
  'Child_speech_and_kid_speaking': ['a child talking', 'kids speaking'],
  'Male_speech_and_man_speaking': ['a man talking', 'male voice'],
  'Female_speech_and_woman_speaking': ['a woman talking', 'female voice'],
  'Classical': ['classical orchestra', 'calm classical music'],
  'Rock': ['loud rock band', 'rock song'],
  'Electronic': ['electronic synth beat', 'techno track'],
  'Hip-Hop': ['hip hop beat', 'rap instrumental'],
  'Folk': ['folk song'],
  'Chiptune': ['8-bit video game music'],
  'Noise': ['harsh noise music'],
  'Ambient': ['slow ambient pads'],
  'Metal': ['heavy metal'],
  'Country': ['country song']
}
const absentSounds = [
  'bagpipes',
  'didgeridoo',
  'dentist drill',
  'horse galloping',
  'submarine sonar',
  'lawn mower',
  'whale song',
  'printer printing',
  'basketball bouncing',
  'ice skating',
  'cow mooing',
  'rooster crowing',
  'saxophone solo',
  'banjo picking',
  'vacuum cleaner',
  'boat horn',
  'snoring',
  'xylophone',
  'bagpipe march',
  'chainsaw'
]
const sayingVoice = /speech_and/
const shortestTelling = 5
const nowThere = 'ambulance siren'
const vectorSize = 512
const sameDirection = 0.99999

const dot = (one: readonly number[], other: readonly number[]) => one.reduce((sum, value, at) => sum + value * other[at], 0)

const halfOf = (id: string) => halves[createHash('sha256').update(id).digest()[0] % 2]

export function withSounds({ pieces, queries }: Corpus, sounds: readonly EvalSound[]): Corpus {
  const saved = sounds.map((sound) => ({ ...sound, half: halfOf(sound.id) }))
  const asked = halves.flatMap((half) => {
    const here = saved.filter((sound) => sound.half === half)
    const alike = Object.entries(heardAs).flatMap(([label, texts]) => {
      const relevant = here.filter(({ labels, language }) => labels.includes(label) || (language && sayingVoice.test(label))).map(({ id }) => id)
      return relevant.length ? texts.map((text) => ({ kind: 'sounds like' as const, text, relevant })) : []
    })
    const spoken = here.flatMap(({ id, language, sentence = '' }) => {
      const words = [...new Set(sentence.toLowerCase().match(/[a-z]+/g) ?? [])].filter(({ length }) => length >= shortestTelling)
      const text = words.toSorted((one, other) => other.length - one.length).slice(0, 2).join(' ')
      return language === 'en' && text ? [{ kind: 'spoken' as const, text, relevant: [id] }] : []
    })
    const absent = absentSounds.filter((_, at) => halves[at % 2] === half).map((text) => ({ kind: 'no such sound' as const, text, relevant: [] }))
    return [...alike, ...spoken, ...absent].map((query, at): EvalQuery => ({ id: `${half}-sound-${at}`, half, ...query }))
  })
  return { pieces: [...pieces, ...saved.map(({ id, half }): Piece => ({ id, half, kind: 'sound' }))], queries: [...queries.filter(({ kind, text }) => kind !== 'nothing fits' || text !== nowThere), ...asked] }
}

export type SoundOutputs = Required<Pick<Outputs, 'sounds' | 'soundSearches' | 'words' | 'searches' | 'passages'>>

interface PackedSounds {
  sounds: [id: string, durationMs: number, parts: { word: string; speech: string; seconds: number[] }[]][]
  soundSearches: Record<string, [place: number, share: number]>
  words: string[]
  passages: string[]
}

export function packSounds({ sounds, soundSearches, words, searches, passages }: SoundOutputs): { facts: PackedSounds; vectors: Int8Array } {
  const directions: (readonly number[])[] = []
  const placed = Object.entries(soundSearches).map(([text, vector]): [string, [number, number]] => {
    if (!vector) return [text, [-1, 0]]
    const share = Math.hypot(...vector)
    const known = directions.findIndex((one) => dot(one, vector) / share / Math.hypot(...one) > sameDirection)
    return [text, [known < 0 ? directions.push(vector) - 1 : known, Math.round(share * 1000) / 1000]]
  })
  const rows: (readonly number[])[] = [
    ...Object.values(sounds).flatMap(({ parts }) => parts.flatMap(({ moments }) => moments.map(({ vector }) => vector))),
    ...directions,
    ...Object.values(words), ...Object.keys(words).map((text) => searches[text]), ...Object.values(passages)
  ]
  const vectors = Int8Array.from(rows.flatMap((row) => {
    const largest = Math.max(...row.map(Math.abs))
    return row.map((value) => Math.round((value / largest) * 127))
  }))
  return {
    facts: {
      sounds: Object.entries(sounds).map(([id, { durationMs, parts }]) => [id, durationMs, parts.map(({ word, speech, moments }) => ({ word, speech, seconds: moments.map(({ second }) => second) }))]),
      soundSearches: Object.fromEntries(placed),
      words: Object.keys(words), passages: Object.keys(passages)
    },
    vectors
  }
}

export function unpackSounds({ sounds, soundSearches, words, passages }: PackedSounds, vectors: Int8Array): SoundOutputs {
  let at = 0
  const take = (size: number) => {
    const row = Array.from(vectors.subarray(at, (at += size)))
    const length = Math.hypot(...row)
    return row.map((value) => value / length)
  }
  const heard = Object.fromEntries(sounds.map(([id, durationMs, parts]): [string, SoundOutput] => [
    id, { durationMs, parts: parts.map(({ word, speech, seconds }) => ({ word, speech, moments: seconds.map((second) => ({ second, vector: take(vectorSize) })) })) }
  ]))
  const directions = Array.from({ length: Math.max(...Object.values(soundSearches).map(([place]) => place)) + 1 }, () => take(vectorSize))
  return {
    sounds: heard,
    soundSearches: Object.fromEntries(Object.entries(soundSearches).map(([text, [place, share]]) => [text, directions[place]?.map((value) => value * share) ?? null])),
    words: Object.fromEntries(words.map((text) => [text, take(768)])),
    searches: Object.fromEntries(words.map((text) => [text, take(256)])),
    passages: Object.fromEntries(passages.map((key) => [key, take(256)]))
  }
}

export function withHeard(outputs: Outputs, heard: SoundOutputs): Outputs {
  const { sounds, soundSearches } = heard
  const [words, searches, passages] = (['words', 'searches', 'passages'] as const).map((name) => ({ ...outputs[name], ...heard[name] }))
  return { ...outputs, sounds, soundSearches, words, searches, passages }
}

export function windowsOf(durationMs: number, count: number) {
  return Array.from({ length: count }, (_, part) => soundWindow(part, durationMs))
}
