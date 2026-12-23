import { createHash } from 'node:crypto'
import fs, { constants } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { z } from 'zod'
import type { Asset, Canvas, Graph, Job, Reply, Workspace } from '../../shared/model.ts'
import type { CanvasVersion, RunSnapshot } from '../../shared/history.ts'
import type { ReelMedia, ReelRun } from '../../shared/reels.ts'

const database = 'nodeloom.sqlite'
const imageFolders = ['originals', 'thumbnails']
const stat = (path: string) => fs.lstatSync(path, { throwIfNoEntry: false })

function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function directory(path: string) {
  const local = process.platform === 'darwin' ? path.replace(/^\/(tmp|var)(?=\/|$)/, '/private/$1') : path
  for (let parent = local; parent !== dirname(parent); parent = dirname(parent)) {
    requireValid(stat(parent)?.isDirectory(), 'Expected a directory at ' + parent)
  }
  return fs.realpathSync(local)
}

function regular(path: string) {
  const file = stat(path)
  requireValid(file && file.isFile(), 'Missing or unsafe file: ' + path)
  return file
}

// Never open the live database with SQLite. Even read-only WAL access can create sidecars.
function digest(path: string, copy?: string) {
  regular(path)
  const hash = createHash('sha256')
  const input = fs.openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const output = copy ? fs.openSync(copy, 'wx', 0o600) : undefined
    try {
      const bytes = Buffer.allocUnsafe(Math.min(fs.fstatSync(input).size, 1024 * 1024))
      for (;;) {
        const size = fs.readSync(input, bytes)
        if (!size) break
        const chunk = bytes.subarray(0, size)
        hash.update(chunk)
        if (output !== undefined) fs.writeFileSync(output, chunk)
      }
      if (output !== undefined) fs.fsyncSync(output)
    } finally {
      if (output !== undefined) fs.closeSync(output)
    }
  } finally {
    fs.closeSync(input)
  }
  return hash.digest('hex')
}

function snapshot(dir: string, copy?: string) {
  const db = join(dir, database)
  requireValid(!stat(db + '-journal'), 'A rollback journal exists. Recover and stop the app before copying.')
  const main = digest(db, copy)
  return main + (stat(db + '-wal') ? digest(db + '-wal', copy && copy + '-wal') : '')
}

function inspect(db: DatabaseSync) {
  db.exec('PRAGMA trusted_schema=OFF')
  requireValid(
    db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok',
    'SQLite integrity check failed',
  )
  requireValid(!db.prepare('PRAGMA foreign_key_check').get(), 'Foreign key check failed')
  const schema = db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all()
  const hash = createHash('sha256').update(JSON.stringify(schema))
  hash.update(JSON.stringify(db.prepare('PRAGMA user_version').get()))
  const counts: Record<string, number> = {}
  for (const row of schema) {
    if (row.type !== 'table') continue
    const name = String(row.name)
    requireValid(/^[a-zA-Z0-9_]+$/.test(name), 'Unexpected SQLite table name')
    hash.update(name)
    let count = 0
    for (const record of db
      .prepare('SELECT rowid AS migration_row, * FROM "' + name + '" ORDER BY rowid')
      .iterate()) {
      hash.update(JSON.stringify(record))
      count++
    }
    counts[name] = count
  }
  return { counts, fingerprint: hash.digest('hex') }
}

