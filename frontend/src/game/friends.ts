/**
 * Friends: the anonymous device id, the friend list (both in localStorage) and the /api calls.
 *
 * The device keeps a random secret `id`; the server derives a public id (pid) from it, and only
 * pids are ever shared with friends. Nothing personal is stored: names are whatever people type.
 */

import { localDateKey, type Stats, type TodayResult } from './stats'

const USER_KEY = 'polySpeedrunUser_v1'
const FRIENDS_KEY = 'polySpeedrunFriends_v1'
const NEWS_KEY = 'polySpeedrunFriendNews_v1'
const SUBMITTED_KEY = 'polySpeedrunSubmitted_v1'
export const MAX_NAME = 24

export interface Friend {
  pid: string
  name: string
  addedAt: number
}

/** A friend's latest completed daily, as they submitted it. */
export interface FriendResult {
  puzzle: number
  totalMs: number
  splitsMs: number[]
  streak: number
  maxStreak: number
  bestMs: number | null
  played: number
}

const read = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback
  } catch {
    return fallback
  }
}
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage blocked: friends just won't persist */
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function newUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

interface User {
  id: string
  name: string
}

/** This device's user, created on first visit. */
export function getUser(): User {
  const u = read<Partial<User>>(USER_KEY, {})
  if (typeof u.id === 'string' && UUID_RE.test(u.id)) return { id: u.id, name: typeof u.name === 'string' ? u.name : '' }
  const user = { id: newUuid(), name: '' }
  write(USER_KEY, user)
  return user
}

export function setMyName(name: string) {
  write(USER_KEY, { ...getUser(), name: cleanName(name) })
}

export const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)

export function loadFriends(): Friend[] {
  const list = read<unknown>(FRIENDS_KEY, [])
  if (!Array.isArray(list)) return []
  return list.filter(
    (f): f is Friend => !!f && typeof f.pid === 'string' && typeof f.name === 'string' && typeof f.addedAt === 'number',
  )
}
export const saveFriends = (friends: Friend[]) => write(FRIENDS_KEY, friends)

/** Names of people who accepted an invite since the friends page was last opened. */
export const loadNews = (): string[] => {
  const n = read<unknown>(NEWS_KEY, [])
  return Array.isArray(n) ? n.filter((x): x is string => typeof x === 'string') : []
}
export const saveNews = (news: string[]) => write(NEWS_KEY, news)

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: init?.method ?? (init?.body ? 'POST' : 'GET'),
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  })
  if (!res.ok) {
    let detail = ''
    try {
      const j = await res.json()
      if (typeof j.detail === 'string') detail = j.detail
    } catch {
      /* not JSON */
    }
    throw new Error(detail || "Couldn't reach the server. Check your connection and try again.")
  }
  return res.json() as Promise<T>
}

/** Sends today's result (replacing this player's previous one). Skips if already sent today. */
export async function submitResult(stats: Stats): Promise<void> {
  const t = stats.todayResult
  if (!t || read<number | null>(SUBMITTED_KEY, null) === t.puzzleNumber) return
  const data: FriendResult = {
    puzzle: t.puzzleNumber,
    totalMs: Math.round(t.totalMs),
    splitsMs: t.splitsMs.map(Math.round),
    streak: stats.currentStreak,
    maxStreak: stats.maxStreak,
    bestMs: stats.personalBestMs && Math.round(stats.personalBestMs),
    played: stats.gamesPlayed,
  }
  await api('results', { body: { user_id: getUser().id, date: localDateKey(), data: JSON.stringify(data) } })
  write(SUBMITTED_KEY, t.puzzleNumber)
}

function parseResult(data: string): FriendResult | null {
  try {
    const r = JSON.parse(data) as FriendResult
    return Number.isInteger(r.puzzle) && typeof r.totalMs === 'number' ? r : null
  } catch {
    return null
  }
}

export interface FriendsSync {
  friends: Friend[]
  results: Record<string, FriendResult>
  news: string[]
}

/**
 * Fetches friends' latest results. Anyone who accepted one of this player's invites is added to
 * the list (under the name they gave) and to the news, then the server is told to drop the notice.
 */
