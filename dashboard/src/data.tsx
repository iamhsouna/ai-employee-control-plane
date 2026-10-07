import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api, wsUrl } from './api'
import type { Alert, Employee, Event, NodeInfo, Objective, Project, Schedule, Task, Template } from './lib'

interface Overview {
  employees: Employee[]
  objectives: Objective[]
  tasks: Task[]
  events: Event[]
  projects: Project[]
  nodes: NodeInfo[]
  alerts: Alert[]
  schedules: Schedule[]
  templates: Template[]
}
const EMPTY: Overview = { employees: [], objectives: [], tasks: [], events: [], projects: [], nodes: [], alerts: [], schedules: [], templates: [] }

interface Ctx extends Overview {
  live: Event[]
  activity: Event[]
  wsState: 'connecting' | 'open' | 'closed'
  refresh: () => Promise<void>
}
const DataCtx = createContext<Ctx>(null as any)
export const useData = () => useContext(DataCtx)

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<Overview>(EMPTY)
  const [live, setLive] = useState<Event[]>([])
  const [wsState, setWsState] = useState<'connecting' | 'open' | 'closed'>('connecting')

  const refresh = useCallback(async () => {
    try {
      setData(await api<Overview>('/overview'))
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    refresh()
    const iv = setInterval(refresh, 4000)
    return () => clearInterval(iv)
  }, [refresh])

  useEffect(() => {
    let socket: WebSocket | null = null
    let retry: any
    const connect = () => {
      socket = new WebSocket(wsUrl())
      socket.onopen = () => setWsState('open')
      socket.onclose = () => {
        setWsState('closed')
        retry = setTimeout(connect, 3000)
      }
      socket.onmessage = (m) => {
        try {
          setLive((p) => [JSON.parse(m.data) as Event, ...p].slice(0, 300))
        } catch {
          /* ignore */
        }
      }
    }
    connect()
    return () => {
      clearTimeout(retry)
      socket?.close()
    }
  }, [])

  const activity = useMemo(() => {
    const seen = new Set<string>()
    const out: Event[] = []
    for (const e of [...live, ...data.events]) {
      const k = `${e.type}|${e.message}|${e.createdAt || e.at}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push(e)
      if (out.length >= 300) break
    }
    return out
  }, [live, data.events])

  const value: Ctx = { ...EMPTY, ...data, live, activity, wsState, refresh }
  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>
}