function checkRecords(db: DatabaseSync, counts: Record<string, number>, files: Map<string, number>) {
  const assets = new Set<string>()
  const jobs = new Set(
    db
      .prepare('SELECT id FROM jobs')
      .all()
      .map((row) => row.id),
  )
  const versions = new Set(
    counts.canvas_versions
      ? db
          .prepare('SELECT id FROM canvas_versions')
          .all()
          .map((row) => row.id)
      : [],
  )
  for (const row of db.prepare('SELECT id, hash, format, bytes, metadata FROM assets').iterate()) {
    const asset: Asset & { jobId?: string } = JSON.parse(String(row.metadata))
    requireValid(asset.id === row.id, 'Asset ID mismatch')
    requireValid(
      /^[a-f0-9]{64}$/.test(String(row.hash)) && ['png', 'jpeg', 'webp'].includes(String(row.format)),
      'Invalid image key',
    )
    if (asset.jobId) requireValid(jobs.has(asset.jobId), 'Asset refers to a missing job')
    const original = join('originals', row.hash + '.' + row.format)
    const thumb = join('thumbnails', row.hash + '.webp')
    requireValid(
      files.get(original) === row.bytes && files.has(thumb),
      'Missing asset or wrong size: ' + asset.id,
    )
    assets.add(asset.id)
  }

  function image(id: string | undefined) {
    if (id !== undefined) requireValid(assets.has(id), 'Missing asset reference: ' + id)
  }
  if (counts.reel_runs) {
    for (const row of db.prepare('SELECT id,data FROM reel_runs').iterate()) {
      const run: ReelRun = JSON.parse(String(row.data))
      requireValid(run.id === row.id, 'Reel run ID mismatch')
      image(run.draft.faceId)
      image(run.draft.bodyId)
      const video = (id: string) => files.has(join('reels', z.uuid().parse(id) + '.mp4'))
      requireValid(video(run.draft.mediaId), 'Missing reel reference')
      if (run.state === 'done') requireValid(run.result && video(run.result.id), 'Missing reel result')
    }
  }
  function graph(g: Graph) {
    const ids = new Set(g.nodes.map((n) => n.id))
    requireValid(ids.size === g.nodes.length, 'Duplicate node ID')
    for (const edge of g.edges)
      requireValid(ids.has(edge.source) && ids.has(edge.target), 'Disconnected edge: ' + edge.id)
    for (const { data, parentId } of g.nodes) {
      if (parentId) requireValid(ids.has(parentId), 'Missing node group')
      image(data.assetId)
      image(data.pinnedInput)
      image(data.selected)
      data.batch?.forEach(image)
      data.history?.forEach(image)
      if (data.kind === 'generate' || data.kind === 'upscale') data.partial?.outputs.flat().forEach(image)
    }
  }
  for (const row of db.prepare('SELECT value FROM workspace').iterate()) {
    const workspace: Workspace = JSON.parse(String(row.value))
    requireValid(
      workspace.canvases.some((c) => c.id === workspace.active),
      'Missing active canvas',
    )
    requireValid(
      new Set(workspace.canvases.map((c) => c.id)).size === workspace.canvases.length,
      'Duplicate canvas ID',
    )
    for (const canvas of workspace.canvases) {
      if (canvas.versionId) requireValid(versions.has(canvas.versionId), 'Missing source version')
      graph(canvas)
    }
    workspace.templates.forEach(graph)
    workspace.profiles?.forEach((profile) => profile.assetIds.forEach(image))
  }
  if (counts.canvas_versions) {
    for (const row of db.prepare('SELECT id,metadata,canvas FROM canvas_versions').iterate()) {
      const version: CanvasVersion = JSON.parse(String(row.metadata))
      const canvas: Canvas = JSON.parse(String(row.canvas))
      requireValid(version.id === row.id && version.canvasId === canvas.id, 'Version ID mismatch')
      if (version.parentId) requireValid(versions.has(version.parentId), 'Missing parent version')
      image(version.preview)
      graph(canvas)
    }
  }
  for (const row of db.prepare('SELECT id,request,reply FROM jobs').iterate()) {
    const job: Job = JSON.parse(String(row.request))
    requireValid(job.id === row.id, 'Job ID mismatch')
    job.images.forEach(image)
    if (row.reply) {
      const reply: Reply = JSON.parse(String(row.reply))
      reply.assets.forEach((asset) => image(asset.id))
    }
  }
  if (counts.job_snapshots) {
    const snapshots = db.prepare(
      'SELECT snapshot, request FROM job_snapshots JOIN jobs ON jobs.id=job_snapshots.job',
    )
    for (const row of snapshots.iterate()) {
      const saved: RunSnapshot = JSON.parse(String(row.snapshot))
      const job: Job = JSON.parse(String(row.request))
      requireValid(
        saved.graph.nodes.some((n) => n.id === job.node && n.data.kind === job.kind),
        'Missing snapshot target',
      )
      if (saved.lane) {
        const { node, asset } = saved.lane
        requireValid(
          job.images.includes(asset) &&
            saved.graph.nodes.some((n) => n.id === node && n.data.batch?.includes(asset)),
          'Invalid snapshot lane',
        )
      }
      graph(saved.graph)
    }
  }
}

