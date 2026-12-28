import { expect, test } from 'vitest'
import { parseFrontApp, parsePage, parseSong, pageOfWindow, parseBusctlPlayer, parseGdbusPlayer } from '../../src/main/desktop-context'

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

test('reads what a Linux player is playing, whichever tool answers', () => {
  const expected = { isPlaying: true, title: 'It’s "Low" Tide', artist: 'Marlowe Kite', url: 'https://open.example/track/1', artworkUrl: 'file:///tmp/a.png' }
  const busctl = JSON.stringify({ type: 'a{sv}', data: [{
    PlaybackStatus: { type: 's', data: 'Playing' },
    Metadata: { type: 'a{sv}', data: {
      'xesam:title': { type: 's', data: expected.title }, 'xesam:artist': { type: 'as', data: ['Marlowe Kite'] },
      'xesam:url': { type: 's', data: expected.url }, 'mpris:artUrl': { type: 's', data: expected.artworkUrl }
    } }
  }] })
  const gdbus = `({'PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <'It’s "Low" Tide'>, 'xesam:artist': <['Marlowe Kite']>, 'xesam:url': <'https://open.example/track/1'>, 'mpris:artUrl': <'file:///tmp/a.png'>}>},)`
  expect(parseBusctlPlayer(busctl)).toEqual(expected)
  expect(parseGdbusPlayer(gdbus)).toEqual(expected)
  expect(parseGdbusPlayer(`({'PlaybackStatus': <'Paused'>, 'Metadata': <{'xesam:title': <"Don't">}>},)`)).toMatchObject({ isPlaying: false, title: 'Don\'t' })
  expect(parseBusctlPlayer('Failed to connect')).toBeNull()
})

test('a window title gives the page title without the app name', () => {
  expect(pageOfWindow({ title: 'Posters, 1968 — Zen Browser', appName: 'Zen' })).toEqual({ pageUrl: '', pageTitle: 'Posters, 1968', source: 'Zen' })
  expect(pageOfWindow({ title: 'Swiss Style - Wikipedia - Google Chrome', appName: 'Google Chrome' }).pageTitle).toBe('Swiss Style - Wikipedia')
  expect(pageOfWindow({ title: 'budget.ods', appName: 'Calc' }).pageTitle).toBe('budget.ods')
})
