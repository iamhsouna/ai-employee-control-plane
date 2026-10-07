import { useEffect, useState } from 'react'

export function useHashRoute(): string {
  const [hash, setHash] = useState(() => location.hash.slice(1) || '/')
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1) || '/')
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}
export function navigate(path: string) {
  if (location.hash.slice(1) !== path) location.hash = path
}
export function parseRoute(hash: string): { page: string; id: string } {
  const parts = hash.replace(/^\//, '').split('/')
  return { page: parts[0] || 'dashboard', id: parts[1] || '' }
}