function inventory(dir: string) {
  const files = new Map<string, number>()
  for (const folder of imageFolders) {
    const path = directory(join(dir, folder))
    for (const name of fs.readdirSync(path).sort()) {
      if (!/^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(name)) continue
      const file = regular(join(path, name))
      requireValid(file.size > 0, 'Empty image: ' + name)
      files.set(join(folder, name), file.size)
    }
  }
  return files
}

function addReelFiles(db: DatabaseSync, source: string, files: Map<string, number>) {
  const dir = directory(join(source, 'reels'))
  for (const row of db.prepare('SELECT id,data FROM reel_media').iterate()) {
    const item: ReelMedia = JSON.parse(String(row.data))
    const id = z.uuid().parse(row.id)
    requireValid(
      item.id === id && ['video', 'generated', 'export', 'music'].includes(item.kind),
      'Invalid reel media record',
    )
    const name = id + (item.kind === 'music' ? '.m4a' : '.mp4')
    const file = regular(join(dir, name))
    requireValid(file.size > 0, 'Empty reel file: ' + name)
    files.set(join('reels', name), file.size)
  }
}

function pending(stage: string, source: string, folders: string[]) {
  const marker = join(stage, 'origin')
  const payload = join(stage, 'data')
  if (!stat(stage)) {
    const preparing = fs.mkdtempSync(stage + '.init-')
    fs.writeFileSync(join(preparing, 'origin'), source, { mode: 0o600, flush: true })
    fs.renameSync(preparing, stage)
  }
  directory(stage)
  regular(marker)
  requireValid(fs.readFileSync(marker, 'utf8') === source, 'Another migration owns this staging directory')
  for (const path of [payload, ...folders.map((f) => join(payload, f))]) {
    if (!stat(path)) fs.mkdirSync(path, { mode: 0o700 })
    directory(path)
  }
  return payload
}

function independent(from: string, to: string) {
  const original = regular(from)
  const copy = regular(to)
  requireValid(original.dev !== copy.dev || original.ino !== copy.ino, 'Target shares a file with the source')
}

async function verifyFiles(
  source: string,
  dest: string | undefined,
  folders: string[],
  files: Map<string, number>,
  temporary: string,
  verify: boolean,
) {
  if (dest) {
    for (const folder of folders) {
      const path = directory(join(dest, folder))
      for (const name of fs.readdirSync(path))
        requireValid(files.has(join(folder, name)), 'Unexpected destination image: ' + name)
    }
  }
  let copied = 0
  for (const name of files.keys()) {
    const from = join(source, name)
    const to = dest && join(dest, name)
    const copy = to && !verify && !stat(to)
    const checksum = digest(from, copy ? temporary : undefined)
    if (dirname(name) === 'originals') {
      requireValid(checksum === basename(name).split('.')[0], 'Corrupt original: ' + name)
    } else if (dirname(name) === 'thumbnails') {
      const thumbnail = sharp(from, { limitInputPixels: 640 * 640, failOn: 'warning' })
      requireValid((await thumbnail.metadata()).format === 'webp', 'Invalid thumbnail: ' + name)
      await thumbnail.resize(1, 1).raw().toBuffer()
    }
    if (!to) continue
    if (copy) {
      fs.linkSync(temporary, to)
      fs.unlinkSync(temporary)
      copied++
    }
    independent(from, to)
    const kind = dirname(name) === 'reels' ? 'media' : 'image'
    requireValid(digest(to) === checksum, 'Destination ' + kind + ' differs: ' + name)
  }
  return copied
}

