import { readFileSync } from 'node:fs'
import {
  evaluateTemporalReplay,
  runBenchmarkSuite,
  type RankingMetrics,
  type TemporalReplayResult,
} from '../src/lib/recommenderEval'
import type { SwipeRecord } from '../src/types'

interface CliArgs {
  filePath: string | null
  shared: boolean
  userId?: string
  trainRatio: number
  k: number
  json: boolean
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    filePath: null,
    shared: false,
    trainRatio: 0.8,
    k: 10,
    json: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === '--shared') {
      args.shared = true
    } else if (token === '--json') {
      args.json = true
    } else if (token === '--user') {
      const next = argv[++i]
      if (!next) throw new Error('Missing value for --user')
      args.userId = next
    } else if (token === '--train-ratio') {
      const next = Number(argv[++i])
      if (!Number.isFinite(next) || next <= 0 || next >= 1) {
        throw new Error('--train-ratio must be a number between 0 and 1 (e.g. 0.8)')
      }
      args.trainRatio = next
    } else if (token === '--k') {
      const next = Number(argv[++i])
      if (!Number.isFinite(next) || next < 1) {
        throw new Error('--k must be a positive integer (e.g. 10)')
      }
      args.k = Math.floor(next)
    } else if (token.startsWith('--')) {
      throw new Error(`Unknown flag: ${token}`)
    } else if (!args.filePath) {
      args.filePath = token
    } else {
      throw new Error(`Unexpected extra argument: ${token}`)
    }
  }

  return args
}

function fmt(val: number | null, digits = 3): string {
  return val === null ? '  n/a ' : val.toFixed(digits)
}

function fmtDelta(val: number | null, digits = 3): string {
  if (val === null) return 'n/a'
  const sign = val >= 0 ? '+' : ''
  return `${sign}${val.toFixed(digits)}`
}

function fmtCell(value: number | null, base: number | null, delta: number | null): string {
  return `${fmt(value)} (${fmt(base)} / ${fmtDelta(delta)})`
}

function padRight(str: string, len: number): string {
  return str.length >= len ? str : str + ' '.repeat(len - str.length)
}

function padLeft(str: string, len: number): string {
  return str.length >= len ? str : ' '.repeat(len - str.length) + str
}

function formatRow(
  label: string,
  split: string,
  personalized: RankingMetrics,
  baseline: RankingMetrics,
  delta: RankingMetrics
): string {
  return [
    padRight(label, 28),
    padLeft(split, 9),
    padLeft(fmtCell(personalized.rocAuc, baseline.rocAuc, delta.rocAuc), 24),
    padLeft(fmtCell(personalized.ndcgAtK, baseline.ndcgAtK, delta.ndcgAtK), 24),
    padLeft(fmt(personalized.precisionAtK), 7),
    padLeft(fmt(personalized.averagePrecision), 7),
  ].join('  ')
}

function printHeader(k: number) {
  const header = [
    padRight('Scenario', 28),
    padLeft('Tr/Te', 9),
    padLeft('ROC-AUC (base / delta)', 24),
    padLeft(`NDCG@${k} (base / delta)`, 24),
    padLeft(`P@${k}`, 7),
    padLeft('MAP', 7),
  ].join('  ')
  console.log(header)
  console.log('-'.repeat(header.length))
}

function printRealResult(filePath: string, result: TemporalReplayResult) {
  console.log(`Swiper Recommender Evaluation (Real Data: ${filePath})`)
  console.log(
    `User: ${result.targetUserId || '(none)'}  Shared: ${result.isShared ? 'yes' : 'no'}  ` +
      `Holdout: ${result.testLikes} likes / ${result.testWatchlist} watchlist / ${result.testDislikes} dislikes\n`
  )
  printHeader(result.k)
  console.log(
    formatRow(
      result.targetUserId || 'dataset',
      `${result.trainCount}/${result.testCount}`,
      result.personalized,
      result.baseline,
      result.delta
    )
  )
}

function loadSwipesFromFile(filePath: string): SwipeRecord[] {
  const rawText = readFileSync(filePath, 'utf8')
  const parsed = JSON.parse(rawText) as unknown
  if (Array.isArray(parsed)) return parsed as SwipeRecord[]
  if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { swipes?: unknown }).swipes)
  ) {
    return (parsed as { swipes: SwipeRecord[] }).swipes
  }
  throw new Error('JSON must be an array of SwipeRecord objects or { "swipes": [...] }')
}

function main() {
  let args: CliArgs
  try {
    args = parseArgs(Bun.argv.slice(2))
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
    console.error(
      'Usage: bun run eval [path/to/swipes.json] [--shared] [--user <id>] [--train-ratio 0.8] [--k 10] [--json]'
    )
    process.exit(1)
  }

  if (args.filePath) {
    let swipes: SwipeRecord[]
    try {
      swipes = loadSwipesFromFile(args.filePath)
    } catch (err) {
      console.error(`Failed to load "${args.filePath}": ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    }
    const result = evaluateTemporalReplay({
      swipes,
      targetUserId: args.userId,
      trainRatio: args.trainRatio,
      k: args.k,
      isShared: args.shared,
    })
    if (args.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      printRealResult(args.filePath, result)
    }
    return
  }

  const suite = runBenchmarkSuite({ trainRatio: args.trainRatio, k: args.k })
  if (args.json) {
    console.log(JSON.stringify(suite, null, 2))
    return
  }

  console.log(
    `Swiper Recommender Evaluation (Synthetic Benchmark, trainRatio=${suite.trainRatio}, k=${suite.k})\n`
  )
  printHeader(suite.k)
  for (const s of suite.scenarios) {
    console.log(
      formatRow(
        s.name,
        `${s.result.trainCount}/${s.result.testCount}`,
        s.result.personalized,
        s.result.baseline,
        s.result.delta
      )
    )
  }
  const dividerLen = 28 + 2 + 9 + 2 + 24 + 2 + 24 + 2 + 7 + 2 + 7
  console.log('-'.repeat(dividerLen))
  console.log(
    formatRow(
      'Macro Average',
      '-',
      suite.summary.personalized,
      suite.summary.baseline,
      suite.summary.delta
    )
  )
}

main()
