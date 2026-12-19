import { useCallback, useEffect, useRef, useState } from 'react'
import { Engine, type EngineState } from './game/engine'
import { ROUNDS } from './game/sculpture'
import { MARK_SVG } from './brand/markSvg'
import { renderShareCard, shareResult, type ShareOutcome, type Tile } from './game/shareCard'
import {
  completedToday,
  dailyPuzzleNumber,
  expireStreak,
  loadPracticeStats,
  loadStats,
  localDateKey,
  msUntilNextPuzzle,
  puzzleDateLabel,
  recordDaily,
  recordPractice,
  saveStats,
  type Stats,
} from './game/stats'
import { copyText, loadFriends, loadNews, saveFriends, saveNews, submitResult, syncFriends, todayStandings, type Friend, type FriendResult, type FriendSort } from './game/friends'
import { AcceptInvite, FriendsPage } from './Friends'

type Mode = 'daily' | 'practice'

const SITE = 'polyspeedrun.com'
const pad = (n: number) => String(n).padStart(2, '0')
const secs = (ms: number) => (ms / 1000).toFixed(2)
const clock = (ms: number) => `${secs(ms).padStart(5, '0')}s`
const tileKind = (ms: number, round: number): Tile => {
  const { green, yellow } = ROUNDS[round]
  return ms <= green * 1000 ? 'green' : ms <= yellow * 1000 ? 'yellow' : 'red'
}
const TILE_EMOJI: Record<Tile, string> = { green: '🟩', yellow: '🟨', red: '🟥' }
const tile = (ms: number, round: number) => TILE_EMOJI[tileKind(ms, round)]
const shareSplits = (splits: number[]) =>
  splits.map((ms, i) => ({ ms, tile: tileKind(ms, i), name: ROUNDS[i].label }))
const SHARE_LABEL: Partial<Record<ShareOutcome, string>> = {
  shared: 'Shared ✓',
  'copied-image': 'Image copied ✓',
  'copied-text': 'Copied ✓',
  failed: "Couldn't share",
}
const countdown = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}
const randomSeed = () => Math.random().toString(36).slice(2, 8)
const splitLines = (splits: number[]) =>
  splits.map((s, i) => `${tile(s, i)} Shape ${i + 1}: ${secs(s)}s`)

interface PracticeResult {
  seed: string
  splits: number[]
  total: number
}

/**
 * Whether the player is using touch or a mouse right now. A first guess from the device, then
 * whatever they last moved or pressed with: a touchscreen laptop reports a touch screen even
 * while it is driven by its trackpad or mouse.
 */
