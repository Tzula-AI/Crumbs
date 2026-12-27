import { BlockList, isIP } from 'node:net'

const privateV4 = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3]
] as const) {
  privateV4.addSubnet(network, prefix, 'ipv4')
}

const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

const specialV6 = new BlockList()
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20]
] as const) {
  specialV6.addSubnet(network, prefix, 'ipv6')
}

const translatedV4 = new BlockList()
translatedV4.addSubnet('64:ff9b::', 96, 'ipv6')

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !privateV4.check(address, 'ipv4')
  if (isIP(address) !== 6) return false
  if (translatedV4.check(address, 'ipv6')) return isPublicAddress(innerV4(address))
  return globalV6.check(address, 'ipv6') && !specialV6.check(address, 'ipv6')
}

function innerV4(translated: string): string {
  const normalized = URL.parse(`http://[${translated}]`)?.hostname.slice(1, -1) ?? ''
  const [high, low] = `0:0:${normalized.slice('64:ff9b::'.length)}`
    .split(':')
    .slice(-2)
    .map((group) => parseInt(group || '0', 16))
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}
