import { closeSync, constants, fstatSync, lstatSync, openSync, type Stats } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

// The configured home is the trust anchor. Reject links in all derived directories,
// including Windows junctions. Recheck file identity before reading any bytes.
export function plainDirectory(path: string) {
  try { return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true }
  catch { return false }
}
export function plainFile(home: string, path: string): Stats | undefined {
  const suffix = relative(home, path)
  if (!suffix || isAbsolute(suffix)) return
  const parts = suffix.split(sep)
  if (parts[0] === '..') return
  let dir = home
  for (const name of parts.slice(0, -1)) {
    dir = join(dir, name)
    if (!plainDirectory(dir)) return
  }
  try {
    const st = lstatSync(path, { throwIfNoEntry: false })
    return st?.isFile() ? st : undefined
  } catch { return }
}

export function openChecked(home: string, path: string) {
  const before = plainFile(home, path)
  if (!before) throw new Error('Not a regular local file')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const st = fstatSync(fd)
    const after = plainFile(home, path)
    if (!st.isFile() || !after || before.dev !== st.dev || before.ino !== st.ino ||
        after.dev !== st.dev || after.ino !== st.ino) throw new Error('File changed while opening')
    return fd
  } catch (e) {
    closeSync(fd)
    throw e
  }
}