function useTouchInput(): boolean {
  const [touch, setTouch] = useState(
    () => typeof matchMedia === 'function' && !matchMedia('(hover: hover) and (pointer: fine)').matches,
  )
  useEffect(() => {
    const onPointer = (e: PointerEvent) => setTouch(e.pointerType === 'touch')
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onPointer, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [])
  return touch
}

function initialStats(puzzle: number): Stats {
  const loaded = loadStats()
  const stats = expireStreak(loaded, puzzle)
  if (stats !== loaded) saveStats(stats)
  return stats
}

export default function App() {
  const urlSeed = new URLSearchParams(location.search).get('seed')
  const [now, setNow] = useState(() => new Date())
  const [puzzle, setPuzzle] = useState(() => dailyPuzzleNumber())
  const [stats, setStats] = useState(() => initialStats(dailyPuzzleNumber()))
  const touchInput = useTouchInput()
  const [mode, setMode] = useState<Mode>(urlSeed ? 'practice' : 'daily')
  const [practiceSeed, setPracticeSeed] = useState(urlSeed?.slice(0, 32) || randomSeed())
  const [practiceResult, setPracticeResult] = useState<PracticeResult | null>(null)
  const [statsOpen, setStatsOpen] = useState(false)
  // The stats panel the streak button opens, over whichever screen is showing.
  const [panelOpen, setPanelOpen] = useState(false)
  const [practiceStats, setPracticeStats] = useState(loadPracticeStats)
  const [state, setState] = useState<EngineState | null>(null)
  const [seedOpen, setSeedOpen] = useState(false)
  const [seedDraft, setSeedDraft] = useState('')
  const [shareStatus, setShareStatus] = useState<ShareOutcome | null>(null)
  const [shareImage, setShareImage] = useState<File | null>(null)
  const [seedCopied, setSeedCopied] = useState(false)
  const seedCopiedTimer = useRef(0)
  const [litPulse, setLitPulse] = useState(0)
  const [friends, setFriends] = useState<Friend[]>(loadFriends)
  const [friendResults, setFriendResults] = useState<Record<string, FriendResult>>({})
  const [friendsLoaded, setFriendsLoaded] = useState(false)
  const [friendsLoading, setFriendsLoading] = useState(false)
  const [friendsError, setFriendsError] = useState('')
  const [news, setNews] = useState<string[]>(loadNews)
  const [friendsOpen, setFriendsOpen] = useState(false)
  // "X accepted your invite" names shown on the open friends page; they count as seen once shown.
  const [pageNews, setPageNews] = useState<string[]>([])
  const friendsOpenRef = useRef(false)
  const [friendSort, setFriendSort] = useState<FriendSort>('time')
  const [inviteToken, setInviteToken] = useState(() => new URLSearchParams(location.search).get('invite'))

  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  // Latest values for engine callbacks and timers, which outlive a single render.
  const live = useRef({ mode, puzzle, stats, practiceSeed, runPuzzle: puzzle, phase: 'ready', overlay: false })
  useEffect(() => {
    live.current.mode = mode
    live.current.puzzle = puzzle
    live.current.stats = stats
    live.current.practiceSeed = practiceSeed
    live.current.phase = state?.phase ?? 'ready'
    live.current.overlay = friendsOpen || panelOpen || !!inviteToken
  })

  const today = completedToday(stats, puzzle)

  /** Fetches friends' latest results (and picks up anyone who accepted an invite). */
  const refreshFriends = useCallback(async () => {
    setFriendsLoading(true)
    try {
      const sync = await syncFriends()
      setFriends(sync.friends)
      setFriendResults(sync.results)
      if (friendsOpenRef.current && sync.news.length) {
        setPageNews((shown) => [...shown, ...sync.news])
        saveNews([])
        setNews([])
      } else {
        setNews(sync.news)
      }
      setFriendsError('')
      setFriendsLoaded(true)
    } catch (e) {
      setFriendsError((e as Error).message)
    } finally {
      setFriendsLoading(false)
    }
  }, [])

  /** Sends today's result if it hasn't reached the server yet, then refreshes friends. */
  const submitAndRefresh = useCallback(async (s: Stats) => {
    await submitResult(s).catch(() => {
      /* offline: retried on the next visit */
    })
    await refreshFriends()
  }, [refreshFriends])

  useEffect(() => {
    submitAndRefresh(live.current.stats)
  }, [submitAndRefresh])

  const openFriends = (sort: FriendSort = friendSort) => {
    setFriendSort(sort)
    setPanelOpen(false)
    setSeedOpen(false)
    setFriendsOpen(true)
    friendsOpenRef.current = true
    setPageNews(news)
    saveNews([])
    setNews([])
    refreshFriends()
  }
  const closeFriends = () => {
    setFriendsOpen(false)
    friendsOpenRef.current = false
    setPageNews([])
  }
  const renameFriend = (pid: string, name: string) => {
    const next = friends.map((f) => (f.pid === pid ? { ...f, name } : f))
    saveFriends(next)
    setFriends(next)
  }
  const removeFriend = (pid: string) => {
    const next = friends.filter((f) => f.pid !== pid)
    saveFriends(next)
    setFriends(next)
  }

  /** Load the run for a mode: today's daily (locked if already completed) or a practice seed. */
  const loadRun = useCallback((m: Mode, seed: string, puzzleNo: number) => {
    const engine = engineRef.current
    if (!engine) return
    setPracticeResult(null)
    setShareStatus(null)
    const url = new URL(location.href)
    if (m === 'practice') {
      url.searchParams.set('seed', seed)
      engine.start(`practice:${seed}`)
    } else {
      url.searchParams.delete('seed')
      const key = `daily:${localDateKey()}`
      const done = completedToday(live.current.stats, puzzleNo)
      live.current.runPuzzle = puzzleNo
      if (done) {
        engine.showSolved(key, done.totalMs)
        setStatsOpen(true)
      } else {
        engine.start(key)
      }
    }
    history.replaceState(null, '', url)
  }, [])

  const handleFinish = useCallback((splits: number[]) => {
    const l = live.current
    if (l.mode === 'practice') {
      const total = splits.reduce((a, b) => a + b, 0)
      setPracticeResult({ seed: l.practiceSeed, splits, total })
      setPracticeStats((p) => recordPractice(p, total))
      return
    }
    const next = recordDaily(l.stats, l.runPuzzle, splits)
    if (next !== l.stats) {
      saveStats(next)
      live.current.stats = next
      setStats(next)
      setLitPulse((n) => n + 1)
      submitAndRefresh(next)
    }
    setShareStatus(null)
    setStatsOpen(true)
  }, [setPracticeResult, setPracticeStats, setStats, setLitPulse, setShareStatus, setStatsOpen, submitAndRefresh])

  useEffect(() => {
    const engine = new Engine(hostRef.current!, {
      onState: setState,
      onTime: (ms) => {
        if (timeRef.current) timeRef.current.textContent = clock(ms)
      },
      onFinish: handleFinish,
    })
    engineRef.current = engine
    if (import.meta.env.DEV) Object.assign(window, { __poly: engine })
    loadRun(live.current.mode, live.current.practiceSeed, live.current.puzzle)
    return () => {
      engine.dispose()
      engineRef.current = null
    }
  }, [handleFinish, loadRun])

  // One clock for the countdown, and the switch to a new puzzle at local midnight.
  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date()
      setNow(d)
      const n = dailyPuzzleNumber(d)
      const l = live.current
      if (n === l.puzzle) return
      l.puzzle = n
      setPuzzle(n)
      const expired = expireStreak(l.stats, n)
      if (expired !== l.stats) {
        saveStats(expired)
        l.stats = expired
        setStats(expired)
      }
      // Don't pull a daily run out from under someone mid-attempt; it still counts for its own day.
      if (l.mode === 'daily' && l.phase !== 'playing' && l.phase !== 'snapping' && l.phase !== 'transition') {
        setStatsOpen(false)
        loadRun('daily', l.practiceSeed, n)
      }
    }, 1000)
    return () => clearInterval(id)
  }, [loadRun])

  const goDaily = () => {
    setSeedOpen(false)
    setMode('daily')
    live.current.mode = 'daily'
    loadRun('daily', practiceSeed, puzzle)
  }
  const goPractice = (seed = randomSeed()) => {
    setSeedOpen(false)
    setStatsOpen(false)
    setMode('practice')
    setPracticeSeed(seed)
    live.current.mode = 'practice'
    live.current.practiceSeed = seed
    loadRun('practice', seed, puzzle)
  }
  const restartPractice = () => goPractice(practiceSeed)

  // iOS Safari ignores CSS for pinch-zoom; its proprietary gesture events can be cancelled.
  // Text selection (and with it the long-press magnifier) is blocked everywhere but inputs.
  useEffect(() => {
    const block = (e: Event) => e.preventDefault()
    const blockSelect = (e: Event) => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault()
    }
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, block, { passive: false })
    document.addEventListener('selectstart', blockSelect)
    return () => {
      for (const t of ['gesturestart', 'gesturechange']) document.removeEventListener(t, block)
      document.removeEventListener('selectstart', blockSelect)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'Escape') {
        setFriendsOpen(false)
        friendsOpenRef.current = false
        setPageNews([])
        setSeedOpen(false)
        setPanelOpen(false)
        setStatsOpen(false)
      }
      // Restart is a practice-only control: the daily has one official attempt.
      if ((e.key === 'r' || e.key === 'R') && live.current.mode === 'practice' && !live.current.overlay) {
        loadRun('practice', live.current.practiceSeed, live.current.puzzle)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [loadRun])

  const dailyShare = () => {
    if (!today) return ''
    return [
      `POLY SPEEDRUN · ${puzzleDateLabel(today.puzzleNumber)} 🔥 ${stats.currentStreak}`,
      `⏱️ ${secs(today.totalMs)}s (PB: ${secs(stats.personalBestMs ?? today.totalMs)}s)`,
      ...splitLines(today.splitsMs),
      SITE,
    ].join('\n')
  }
  const practiceShare = (r: PracticeResult) =>
    [`POLY SPEEDRUN · Practice (seed ${r.seed})`, `⏱️ ${secs(r.total)}s`, ...splitLines(r.splits), SITE].join('\n')

  // Render the share image as soon as a result exists: the share sheet must open straight from
  // the tap, with no slow work in between.
  const shareKey = today
    ? `d:${today.puzzleNumber}:${today.totalMs}:${stats.currentStreak}:${stats.personalBestMs}`
    : practiceResult && mode === 'practice'
      ? `p:${practiceResult.seed}:${practiceResult.total}`
      : ''
  useEffect(() => {
    let cancelled = false
    const card = today
      ? {
          label: `Daily · ${puzzleDateLabel(today.puzzleNumber)}`,
          totalMs: today.totalMs,
          splits: shareSplits(today.splitsMs),
          streak: stats.currentStreak,
          pbMs: stats.personalBestMs,
          newPB: today.isNewPB,
        }
      : practiceResult && mode === 'practice'
        ? { label: `Practice · seed ${practiceResult.seed}`, totalMs: practiceResult.total, splits: shareSplits(practiceResult.splits) }
        : null
    const done = card
      ? renderShareCard(card).then((blob) => new File([blob], 'poly-speedrun.png', { type: 'image/png' }))
      : Promise.resolve(null)
    done.then(
      (file) => !cancelled && setShareImage(file),
      () => !cancelled && setShareImage(null),
    )
    return () => {
      cancelled = true
    }
    // shareKey captures every input that changes the image.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareKey])

  const round = state?.round ?? 0
  const phase = state?.phase ?? 'ready'
  const untilNext = countdown(msUntilNextPuzzle(now))
  const dailyLocked = mode === 'daily' && !!today
  const standings = today && friends.length ? todayStandings(today, stats.currentStreak, friends, friendResults, puzzle) : []
  const myStanding = standings.find((r) => r.pid === null)
  // While a result card is up it already shows the run's times, so the HUD's live readout steps aside.
  const scorecardUp = mode === 'daily' ? statsOpen || dailyLocked : !!practiceResult

  const practiceGrid = (
    <dl className="stat-grid three">
      <div>
        <dt>Runs Completed</dt>
        <dd className="mono">{practiceStats.runsCompleted}</dd>
      </div>
      <div>
        <dt>Best Time</dt>
        <dd className="mono">{practiceStats.bestMs ? `${secs(practiceStats.bestMs)}s` : '--'}</dd>
      </div>
      <div>
        <dt>Average Time</dt>
        <dd className="mono">
          {practiceStats.runsCompleted ? `${secs(practiceStats.totalMs / practiceStats.runsCompleted)}s` : '--'}
        </dd>
      </div>
    </dl>
  )

  const statGrid = (
    <dl className="stat-grid">
      <div>
        <dt>Games Played</dt>
        <dd className="mono">{stats.gamesPlayed}</dd>
      </div>
      <div>
        <dt>Current Streak</dt>
        <dd className="mono">{stats.currentStreak}</dd>
      </div>
      <div>
        <dt>Max Streak</dt>
        <dd className="mono">{stats.maxStreak}</dd>
      </div>
      <div>
        <dt>Best Time</dt>
        <dd className="mono">{stats.personalBestMs ? `${secs(stats.personalBestMs)}s` : '--'}</dd>
      </div>
    </dl>
  )

  return (
    <div className={`app${friendsOpen ? ' friends-view' : ''}`}>
      <header className="hud" hidden={friendsOpen}>
        <div className="brand-row">
          <h1 className="brand" aria-label="Poly Speedrun">
            {/* Generated by brand.html from the game's own materials; static, trusted markup. */}
            <span className="brand-mark" aria-hidden="true" dangerouslySetInnerHTML={{ __html: MARK_SVG }} />
            <span className="poly">POLY</span>
            <span className="speedrun">SPEEDRUN</span>
          </h1>
          <button
            key={litPulse}
            className={`streak ${today ? 'lit' : ''} ${litPulse ? 'pop' : ''}`}
            onClick={() => {
              setSeedOpen(false)
              setPanelOpen(true)
            }}
            title={today ? 'Today done: view stats' : "Streak: finish today's daily to keep it"}
            aria-label={`Streak ${stats.currentStreak}. Open stats`}
          >
            <span className="flame" aria-hidden>
              🔥
            </span>
            <span className="mono">{stats.currentStreak}</span>
          </button>
          <button
            className="friends-btn"
            onClick={() => openFriends()}
            title={news.length ? 'Someone accepted your invite' : 'Friends'}
            aria-label={news.length ? 'Friends: new friend added' : 'Friends'}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <circle cx="9" cy="8" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="16.5" cy="9" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M17 14.2c2.2.3 3.6 1.8 4 4.3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            {news.length > 0 && <span className="dot" />}
          </button>
        </div>

        <div className="mode-pill" role="tablist" aria-label="Mode">
          <button
            role="tab"
            aria-selected={mode === 'daily'}
            className={mode === 'daily' ? 'on' : ''}
            onClick={() => (mode === 'daily' ? undefined : goDaily())}
          >
            Daily
          </button>
          <button
            role="tab"
            aria-selected={mode === 'practice'}
            className={mode === 'practice' ? 'on' : ''}
            onClick={() => (mode === 'practice' ? undefined : goPractice())}
          >
            Practice
          </button>
        </div>

        <div className={`stats${scorecardUp ? ' off' : ''}`} aria-hidden={scorecardUp}>
          <div className="stat">
            <span className="label">Shape</span>
            <span className="value mono">
              {Math.min(round + 1, ROUNDS.length)} / {ROUNDS.length}
            </span>
          </div>
          <div className="stat timer">
            <span className="label">Time</span>
            <span className="value mono big" ref={timeRef}>
              00.00s
            </span>
          </div>
          <div className="stat">
            <span className="label">PB</span>
            <span className="value mono">{stats.personalBestMs ? `${secs(stats.personalBestMs)}s` : '--.--'}</span>
          </div>
        </div>

        <div className="controls">
          {mode === 'practice' && (
            <>
              <button className="btn ghost" onClick={restartPractice} title="Restart this seed (R)" aria-label="Restart">
                ↻<span className="long"> Restart</span>
              </button>
              <span className="seed-group">
                <button
                  className="btn ghost mono"
                  onClick={() => {
                    setSeedDraft(practiceSeed)
                    setSeedOpen((o) => !o)
                  }}
                  title="Change practice seed"
                >
                  seed: {practiceSeed}
                </button>
                <button
                  className={`btn ghost copy ${seedCopied ? 'done' : ''}`}
                  onClick={async () => {
                    if (!(await copyText(practiceSeed))) return
                    setSeedCopied(true)
                    clearTimeout(seedCopiedTimer.current)
                    seedCopiedTimer.current = window.setTimeout(() => setSeedCopied(false), 1500)
                  }}
                  title="Copy seed"
                  aria-label={seedCopied ? 'Seed copied' : 'Copy seed'}
                >
                  {seedCopied ? (
                    '✓'
                  ) : (
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                      <rect x="5" y="5" width="9" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
                      <path d="M11 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v6.5A1.5 1.5 0 0 0 3 11h.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                    </svg>
                  )}
                </button>
              </span>
            </>
          )}
          {seedOpen && (
            <form
              className="seed-pop"
              onSubmit={(e) => {
                e.preventDefault()
                const clean = seedDraft.trim().slice(0, 32)
                goPractice(clean || randomSeed())
              }}
            >
              <label className="label" htmlFor="seed">
                Practice seed
              </label>
              <input
                id="seed"
                className="mono"
                autoFocus
                value={seedDraft}
                placeholder="any text, blank = random"
                onChange={(e) => setSeedDraft(e.target.value)}
                onFocus={(e) => {
                  // Select it all so a pasted seed replaces it. Deferred: iOS places the caret
                  // after focus, which would undo an immediate selection.
                  const el = e.currentTarget
                  el.select()
                  requestAnimationFrame(() => el.setSelectionRange(0, el.value.length))
                }}
              />
              <div className="row">
                <button type="submit" className="btn solid">
                  Load
                </button>
                <button type="button" className="btn ghost" onClick={() => goPractice()}>
                  Random
                </button>
              </div>
            </form>
          )}
        </div>
      </header>

      <main className={`stage ${mode}`} hidden={friendsOpen}>
        <div className="canvas-host" ref={hostRef} />

        <div className="round-tag">
          <span className="mono">{mode === 'practice' ? 'PRACTICE · ' : `DAILY · ${puzzleDateLabel(puzzle).toUpperCase()} · `}SHAPE {Math.min(round + 1, ROUNDS.length)}</span>
          <span className="round-name">{ROUNDS[Math.min(round, ROUNDS.length - 1)].label}</span>
        </div>

        {state?.targetThumb && (
          <figure className="target-card">
            <img src={state.targetThumb} alt="Target silhouette" draggable={false} />
            <figcaption className="mono">TARGET</figcaption>
          </figure>
        )}

        {/* Instructions sit above the sculpture and fade out once the clock starts; the twist
            tip stays at the bottom, quietly, for the whole run. */}
        <div className={`hint${phase === 'ready' ? ' shown' : ''}`} aria-hidden={phase !== 'ready'}>
          <span>
            {mode === 'daily'
              ? "Today's daily · one official run · the clock starts on your first touch"
              : 'Practice · drag the sculpture to match its shadow'}
          </span>
        </div>
        {(phase === 'ready' || phase === 'playing') && (
          <div className="twist-tip">{touchInput ? 'Two fingers to twist' : 'Right-click drag to twist'}</div>
        )}
        {/* Once today's daily is done there is nothing left to do on the daily screen, so its
            summary stays up (no close) until the next puzzle; Practice Mode is the way onward. */}
        {(statsOpen || dailyLocked) && mode === 'daily' && (
          <div className="overlay" onClick={() => !dailyLocked && setStatsOpen(false)}>
            <div className="card" role="dialog" aria-label="Daily summary" onClick={(e) => e.stopPropagation()}>
              {!dailyLocked && (
                <button className="close" onClick={() => setStatsOpen(false)} aria-label="Close">
                  ×
                </button>
              )}
              {today ? (
                <>
                  <div className="card-head">
                    <span className="label">Daily · {puzzleDateLabel(puzzle)}</span>
                  </div>
                  {friends.length > 0 && (
                    <button className="rank-stamp" onClick={() => openFriends('time')} aria-label="See friends' rankings">
                      {myStanding && friendsLoaded ? (
                        <>
                          <span className="stamp-rank mono">#{myStanding.rank}</span>
                          <span className="stamp-of">
                            {standings.length === 1 ? 'first today!' : `of ${standings.length} today`}
                          </span>
                        </>
                      ) : (
                        <span className="stamp-of">{friendsError ? 'Friends' : 'Ranking…'}</span>
                      )}
                      <span className="stamp-cta">Friend rankings →</span>
                    </button>
                  )}
                  <div className="total mono">{secs(today.totalMs)}s</div>
                  {today.isNewPB && <span className="badge pb">NEW PB!</span>}
                  <ol className="splits">
                    {today.splitsMs.map((s, i) => (
                      <li key={i}>
                        <span>{tile(s, i)}</span>
                        <span className="split-name">
                          Shape {i + 1} <em>{ROUNDS[i].label}</em>
                        </span>
                        <span className="mono">{secs(s)}s</span>
                      </li>
                    ))}
                  </ol>
                </>
              ) : (
                <div className="card-head">
                  <span className="label">Statistics</span>
                </div>
              )}
              {statGrid}
              <div className="next-puzzle">
                {today ? 'Next puzzle in' : "Today's daily closes in"} <span className="mono">{untilNext}</span>
              </div>
              <div className="row">
                {today ? (
                  <>
                    <button className="btn solid" onClick={async () => setShareStatus(await shareResult(dailyShare(), shareImage))}>
                      {(shareStatus && SHARE_LABEL[shareStatus]) || 'Share Result'}
                    </button>
                    <button className="btn ghost" onClick={() => goPractice()}>
                      Practice Mode
                    </button>
                  </>
                ) : (
                  <button className="btn solid" onClick={() => setStatsOpen(false)}>
                    Play Today's Daily
                  </button>
                )}
              </div>
              {today && friends.length === 0 && (
                <button className="btn link" onClick={() => openFriends()}>
                  Race your friends →
                </button>
              )}
            </div>
          </div>
        )}

        {practiceResult && mode === 'practice' && (
          <div className="overlay">
            <div className="card" role="dialog" aria-label="Practice result">
              <div className="card-head">
                <span className="label">Practice · seed {practiceResult.seed}</span>
                <span className="badge muted">Doesn't affect streak</span>
              </div>
              <div className="total mono">{secs(practiceResult.total)}s</div>
              <ol className="splits">
                {practiceResult.splits.map((s, i) => (
                  <li key={i}>
                    <span>{tile(s, i)}</span>
                    <span className="split-name">
                      Shape {i + 1} <em>{ROUNDS[i].label}</em>
                    </span>
                    <span className="mono">{secs(s)}s</span>
                  </li>
                ))}
              </ol>
              <div className="row">
                <button className="btn solid" onClick={() => goPractice()}>
                  New Run
                </button>
                <button
                  className="btn ghost"
                  onClick={async () => setShareStatus(await shareResult(practiceShare(practiceResult), shareImage))}
                >
                  {(shareStatus && SHARE_LABEL[shareStatus]) || 'Share'}
                </button>
              </div>
              <button className="btn link" onClick={goDaily}>
                ← Back to Daily
              </button>
            </div>
          </div>
        )}
        {panelOpen && (
          <div className="overlay" onClick={() => setPanelOpen(false)}>
            <div className="card stats-card" role="dialog" aria-label="Your stats" onClick={(e) => e.stopPropagation()}>
              <button className="close" onClick={() => setPanelOpen(false)} aria-label="Close">
                ×
              </button>
              <div className="card-head">
                <span className="label">Your stats</span>
              </div>
              <h3 className="stats-section">Daily</h3>
              {statGrid}
              <div className="next-puzzle">
                {today ? 'Next puzzle in' : "Today's daily closes in"} <span className="mono">{untilNext}</span>
              </div>
              <h3 className="stats-section">Practice</h3>
              {practiceGrid}
              <div className="row">
                {today || mode === 'daily' ? (
                  <button className="btn solid" onClick={() => setPanelOpen(false)}>
                    {today ? 'Close' : "Play Today's Daily"}
                  </button>
                ) : (
                  <button
                    className="btn solid"
                    onClick={() => {
                      setPanelOpen(false)
                      goDaily()
                    }}
                  >
                    Play Today's Daily
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {friendsOpen && (
        <FriendsPage
          puzzle={puzzle}
          today={today}
          myStreak={stats.currentStreak}
          friends={friends}
          results={friendResults}
          loading={friendsLoading}
          error={friendsError}
          news={pageNews}
          sort={friendSort}
          onSort={setFriendSort}
          onRename={renameFriend}
          onRemove={removeFriend}
          onPlay={() => {
            closeFriends()
            if (mode !== 'daily') goDaily()
            setStatsOpen(false)
          }}
          onClose={closeFriends}
        />
      )}

      {inviteToken && (
        <AcceptInvite
          token={inviteToken}
          onDone={(added) => {
            const url = new URL(location.href)
            url.searchParams.delete('invite')
            history.replaceState(null, '', url)
            setInviteToken(null)
            if (added) {
              setFriends(added)
              openFriends('time')
            }
          }}
        />
      )}
    </div>
  )
}
