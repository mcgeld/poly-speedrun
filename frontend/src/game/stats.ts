/**
 * Daily puzzle numbering and the player's stats, kept in localStorage.
 *
 * Everything uses the player's LOCAL calendar, so the puzzle changes at local midnight.
 * Day counts compare calendar dates via Date.UTC, so daylight-saving changes can't shift them.
 */

const STORAGE_KEY = 'polySpeedrunStats_v1'

/** Launch day, puzzle #1 (local date). */
const EPOCH = { y: 2026, m: 12, d: 15 }

const pad = (n: number) => String(n).padStart(2, '0')

/** Local date as YYYY-MM-DD: the deterministic daily seed. */
export function localDateKey(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** 1 on the launch day, 2 the day after, and so on (local calendar days). */
export function dailyPuzzleNumber(now = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const launch = Date.UTC(EPOCH.y, EPOCH.m - 1, EPOCH.d)
  return Math.round((today - launch) / 86_400_000) + 1
}

/** The local calendar date of a puzzle number. */
export function puzzleDate(n: number): Date {
  return new Date(EPOCH.y, EPOCH.m - 1, EPOCH.d + n - 1)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A puzzle's date as shown to players, e.g. "Dec 15, 2026": unambiguous in every country (unlike
 * 12/15/26 vs 15/12/26), and fixed English so shared results read the same everywhere.
 */
export function puzzleDateLabel(n: number): string {
  const d = puzzleDate(n)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

/** Milliseconds until the next local midnight. */
export function msUntilNextPuzzle(now = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return Math.max(0, next.getTime() - now.getTime())
}

export interface TodayResult {
  puzzleNumber: number
  totalMs: number
  splitsMs: [number, number, number]
  isNewPB: boolean
}

export interface Stats {
  currentStreak: number
  maxStreak: number
  lastCompletedPuzzleNumber: number | null
  gamesPlayed: number
  personalBestMs: number | null
  todayResult: TodayResult | null
}

export const emptyStats = (): Stats => ({
  currentStreak: 0,
  maxStreak: 0,
  lastCompletedPuzzleNumber: null,
  gamesPlayed: 0,
  personalBestMs: null,
  todayResult: null,
})

const int = (v: unknown, fallback = 0) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fallback)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/** Reads stats, repairing anything malformed instead of throwing it away wholesale. */
export function loadStats(): Stats {
  let raw: unknown = null
  try {
    raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
  } catch {
    raw = null
  }
  if (!raw || typeof raw !== 'object') return emptyStats()
  const r = raw as Record<string, unknown>
  const t = r.todayResult as Record<string, unknown> | null | undefined
  const splits = Array.isArray(t?.splitsMs) ? (t.splitsMs as unknown[]) : []
  const todayResult: TodayResult | null =
    t && Number.isInteger(t.puzzleNumber) && num(t.totalMs) && splits.length === 3 && splits.every((s) => num(s))
      ? {
          puzzleNumber: t.puzzleNumber as number,
          totalMs: t.totalMs as number,
          splitsMs: splits as [number, number, number],
          isNewPB: t.isNewPB === true,
        }
      : null
  return {
    currentStreak: int(r.currentStreak),
    maxStreak: int(r.maxStreak),
    lastCompletedPuzzleNumber: Number.isInteger(r.lastCompletedPuzzleNumber)
      ? (r.lastCompletedPuzzleNumber as number)
      : null,
    gamesPlayed: int(r.gamesPlayed),
    personalBestMs: num(r.personalBestMs),
    todayResult,
  }
}

export function saveStats(stats: Stats) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stats))
  } catch {
    /* storage full or blocked (private mode): the run still plays, it just isn't kept */
  }
}

/** On load: a streak survives only if yesterday's (or today's) daily was completed. */
export function expireStreak(stats: Stats, puzzleNumber: number): Stats {
  const last = stats.lastCompletedPuzzleNumber
  if (stats.currentStreak > 0 && (last === null || last < puzzleNumber - 1)) {
    return { ...stats, currentStreak: 0 }
  }
  return stats
}

/** Today's official result, if today's daily has already been completed. */
export function completedToday(stats: Stats, puzzleNumber: number): TodayResult | null {
  return stats.lastCompletedPuzzleNumber === puzzleNumber && stats.todayResult?.puzzleNumber === puzzleNumber
    ? stats.todayResult
    : null
}

/* ------------------------------------------------------------------ practice */

const PRACTICE_KEY = 'polySpeedrunPractice_v1'

/** Lifetime practice totals. Practice never touches the daily streak or PB. */
export interface PracticeStats {
  runsCompleted: number
  bestMs: number | null
  /** Sum of every completed run's time, for the average. */
  totalMs: number
}

export function loadPracticeStats(): PracticeStats {
  let r: Record<string, unknown> = {}
  try {
    const raw = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? 'null')
    if (raw && typeof raw === 'object') r = raw
  } catch {
    /* malformed: start over */
  }
  return { runsCompleted: int(r.runsCompleted), bestMs: num(r.bestMs), totalMs: num(r.totalMs) ?? 0 }
}

/** Adds a completed practice run, saves it, and returns the new totals. */
export function recordPractice(p: PracticeStats, totalMs: number): PracticeStats {
  const next = {
    runsCompleted: p.runsCompleted + 1,
    bestMs: p.bestMs === null ? totalMs : Math.min(p.bestMs, totalMs),
    totalMs: p.totalMs + totalMs,
  }
  try {
    localStorage.setItem(PRACTICE_KEY, JSON.stringify(next))
  } catch {
    /* storage blocked: kept for this visit only */
  }
  return next
}

/** Records a completed daily run. Never overwrites a daily that was already completed. */
export function recordDaily(stats: Stats, puzzleNumber: number, splitsMs: number[]): Stats {
  if (completedToday(stats, puzzleNumber)) return stats
  const totalMs = splitsMs.reduce((a, b) => a + b, 0)
  const currentStreak = stats.lastCompletedPuzzleNumber === puzzleNumber - 1 ? stats.currentStreak + 1 : 1
  const isNewPB = stats.personalBestMs === null || totalMs < stats.personalBestMs
  return {
    currentStreak,
    maxStreak: Math.max(stats.maxStreak, currentStreak),
    lastCompletedPuzzleNumber: puzzleNumber,
    gamesPlayed: stats.gamesPlayed + 1,
    personalBestMs: isNewPB ? totalMs : stats.personalBestMs,
    todayResult: {
      puzzleNumber,
      totalMs,
      splitsMs: [splitsMs[0], splitsMs[1], splitsMs[2]],
      isNewPB,
    },
  }
}
