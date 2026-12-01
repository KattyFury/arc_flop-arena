import { useSyncExternalStore } from 'react'

let current = Date.now()

function subscribe(cb: () => void) {
  current = Date.now()
  const t = setInterval(() => {
    current = Date.now()
    cb()
  }, 1000)
  return () => clearInterval(t)
}

/** Current time in ms, refreshed every second while a component is mounted. */
export const useNow = () => useSyncExternalStore(subscribe, () => current, () => current)
