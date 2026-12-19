import { closeSync, fsyncSync, openSync, readFileSync, writeSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const [, , input, journal, mode] = process.argv
const commands = readFileSync(input)
const size = 2048
function file() {
  const fd = openSync(journal, 'wx')
  return {
    append(event: Buffer) {
      if (writeSync(fd, event) !== event.length) throw Error('Short write')
      fsyncSync(fd)
    },
    replay() {
      closeSync(fd)
      return readFileSync(journal)
    },
  }
}
function sqlite() {
  const db = new DatabaseSync(journal)
  if (mode === 'sqlite-fullfsync') db.exec('PRAGMA fullfsync=ON')
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE events (body BLOB NOT NULL)')
  const insert = db.prepare('INSERT INTO events VALUES (?)')
  return {
    append(event: Buffer) {
      insert.run(event)
    },
    replay() {
      db.close()
      const reader = new DatabaseSync(journal, { readOnly: true })
      const rows = reader.prepare('SELECT body FROM events ORDER BY rowid').all()
      reader.close()
      return Buffer.concat(rows.map((row) => row.body as Uint8Array))
    },
  }
}

const store = mode.startsWith('sqlite') ? sqlite() : file()
const accepted = new Map<number, number>()
const receipt: number[] = []
const cancel: number[] = []
let storage = 0,
  duplicate = 0,
  conflict = 0
const start = performance.now()
for (let i = 0; i < commands.length; i += size) {
  const before = performance.now()
  const record = commands.subarray(i, i + size)
  const id = record.readUInt32LE(2)
  if (record[0] === 1) {
    if (accepted.has(id)) {
      if (accepted.get(id) === record[1]) duplicate++
      else conflict++
      continue
    }
    accepted.set(id, record[1])
  }
  const writing = performance.now()
  store.append(record)
  storage += performance.now() - writing
  if (record[0] === 1) receipt.push(performance.now() - before)
  if (record[0] === 2) cancel.push(performance.now() - before)
}
const restarting = performance.now()
const bytes = store.replay()
const recovered = new Map<number, number>()
for (let i = 0; i < bytes.length; i += size) recovered.set(bytes.readUInt32LE(i + 2), bytes[i])
const end = performance.now()
const states = Array.from({ length: recovered.size }, (_, id) => recovered.get(id)).join('')
console.log(
  JSON.stringify({
    ms: end - start,
    recovery: end - restarting,
    storage,
    receipt,
    cancel,
    states,
    duplicate,
    conflict,
  }),
)
