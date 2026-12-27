import type { ItemType } from '@shared/types'
import { sniffPicture } from '../media'
import { hostName, knownSiteName, shorten } from '../text'
import { TemporaryError } from '../worker'
import { decodeEntities, decodePage, maxPageText, parseHtml, type HtmlPage } from './html'
import { fetchPublic, type PageNetwork, type Resource } from './network'

export interface PageFacts {
  type: ItemType
  title: string
  artist: string
  siteName: string
  text: string
  picture: Uint8Array | null
}

interface Oembed {
  title: string
  author: string
  thumbnail: string
}

interface MusicService {
  matches(url: URL): boolean
  oembed?: string
  read(page: HtmlPage, oembed: Oembed, url: URL): { title: string; artist: string }
}

const blockedPageTitles = /^(client challenge|just a moment|attention required|access denied|are you a robot|robot check|security check)/i
const noOembed: Oembed = { title: '', author: '', thumbnail: '' }
const onHost = (url: URL, host: string) => hostName(url) === host || url.hostname.endsWith(`.${host}`)
const pageTitle = (page: HtmlPage) =>
  (page.meta.get('og:title') ?? page.meta.get('twitter:title') ?? page.title).replace(/\s+/g, ' ')

const spotify: MusicService = {
  matches: (url) => onHost(url, 'open.spotify.com') && /\/(track|album|artist|playlist)\//.test(url.pathname),
  oembed: 'https://open.spotify.com/oembed?url=',
  read: (page, oembed) => ({
    title: oembed.title || pageTitle(page),
    artist: page.meta.get('music:musician_description') ?? ''
  })
}

const appleMusic: MusicService = {
  matches: (url) => onHost(url, 'music.apple.com'),
  read: (page) => splitTitle(pageTitle(page).replace(/ (on|-) Apple Music$/, ''), ' by ')
}

const youtube: MusicService = {
  matches: (url) => onHost(url, 'youtube.com') || onHost(url, 'youtu.be'),
  oembed: 'https://www.youtube.com/oembed?format=json&url=',
  read: (page, oembed) => ({
    title: oembed.title || pageTitle(page).replace(/ - YouTube( Music)?$/, ''),
    artist: oembed.author.replace(/ - Topic$/, '').replace(/VEVO$/, '')
  })
}

const soundcloud: MusicService = {
  matches: (url) => onHost(url, 'soundcloud.com'),
  oembed: 'https://soundcloud.com/oembed?format=json&url=',
  read: (page, { title, author }) => ({
    title: author && title.endsWith(` by ${author}`) ? title.slice(0, -4 - author.length) : title || pageTitle(page),
    artist: author
  })
}

const tidal: MusicService = {
  matches: (url) => onHost(url, 'tidal.com') && /\/(track|album|artist|playlist|mix)\//.test(url.pathname),
  read(page) {
    const [artist, ...title] = pageTitle(page).split(' - ')
    return title.length ? { title: title.join(' - '), artist } : { title: artist, artist: '' }
  }
}

const bandcamp: MusicService = {
  matches: (url) => onHost(url, 'bandcamp.com') && /^\/(track|album)\//.test(url.pathname),
  read: (page, _oembed, url) => {
    const title = pageTitle(page)
    if (title) return splitTitle(title, ', by ')
    return { title: fileTitle(url), artist: url.hostname.replace(/\.bandcamp\.com$/, '') }
  }
}

const musicServices = [spotify, appleMusic, youtube, soundcloud, tidal, bandcamp]