export async function migrate(input: string, output: string, mode: 'copy' | 'verify' | 'check' = 'copy') {
  const source = directory(resolve(input))
  const parent = directory(dirname(resolve(output)))
  const target = join(parent, basename(resolve(output)))
  const stage = target + '.nodeloom-transfer'
  requireValid(
    ![target, stage].some(
      (path) => (path + sep).startsWith(source + sep) || (source + sep).startsWith(path + sep),
    ),
    'Migration paths must be separate',
  )
  const verify = mode === 'verify' || !!stat(target)
  if (verify) directory(target)
  const files = inventory(source)
  const dbPath = join(source, database)
  const dbBytes = regular(dbPath).size + (stat(dbPath + '-wal')?.size ?? 0)
  const space = fs.statfsSync(parent)
  const availableBytes = space.bavail * space.bsize
  requireValid(availableBytes >= dbBytes * 4, 'Insufficient free space for database snapshot')

  const scratch = fs.mkdtempSync(join(parent, '.nodeloom-snapshot-'))
  try {
    const saved = join(scratch, 'source.sqlite')
    const before = snapshot(source, saved)
    const db = new DatabaseSync(saved)
    try {
      const records = inspect(db)
      if (records.counts.reel_media) addReelFiles(db, source, files)
      checkRecords(db, records.counts, files)
      const folders = records.counts.reel_media ? [...imageFolders, 'reels'] : imageFolders
      const bytes = [...files.values()].reduce((sum, size) => sum + size, 0)
      const retained = !verify && mode === 'copy' && stat(stage) ? pending(stage, source, folders) : undefined
      const remaining = retained
        ? [...files].reduce((sum, [file, size]) => sum + (stat(join(retained, file))?.isFile() ? 0 : size), 0)
        : bytes
      const requiredBytes = dbBytes * 4 + (verify ? 0 : remaining)
      requireValid(
        availableBytes >= requiredBytes,
        'Insufficient free space. Required bytes: ' + requiredBytes,
      )
      const report = { ...records, files: files.size, bytes, requiredBytes, availableBytes }
      const dest = verify
        ? target
        : mode === 'check'
          ? undefined
          : (retained ?? pending(stage, source, folders))
      const copied = await verifyFiles(source, dest, folders, files, join(scratch, 'file'), verify)
      if (!dest) {
        requireValid(snapshot(source) === before, 'Source changed. Stop the server and retry.')
        return { status: 'checked', ...report }
      }

      const destination = join(dest, database)
      if (!verify && !stat(destination)) {
        const copy = join(scratch, 'backup.sqlite')
        await backup(db, copy)
        fs.linkSync(copy, destination)
        fs.unlinkSync(copy)
      }
      independent(dbPath, destination)
      const candidate = join(scratch, 'target.sqlite')
      snapshot(dest, candidate)
      const result = new DatabaseSync(candidate)
      try {
        requireValid(inspect(result).fingerprint === records.fingerprint, 'Destination database differs')
      } finally {
        result.close()
      }
      requireValid(snapshot(source) === before, 'Source changed. Stop the server and retry.')
      if (!verify) {
        for (const name of fs.readdirSync(dest))
          requireValid([database, ...folders].includes(name), 'Unexpected file in staging')
        requireValid(
          fs.readdirSync(stage).every((name) => name === 'data' || name === 'origin'),
          'Unexpected file in transfer directory',
        )
        requireValid(!stat(target), 'Destination appeared during copy')
        fs.renameSync(dest, target)
        fs.unlinkSync(join(stage, 'origin'))
        fs.rmdirSync(stage)
      }
      return { status: verify ? 'verified' : 'copied', copied, ...report }
    } finally {
      db.close()
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}
