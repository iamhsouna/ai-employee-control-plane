import { EventEmitter } from 'node:events'
import { Redis } from 'ioredis'
import { config } from './config.js'

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null })
export const sub = new Redis(config.redisUrl, { maxRetriesPerRequest: null })

export const bus = new EventEmitter()
bus.setMaxListeners(0)

const CHANNEL = 'aie:events'

export interface BusEvent {
  type: string
  message: string
  employeeId?: string | null
  taskId?: string | null
  data?: unknown
  at: string
}

export function publishEvent(ev: BusEvent) {
  redis.publish(CHANNEL, JSON.stringify(ev)).catch(() => {})
}

sub.subscribe(CHANNEL).catch(() => {})
sub.on('message', (_channel, payload) => {
  try {
    bus.emit('event', JSON.parse(payload) as BusEvent)
  } catch {
    /* ignore */
  }
})
