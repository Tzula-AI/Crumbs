export interface SafariPlace {
  port: number
  secret: string
}

interface Claim extends SafariPlace {
  side: 'app' | 'extension'
  appNonce: string
  extensionNonce: string
}

const bytesOf = (text: string) => new TextEncoder().encode(text)
const keyOf = (secret: string, use: 'sign' | 'verify') => crypto.subtle.importKey('raw', bytesOf(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use])
const wordsOf = ({ side, port, appNonce, extensionNonce }: Claim) => bytesOf(JSON.stringify(['crumbs', side, port, appNonce, extensionNonce]))

export async function prove(claim: Claim): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await keyOf(claim.secret, 'sign'), wordsOf(claim))
  return btoa(String.fromCharCode(...new Uint8Array(signature)))
}

export async function isProof(claim: Claim, proof: unknown): Promise<boolean> {
  if (typeof proof !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(proof)) return false
  const signature = Uint8Array.from(atob(proof), (letter) => letter.charCodeAt(0))
  return crypto.subtle.verify('HMAC', await keyOf(claim.secret, 'verify'), signature, wordsOf(claim))
}