export async function syncFriends(): Promise<FriendsSync> {
  const user = getUser()
  let friends = loadFriends()
  const res = await api<{ results: Record<string, { data: string }>; accepted: { id: number; pid: string; name: string }[] }>(
    'friends',
    { body: { user_id: user.id, friends: friends.map((f) => f.pid) } },
  )
  let news = loadNews()
  if (res.accepted.length) {
    const fresh = res.accepted.filter((a) => !friends.some((f) => f.pid === a.pid))
    friends = [...friends, ...fresh.map((a) => ({ pid: a.pid, name: cleanName(a.name), addedAt: Date.now() }))]
    news = [...news, ...fresh.map((a) => cleanName(a.name))]
    saveFriends(friends)
    saveNews(news)
    await api('friends/ack', { body: { user_id: user.id, ids: res.accepted.map((a) => a.id) } }).catch(() => {})
    // New friends' results weren't asked for in this request.
    if (fresh.length) return syncFriends()
  }
  const results: Record<string, FriendResult> = {}
  for (const [pid, r] of Object.entries(res.results)) {
    const parsed = parseResult(r.data)
    if (parsed) results[pid] = parsed
  }
  return { friends, results, news }
}

/** What gets copied: a short note to the friend, then the link (pasted into any chat or email). */
export const inviteMessage = (link: string) =>
  `Race me on Poly Speedrun! Tap to add me as a friend and compare our daily times:\n${link}`

export async function createInviteLink(myName: string): Promise<string> {
  const { token } = await api<{ token: string }>('invites', { body: { user_id: getUser().id, name: myName } })
  return `${location.origin}/?invite=${encodeURIComponent(token)}`
}

export const readInvite = (token: string) =>
  api<{ inviter_name: string; own: boolean }>(
    `invites/${encodeURIComponent(token)}?user_id=${encodeURIComponent(getUser().id)}`,
  )

/** Accepts an invite and adds the inviter under `theirName`. */
export async function acceptInvite(token: string, theirName: string, myName: string): Promise<Friend[]> {
  const { friend_pid } = await api<{ friend_pid: string }>(`invites/${encodeURIComponent(token)}/accept`, {
    body: { user_id: getUser().id, name: myName },
  })
  setMyName(myName)
  const friends = loadFriends().filter((f) => f.pid !== friend_pid)
  friends.push({ pid: friend_pid, name: cleanName(theirName), addedAt: Date.now() })
  saveFriends(friends)
  return friends
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

/**
 * Copies text that is still being fetched. Safari only allows clipboard writes inside the tap
 * itself, so the write starts now with a promised value; other browsers get a plain write later.
 */
export async function copyPending(text: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const blob = text.then((t) => new Blob([t], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
      return true
    } catch {
      /* fall through: some browsers reject promised items */
    }
  }
  try {
    return await copyText(await text)
  } catch {
    return false
  }
}

export type FriendSort = 'time' | 'name'

interface Row {
  pid: string | null // null = you
  name: string
  totalMs: number
  streak: number
  rank: number
}

/**
 * Today's standings: you (if you've finished) and every friend whose latest result is today's
 * puzzle, fastest first. Ties share a rank.
 */
export function todayStandings(
  me: TodayResult | null,
  myStreak: number,
  friends: Friend[],
  results: Record<string, FriendResult>,
  puzzle: number,
): Row[] {
  const rows: Omit<Row, 'rank'>[] = []
  if (me) rows.push({ pid: null, name: 'You', totalMs: me.totalMs, streak: myStreak })
  for (const f of friends) {
    const r = results[f.pid]
    if (r?.puzzle === puzzle) rows.push({ pid: f.pid, name: f.name, totalMs: r.totalMs, streak: r.streak })
  }
  rows.sort((a, b) => a.totalMs - b.totalMs)
  let rank = 0
  return rows.map((r, i) => {
    if (i === 0 || Math.round(r.totalMs / 10) !== Math.round(rows[i - 1].totalMs / 10)) rank = i + 1
    return { ...r, rank }
  })
}