export async function readWebPage(
  network: PageNetwork,
  address: string,
  signal: AbortSignal,
  acceptPartial: boolean
): Promise<PageFacts> {
  const asked = new URL(address)
  const askedService = musicServices.find((service) => service.matches(asked))
  const isWorthRetrying = (failure: unknown) => !acceptPartial && failure instanceof TemporaryError
  const [pageResult, oembed] = await Promise.all([
    fetchPublic(network, asked, signal).then(
      (resource) => ({ resource, error: null }),
      (error: unknown) => ({ resource: null, error })
    ),
    askedService?.oembed ? readOembed(network, askedService.oembed + encodeURIComponent(address), signal) : noOembed
  ])
  const { resource, error } = pageResult
  if (error && (!oembed.title || isWorthRetrying(error))) throw error

  if (resource && sniffPicture(resource.bytes)) {
    return {
      type: 'image',
      title: fileTitle(resource.url),
      artist: '',
      siteName: knownSiteName(asked),
      text: '',
      picture: resource.bytes
    }
  }

  const received = parseHtml(resource && isWebPage(resource) ? decodePage(resource.bytes, resource.contentType) : '')
  const page = blockedPageTitles.test(received.title) ? parseHtml('') : received
  const finalUrl = resource?.url ?? asked
  const service =
    askedService ?? musicServices.find((candidate) => candidate.matches(finalUrl)) ?? bandcampOnOwnDomain(page)
  const isMusic = service !== null && (service !== youtube || isYoutubeMusic([asked, finalUrl], page, oembed))
  const named = service?.read(page, oembed, finalUrl) ?? { title: pageTitle(page), artist: '' }
  const pictureUrl = pictureAddress(page, finalUrl, oembed)
  const picture = pictureUrl
    ? await fetchPublic(network, pictureUrl, signal).then(
        ({ bytes }) => (sniffPicture(bytes) ? bytes : null),
        (failure: unknown) => {
          if (isWorthRetrying(failure)) throw failure
          return null
        }
      )
    : null
  return {
    type: isMusic ? 'music' : 'link',
    title: shorten(named.title, 200),
    artist: isMusic ? shorten(named.artist, 120) : '',
    siteName:
      service === bandcamp
        ? 'Bandcamp'
        : knownSiteName(asked) || knownSiteName(finalUrl) || shorten(page.meta.get('og:site_name') ?? '', 60),
    text: pageText(page),
    picture
  }
}

async function readOembed(network: PageNetwork, url: string, signal: AbortSignal): Promise<Oembed> {
  try {
    const reply = JSON.parse(new TextDecoder().decode((await fetchPublic(network, url, signal)).bytes))
    const field = (name: string) => (typeof reply[name] === 'string' ? decodeEntities(reply[name]).trim() : '')
    return { title: field('title'), author: field('author_name'), thumbnail: field('thumbnail_url') }
  } catch {
    return noOembed
  }
}

function pictureAddress(page: HtmlPage, base: URL, oembed: Oembed): string {
  const candidates = [
    page.meta.get('og:image:secure_url'),
    page.meta.get('og:image'),
    page.meta.get('og:image:url'),
    page.meta.get('twitter:image'),
    page.meta.get('twitter:image:src'),
    page.pictureLink,
    oembed.thumbnail
  ]
  for (const candidate of candidates) {
    const url = candidate ? URL.parse(candidate, base) : null
    if (url && /^https?:$/.test(url.protocol)) return url.href
  }
  return ''
}

function pageText(page: HtmlPage): string {
  const description =
    page.meta.get('og:description') ?? page.meta.get('description') ?? page.meta.get('twitter:description') ?? ''
  return page.text.includes(description) ? page.text : `${description}\n\n${page.text}`.trim().slice(0, maxPageText)
}

function isYoutubeMusic(urls: URL[], page: HtmlPage, oembed: Oembed): boolean {
  return (
    urls.some((url) => onHost(url, 'music.youtube.com')) ||
    page.meta.get('genre')?.toLowerCase() === 'music' ||
    oembed.author.endsWith(' - Topic')
  )
}

function bandcampOnOwnDomain(page: HtmlPage): MusicService | null {
  const isRelease = /^(album|song)$/.test(page.meta.get('og:type') ?? '')
  return isRelease && page.meta.get('generator') === 'Bandcamp' ? bandcamp : null
}

function splitTitle(whole: string, separator: string): { title: string; artist: string } {
  const at = whole.lastIndexOf(separator)
  return at > 0 ? { title: whole.slice(0, at), artist: whole.slice(at + separator.length) } : { title: whole, artist: '' }
}

function isWebPage(resource: Resource): boolean {
  return resource.contentType === '' || /^(text\/|application\/xhtml)/.test(resource.contentType)
}

function fileTitle(url: URL): string {
  let name = url.pathname.split('/').at(-1) ?? ''
  try {
    name = decodeURIComponent(name)
  } catch {
    name = ''
  }
  return shorten(name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+]+/g, ' '), 60) || hostName(url)
}
