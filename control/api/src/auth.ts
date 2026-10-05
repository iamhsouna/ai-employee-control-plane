import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { config } from './config.js'
import { prisma } from './db.js'

export type Role = 'admin' | 'operator' | 'viewer'
export interface AuthUser {
  sub: string
  email: string
  role: Role
}

export function signToken(u: AuthUser): string {
  return jwt.sign(u, config.jwtSecret, { expiresIn: '7d' })
}

export function verifyToken(token?: string): AuthUser | null {
  if (!token) return null
  try {
    const payload = jwt.verify(token, config.jwtSecret) as any
    return { sub: payload.sub, email: payload.email, role: (payload.role ?? 'admin') as Role }
  } catch {
    return null
  }
}

export function bearer(header?: string): string | undefined {
  if (!header) return undefined
  const m = header.match(/^Bearer\s+(.+)$/i)
  return m?.[1]
}

export function hashPassword(pw: string): string {
  return bcrypt.hashSync(pw, 10)
}

export async function verifyLocal(email: string, password: string) {
  const u = await prisma.user.findUnique({ where: { email } })
  if (!u || !u.passwordHash) return null
  if (!bcrypt.compareSync(password, u.passwordHash)) return null
  await prisma.user.update({ where: { id: u.id }, data: { lastLoginAt: new Date() } })
  return u
}

/** Ensure at least one admin exists so the system is never locked out. */
export async function ensureBootstrapUser(): Promise<void> {
  const count = await prisma.user.count()
  if (count === 0) {
    await prisma.user.create({
      data: {
        email: config.auth.adminEmail,
        name: 'Administrator',
        role: 'admin',
        provider: 'local',
        passwordHash: hashPassword(config.adminPassword),
      },
    })
    console.log(`[auth] created bootstrap admin ${config.auth.adminEmail}`)
  }
}
