import { expect, test } from 'vitest'
import { parseFrontApp, parsePage, parseSong } from '../src/main/mac-context'

test('reads the app in front', () => {
  expect(parseFrontApp('"CFBundleIdentifier"="com.apple.Safari"\n"LSDisplayName"="Safari"')).toEqual({ bundleId: 'com.apple.Safari', name: 'Safari' })
})

test('keeps only web addresses', () => {
  expect(parsePage('https://www.are.na/x\nPosters, 1968')).toEqual({ pageUrl: 'https://www.are.na/x', pageTitle: 'Posters, 1968' })
  expect(parsePage('chrome://settings\nSettings')).toEqual({ pageUrl: '', pageTitle: '' })
  expect(parsePage('missing value\nmissing value')).toEqual({ pageUrl: '', pageTitle: '' })
})

test('turns a Spotify track into a link that opens anywhere', () => {
  expect(parseSong('Roygbiv\nBoards of Canada\nspotify:track:0yo\nhttps://i.scdn.co/image/a')).toEqual({
    title: 'Roygbiv', artist: 'Boards of Canada', url: 'https://open.spotify.com/track/0yo', artworkUrl: 'https://i.scdn.co/image/a'
  })
  expect(parseSong('Ad\n\nspotify:ad:123\n')?.url).toBe('')
  expect(parseSong('')).toBeNull()
})
