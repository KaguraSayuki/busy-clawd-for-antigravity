import { closeSync, fstatSync, lstatSync, mkdirSync, readSync, writeFileSync } from 'node:fs'
import { openChecked, plainFile } from './checked-reader.ts'
import { dirname, join } from 'node:path'

export type Receipt = { viewMs: number; markedUnread: boolean }

const MAX_BYTES = 64 * 1024
const CACHE_TTL = 700
const MAX_CACHE = 256

const VIEW_TIME_RE = /last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?\s*\}/
const MARKED_UNREAD_RE = /marked_as_unread:\s*(true|false)/
const ARCHIVED_RE = /\barchived:\s*(true|false)\b/

type Cached = {
  next: number
  mtimeMs: number
  size: number
  receipt: Receipt | undefined
}

// Read-only parser for Antigravity per-conversation annotations (<root>/annotations/<uuid>.pbtxt).
// Only last_user_view_time and marked_as_unread are extracted; titles and other fields are ignored.
export function receiptReader() {
  const cache = new Map<string, Cached>()
  return (brainRoot: string, id: string, now: number): Receipt | undefined => {
    const path = join(dirname(brainRoot), 'annotations', id + '.pbtxt')
    const cached = cache.get(path)
    if (cached && now < cached.next) return cached.receipt

    const info = plainFile(dirname(brainRoot), path)
    if (!info?.isFile() || info.size > MAX_BYTES) {
      if (cache.size >= MAX_CACHE && !cached) cache.delete(cache.keys().next().value!)
      cache.set(path, { next: now + CACHE_TTL, mtimeMs: 0, size: -1, receipt: undefined })
      return undefined
    }
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      cached.next = now + CACHE_TTL
      return cached.receipt
    }

    let receipt: Receipt | undefined
    let fd: number | undefined
    try {
      fd = openChecked(dirname(brainRoot), path)
      const stat = fstatSync(fd)
      if (stat.isFile() && stat.size <= MAX_BYTES) {
        const buf = Buffer.allocUnsafe(stat.size)
        const n = readSync(fd, buf, 0, stat.size, 0)
        const text = buf.toString('utf8', 0, n)
        const archivedMatch = ARCHIVED_RE.exec(text)
        if (archivedMatch?.[1] === 'true') {
          receipt = { viewMs: Infinity, markedUnread: false }
        } else {
          const viewMatch = VIEW_TIME_RE.exec(text)
          const unreadMatch = MARKED_UNREAD_RE.exec(text)
          if (viewMatch || unreadMatch) {
            const seconds = viewMatch ? Number(viewMatch[1]) : 0
            const nanos = viewMatch?.[2] ? Number(viewMatch[2]) : 0
            const viewMs = Number.isFinite(seconds) && Number.isFinite(nanos)
              ? seconds * 1000 + Math.floor(nanos / 1_000_000)
              : 0
            receipt = {
              viewMs,
              markedUnread: unreadMatch?.[1] === 'true',
            }
          }
        }
      }
    } catch {
      // Keep a previous value temporarily, without committing unread metadata.
      if (cached) cached.next = now + CACHE_TTL
      return cached?.receipt
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd) } catch { /* ignore */ }
      }
    }

    if (cache.size >= MAX_CACHE && !cached) cache.delete(cache.keys().next().value!)
    cache.set(path, { next: now + CACHE_TTL, mtimeMs: info.mtimeMs, size: info.size, receipt })
    return receipt
  }
}

// Create or reuse data/parallel-since so historical finished chats before first
// enable do not flood the overlay with unread red dots.
export function sinceMarker(dataDir?: string): number {
  if (!dataDir) return Date.now()
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    const marker = join(dataDir, 'parallel-since')
    if (!lstatSync(marker, { throwIfNoEntry: false })) {
      try { writeFileSync(marker, '', { flag: 'wx', mode: 0o600 }) } catch { /* concurrent creation */ }
    }
    const stat = lstatSync(marker, { throwIfNoEntry: false })
    return stat ? Math.floor(stat.mtimeMs) : Date.now()
  } catch {
    return Date.now()
  }
}
