import { migrate } from './storage/migration.ts'

const args = process.argv.slice(2)
const option = args[0]?.startsWith('--') ? args.shift() : undefined
if (args.length !== 2 || (option && option !== '--verify' && option !== '--check')) {
  console.error('Usage: node server/migrate.ts [--check|--verify] <source> <target>')
  process.exitCode = 2
} else {
  try {
    const mode = option === '--verify' ? 'verify' : option === '--check' ? 'check' : 'copy'
    const result = await migrate(args[0], args[1], mode)
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    const reason =
      error instanceof SyntaxError
        ? 'Invalid JSON in the source database.'
        : error instanceof Error
          ? error.message
          : String(error)
    console.error('Migration stopped.', reason)
    process.exitCode = 1
  }
}
