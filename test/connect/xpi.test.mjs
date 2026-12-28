import { inflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { filesThatDiffer, isSigned, listXpi, packXpi } from '../../scripts/xpi.mjs'

const files = [{ name: 'page.js', bytes: Buffer.from('let a = 1'.repeat(50)) }, { name: 'manifest.json', bytes: Buffer.from('{}') }]

test('the same files always make the same package, and they come out again', () => {
  const packed = packXpi(files)
  expect(packXpi(files.toReversed()).equals(packed)).toBe(true)
  expect([...listXpi(packed).keys()]).toEqual(['manifest.json', 'page.js'])
  const start = 30 + packed.readUInt16LE(26)
  expect(inflateRawSync(packed.subarray(start, start + packed.readUInt32LE(18))).toString()).toBe('{}')
  expect(() => listXpi(Buffer.from('not a package'))).toThrow('not an .xpi')
})

test('a signed package is told from an unsigned one, and an old one is noticed', () => {
  const signed = listXpi(packXpi([...files, { name: 'META-INF/mozilla.rsa', bytes: Buffer.from('x') }]))
  expect([isSigned(signed), isSigned(listXpi(packXpi(files)))]).toEqual([true, false])
  const later = [{ name: 'page.js', bytes: Buffer.from('let a = 2') }, { name: 'manifest.json', bytes: Buffer.from('{"version":"2"}') }]
  expect(filesThatDiffer(signed, listXpi(packXpi(files)))).toEqual([])
  expect(filesThatDiffer(signed, listXpi(packXpi(later)))).toEqual(['page.js'])
})
