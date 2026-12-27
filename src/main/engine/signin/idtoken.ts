import { createPublicKey, verify, type webcrypto } from 'node:crypto'

export interface Identity {
  subject: string
  email: string
}

interface ExpectedToken {
  issuer: string
  clientId: string
  nonce: string
}

const clockSkewSeconds = 60

export function verifyIdToken(token: string, keySet: unknown, expected: ExpectedToken): Identity | null {
  const parts = token.split('.')
  const [header, claims] = parts.slice(0, 2).map(readPart)
  if (parts.length !== 3 || !header || !claims || header.alg !== 'RS256') return null

  const key = findKey(keySet, header.kid)
  if (!key) return null
  try {
    const publicKey = createPublicKey({ key, format: 'jwk' })
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`)
    if (!verify('RSA-SHA256', signed, publicKey, Buffer.from(parts[2], 'base64url'))) return null
  } catch {
    return null
  }

  const now = Date.now() / 1000
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  const isForUs =
    claims.iss === expected.issuer &&
    audiences.includes(expected.clientId) &&
    (audiences.length === 1 || claims.azp === expected.clientId) &&
    claims.nonce === expected.nonce
  const isCurrent =
    typeof claims.exp === 'number' &&
    typeof claims.iat === 'number' &&
    claims.exp > now - clockSkewSeconds &&
    claims.iat < now + clockSkewSeconds
  if (!isForUs || !isCurrent || typeof claims.sub !== 'string' || !claims.sub) return null
  return { subject: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' }
}

function readPart(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString())
    return typeof value === 'object' ? (value as Record<string, unknown> | null) : null
  } catch {
    return null
  }
}

function findKey(keySet: unknown, kid: unknown): webcrypto.JsonWebKey | undefined {
  const keys = (keySet as { keys?: unknown } | null)?.keys
  if (!Array.isArray(keys) || typeof kid !== 'string') return undefined
  return keys.find((key) => key?.kid === kid && key.kty === 'RSA' && (key.use ?? 'sig') === 'sig')
}
