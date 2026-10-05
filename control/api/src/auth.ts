import jwt from 'jsonwebtoken'
import { config } from './config.js'

export function signAdmin(): string {
  return jwt.sign({ role: 'admin' }, config.jwtSecret, { expiresIn: '7d' })
}

export function verifyAdmin(token?: string): boolean {
  if (!token) return false
  try {
    jwt.verify(token, config.jwtSecret)
    return true
  } catch {
    return false
  }
}

export function bearer(header?: string): string | undefined {
  if (!header) return undefined
  const m = header.match(/^Bearer\s+(.+)$/i)
  return m?.[1]
}
