import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { migrations } from '../../src/main/engine/database'

const shippedMigrations = [
  'ec4fe11b6568e35b', '2d4fd11a55a2e222', 'd40887314cd46852', '4f12cb2f8ed729b1', 'd1b50f7cbbc4a2f6', 'd0f9b8a026963c10',
  '141cb95dd7ace0f8', '230901cbf7b74268', '7f596dd7f260ab82', 'dfd4545284ebe154', 'df532f6162f3288a', 'b2e7bbae98f703d9',
  '73c0d0adc00d52ac', '4cd9f70b06e6c58d', '6cd67732c59e97b3'
]

test('migrations people already ran never change; a new one is added at the end with its fingerprint', () => {
  expect(migrations.map((sql) => createHash('sha256').update(sql).digest('hex').slice(0, 16))).toEqual(shippedMigrations)
})
