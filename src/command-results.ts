import { createHash } from 'node:crypto'
import type { Reaction, Shell } from './types'

type Result = Exclude<Shell, 'running'>
type Item = { command?: string }

// Match a retry only inside this turn, using the normalized command string.
// Keep bounded SHA-256 fingerprints in memory, never the command or terminal text.
function fingerprint(command: string | undefined) {
  if (typeof command !== 'string' || !command.trim()) return undefined
  return createHash('sha256').update(command.trim()).digest('hex')
}

export class CommandResults {
  private readonly misses = new Set<string>()
  private lastFailure = -Infinity
  private batch?: Reaction['kind']

  finish(item: Item, result: Result, at: number, mini: boolean, last: boolean) {
    const key = result === 'failed' || (result === 'completed' && this.misses.size) ? fingerprint(item.command) : undefined
    let kind: Reaction['kind'] | undefined
    if (result === 'failed') {
      kind = at - this.lastFailure <= 30_000 || (key && this.misses.has(key)) ? 'shield' : 'oops'
      this.lastFailure = at
      if (key) {
        if (this.misses.size === 16) this.misses.delete(this.misses.values().next().value!)
        this.misses.add(key)
      }
    } else if (result === 'completed') {
      this.lastFailure = -Infinity
      if (key && this.misses.delete(key)) kind = 'fixed'
    }
    if (!mini) return kind
    // Batch failures outrank recoveries. A stopped batch never celebrates.
    if (result === 'failed' || !this.batch) this.batch = kind
    if (!last) return
    const batch = this.batch
    this.resetBatch()
    return batch
  }

  resetBatch() { this.batch = undefined }
}
