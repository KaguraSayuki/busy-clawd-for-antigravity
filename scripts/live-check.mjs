// Poll the real local Antigravity brain directories for ~5 s and print Doing JSON.
import { brainRoots, watch } from '../src/events.ts'

const roots = brainRoots(process.env.ANTIGRAVITY_HOME)
let latest = null

const stop = watch({ brains: roots, parallel: () => true, pendingMs: 30 * 60_000 }, doing => {
  latest = doing
  console.log(JSON.stringify(doing))
})

setTimeout(() => {
  stop()
  if (!latest) console.log(JSON.stringify({ act: 'idle', note: 'no emissions' }))
  process.exit(0)
}, 5000)
