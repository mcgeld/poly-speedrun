import { useEffect, useState } from 'react'
import {
  acceptInvite,
  cleanName,
  copyPending,
  copyText,
  createInviteLink,
  inviteMessage,
  getUser,
  MAX_NAME,
  readInvite,
  setMyName,
  todayStandings,
  type Friend,
  type FriendResult,
  type FriendSort,
} from './game/friends'
import { puzzleDateLabel, type TodayResult } from './game/stats'

const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

/** A friend's streak as of today: it has lapsed if their last daily was before yesterday. */
const liveStreak = (r: FriendResult | undefined, puzzle: number) => (r && r.puzzle >= puzzle - 1 ? r.streak : 0)

const lastPlayed = (r: FriendResult | undefined, puzzle: number) =>
  !r ? 'No daily finished yet' : r.puzzle === puzzle - 1 ? 'Last played yesterday' : `Last played ${puzzleDateLabel(r.puzzle).replace(/, \d{4}$/, '')}`

interface PageProps {
  puzzle: number
  today: TodayResult | null
  myStreak: number
  friends: Friend[]
  results: Record<string, FriendResult>
  loading: boolean
  error: string
  news: string[]
  sort: FriendSort
  onSort: (s: FriendSort) => void
  onRename: (pid: string, name: string) => void
  onRemove: (pid: string) => void
  onPlay: () => void
  onClose: () => void
  onRefresh: () => Promise<void>
  /** Opens the accept card for an invite pasted into the page. */
  onInvite: (token: string) => void
}

export function FriendsPage(p: PageProps) {
  const [editing, setEditing] = useState<string | null>(null)
  // A tapped refresh fades the page out and back in, and lasts long enough to be seen even when
  // the server answers at once.
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    await Promise.all([p.onRefresh(), new Promise((r) => setTimeout(r, 700))])
    setRefreshing(false)
  }
  const busy = refreshing || p.loading
  const standings = todayStandings(p.today, p.myStreak, p.friends, p.results, p.puzzle)
  const me = standings.find((r) => r.pid === null)
  const finished = p.sort === 'time' ? standings : [...standings].sort(byName)
  const waiting = p.friends.filter((f) => p.results[f.pid]?.puzzle !== p.puzzle).sort(byName)

  return (
    <section className="friends-page" aria-label="Friends">
      <div className={`friends-inner${refreshing ? ' refreshing' : ''}`} aria-busy={busy}>
        <div className="friends-top">
          <button className="btn ghost" onClick={p.onClose}>
            ← Back
          </button>
          <h2>Friends</h2>
          <div className="friends-top-end">
            <span className="label">{puzzleDateLabel(p.puzzle)}</span>
            <button
              className={`btn ghost refresh${busy ? ' spinning' : ''}`}
              onClick={refresh}
              disabled={busy}
              title="Refresh"
              aria-label={busy ? 'Refreshing' : 'Refresh friends'}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path d="M20 12a8 8 0 1 1-2.34-5.66" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <path d="M20 4v4.5h-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>

        {p.news.length > 0 && (
          <div className="news" role="status">
            🎉 {listNames(p.news)} accepted your invite{p.news.length > 1 ? 's' : ''} and{' '}
            {p.news.length > 1 ? 'are' : 'is'} now on your list.
          </div>
        )}

        <section className="me-row">
          {me ? (
            <>
              <div className="me-rank">
                <span className="rank-big mono">#{me.rank}</span>
                <span className="label">of {standings.length} today</span>
              </div>
              <div className="me-time">
                <span className="label">Your time</span>
                <span className="mono">{secs(me.totalMs)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="me-time">
                <span className="label">You</span>
                <span className="me-note">Finish today's daily to get ranked.</span>
              </div>
              <button className="btn solid" onClick={p.onPlay}>
                Play Daily
              </button>
            </>
          )}
        </section>

        {p.friends.length > 0 && (
          <div className="sort-row">
            <span className="label">Sort</span>
            <div className="mode-pill" role="tablist" aria-label="Sort friends">
              {(['time', 'name'] as const).map((s) => (
                <button key={s} role="tab" aria-selected={p.sort === s} className={p.sort === s ? 'on' : ''} onClick={() => p.onSort(s)}>
                  {s === 'time' ? 'Fastest' : 'A–Z'}
                </button>
              ))}
            </div>
          </div>
        )}

        {p.error && <p className="friends-error">{p.error}</p>}

        {p.friends.length > 0 && (
          <section>
            <h3 className="label">Finished today</h3>
            {finished.filter((r) => r.pid).length === 0 && (
              <p className="empty">{p.loading ? 'Loading…' : 'No friends have finished today yet.'}</p>
            )}
            <ul className="friend-list">
              {finished.map((r) =>
                r.pid === null ? (
                  standings.length > 1 && (
                    <li key="me" className="friend you">
                      <span className="rank mono">#{r.rank}</span>
                      <span className="fname">You</span>
                      <span className="streak-sm mono">{r.streak > 0 && `🔥 ${r.streak}`}</span>
                      <span className="ftime mono">{secs(r.totalMs)}</span>
                      <span />
                    </li>
                  )
                ) : (
                  <FriendRow
                    key={r.pid}
                    friend={p.friends.find((f) => f.pid === r.pid)!}
                    rank={`#${r.rank}`}
                    streak={r.streak}
                    right={<span className="ftime mono">{secs(r.totalMs)}</span>}
                    editing={editing === r.pid}
                    setEditing={setEditing}
                    onRename={p.onRename}
                    onRemove={p.onRemove}
                  />
                ),
              )}
            </ul>

            {waiting.length > 0 && (
              <>
                <h3 className="label">Not finished today</h3>
                <ul className="friend-list waiting">
                  {waiting.map((f) => (
                    <FriendRow
                      key={f.pid}
                      friend={f}
                      rank=""
                      streak={liveStreak(p.results[f.pid], p.puzzle)}
                      right={<span className="fnote">{p.loading && !p.results[f.pid] ? '…' : lastPlayed(p.results[f.pid], p.puzzle)}</span>}
                      editing={editing === f.pid}
                      setEditing={setEditing}
                      onRename={p.onRename}
                      onRemove={p.onRemove}
                    />
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        <InviteBox hasFriends={p.friends.length > 0} />
        <PasteInvite onInvite={p.onInvite} />
      </div>
    </section>
  )
}

function listNames(names: string[]) {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function FriendRow(props: {
  friend: Friend
  rank: string
  streak: number
  right: React.ReactNode
  editing: boolean
  setEditing: (pid: string | null) => void
  onRename: (pid: string, name: string) => void
  onRemove: (pid: string) => void
}) {
  const { friend, editing } = props
  const [draft, setDraft] = useState(friend.name)
  const [confirmRemove, setConfirmRemove] = useState(false)

  if (editing) {
    return (
      <li className="friend editing">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const name = cleanName(draft)
            if (name) props.onRename(friend.pid, name)
            props.setEditing(null)
          }}
        >
          <label className="label" htmlFor={`fn-${friend.pid}`}>
            Name
          </label>
          <input id={`fn-${friend.pid}`} autoFocus maxLength={MAX_NAME} value={draft} onChange={(e) => setDraft(e.target.value)} />
          {confirmRemove ? (
            <div className="confirm">
              <span>
                Remove {friend.name}? You'll stop seeing their times. This only changes your list.
              </span>
              <div className="row">
                <button type="button" className="btn danger" onClick={() => props.onRemove(friend.pid)}>
                  Remove
                </button>
                <button type="button" className="btn ghost" onClick={() => setConfirmRemove(false)}>
                  Keep
                </button>
              </div>
            </div>
          ) : (
            <div className="row">
              <button type="submit" className="btn solid" disabled={!cleanName(draft)}>
                Save
              </button>
              <button type="button" className="btn ghost" onClick={() => props.setEditing(null)}>
                Cancel
              </button>
              <button type="button" className="btn ghost remove" onClick={() => setConfirmRemove(true)}>
                Remove friend
              </button>
            </div>
          )}
        </form>
      </li>
    )
  }
  return (
    <li className="friend">
      <span className="rank mono">{props.rank}</span>
      <span className="fname">{friend.name}</span>
      <span className="streak-sm mono" title="Current streak">
        {props.streak > 0 && `🔥 ${props.streak}`}
      </span>
      {props.right}
      <button
        className="edit"
        onClick={() => {
          setDraft(friend.name)
          setConfirmRemove(false)
          props.setEditing(friend.pid)
        }}
        aria-label={`Edit ${friend.name}`}
        title="Rename or remove"
      >
        ✎
      </button>
    </li>
  )
}

function InviteBox({ hasFriends }: { hasFriends: boolean }) {
  const [name, setName] = useState(() => getUser().name)
  const [editingName, setEditingName] = useState(() => !getUser().name)
  const [status, setStatus] = useState<'idle' | 'working' | 'copied' | 'manual' | 'error'>('idle')
  const [link, setLink] = useState('')
  const [error, setError] = useState('')

  const invite = async () => {
    const myName = cleanName(name)
    if (!myName) return
    setMyName(myName)
    setEditingName(false)
    setStatus('working')
    const pending = createInviteLink(myName).then(inviteMessage)
    const copied = copyPending(pending)
    try {
      setLink(await pending)
      setStatus((await copied) ? 'copied' : 'manual')
    } catch (e) {
      setError((e as Error).message)
      setStatus('error')
    }
  }

  return (
    <section className="invite-box">
      <h3>{hasFriends ? 'Invite another friend' : 'Race your friends'}</h3>
      <p>
        Get a link to send to <b>one</b> friend. When they open it, you'll each be on the other's list and see each
        other's daily times.
      </p>
      {editingName ? (
        <label className="field">
          <span className="label">Your name (what your friend will see)</span>
          <input
            maxLength={MAX_NAME}
            value={name}
            placeholder="e.g. Sam"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && invite()}
          />
        </label>
      ) : (
        <p className="as-name">
          Inviting as <b>{name}</b>{' '}
          <button className="btn link inline" onClick={() => setEditingName(true)}>
            change
          </button>
        </p>
      )}
      <button className="btn solid wide" disabled={!cleanName(name) || status === 'working'} onClick={invite}>
        {status === 'working' ? 'Making link…' : status === 'copied' || status === 'manual' ? 'Copy a new invite link' : 'Copy invite link'}
      </button>
      {status === 'copied' && (
        <p className="invite-done" role="status">
          ✓ Invite copied. Paste it into a message to one friend. The link works once and expires in 7 days.
        </p>
      )}
      {status === 'manual' && (
        <p className="invite-done" role="status">
          Copy this invite and send it to one friend. The link works once and expires in 7 days.
        </p>
      )}
      {/* The invite's text is only shown when it couldn't be copied, so it can be copied by hand. */}
      {status === 'manual' && (
        <button className="link-text mono" onClick={() => copyText(link)} title="Copy again">
          {link}
        </button>
      )}
      {status === 'error' && <p className="friends-error">{error}</p>}
    </section>
  )
}

/** The invite token in a pasted invite link (or a bare token), or null if there isn't one. */
function inviteToken(text: string): string | null {
  const t = text.trim()
  const fromLink = t.match(/[?&]invite=([^&#\s]+)/)
  if (fromLink) {
    try {
      return decodeURIComponent(fromLink[1])
    } catch {
      return null
    }
  }
  return /^[\w-]{8,}$/.test(t) ? t : null
}

/**
 * Accepting an invite by pasting its link. An app added to the iPhone Home Screen keeps its own
 * friends list, apart from the browser that invite links open in, so this is its way in.
 */
function PasteInvite({ onInvite }: { onInvite: (token: string) => void }) {
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const token = inviteToken(text)
    setBad(!token)
    if (!token) return
    setText('')
    onInvite(token)
  }
  return (
    <form className="paste-invite" onSubmit={submit}>
      <label className="label" htmlFor="paste-invite">
        Got an invite link? Paste it here
      </label>
      <div className="row">
        <input
          id="paste-invite"
          value={text}
          placeholder="https://polyspeedrun.com/?invite=…"
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value)
            setBad(false)
          }}
        />
        <button type="submit" className="btn solid" disabled={!text.trim()}>
          Open
        </button>
      </div>
      {bad && <p className="friends-error">That doesn't look like an invite link.</p>}
    </form>
  )
}

/** Opened in a browser on an iPhone or iPad, not from the Home Screen app. */
const inIosBrowser = () =>
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) &&
  !matchMedia('(display-mode: standalone)').matches &&
  !(navigator as { standalone?: boolean }).standalone

type InviteState =
  | { kind: 'loading' }
  | { kind: 'ready'; inviterName: string }
  | { kind: 'own' }
  | { kind: 'error'; message: string }

/** Shown when the page is opened from an invite link (?invite=token). */
export function AcceptInvite(props: { token: string; onDone: (friends: Friend[] | null) => void }) {
  const [state, setState] = useState<InviteState>({ kind: 'loading' })
  const [theirName, setTheirName] = useState('')
  const [myName, setMyNameDraft] = useState(() => getUser().name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [linkCopied, setLinkCopied] = useState(false)
  const showAppHint = inIosBrowser()

  useEffect(() => {
    readInvite(props.token).then(
      (r) => {
        if (r.own) return setState({ kind: 'own' })
        setTheirName(r.inviter_name)
        setState({ kind: 'ready', inviterName: r.inviter_name })
      },
      (e: Error) => setState({ kind: 'error', message: e.message }),
    )
  }, [props.token])

  const accept = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      props.onDone(await acceptInvite(props.token, cleanName(theirName), cleanName(myName)))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="overlay top">
      <div className="card invite-card" role="dialog" aria-label="Friend invite">
        {state.kind === 'loading' && <p>Opening invite…</p>}
        {state.kind === 'own' && (
          <>
            <h2>That's your own invite</h2>
            <p>Send this link to a friend. When they open it, you'll both be added.</p>
            <button className="btn solid wide" onClick={() => props.onDone(null)}>
              OK
            </button>
          </>
        )}
        {state.kind === 'error' && (
          <>
            <h2>Invite not available</h2>
            <p>{state.message} Ask your friend for a new link.</p>
            <button className="btn solid wide" onClick={() => props.onDone(null)}>
              OK
            </button>
          </>
        )}
        {state.kind === 'ready' && (
          <form onSubmit={accept}>
            <h2>{state.inviterName} invited you</h2>
            <p>Add each other as friends to compare daily times on Poly Speedrun.</p>
            {showAppHint && (
              <div className="app-hint">
                <p>
                  <b>Play from your Home Screen?</b> That app keeps its own friends list. Copy this link, then open the
                  app and paste it under Friends. The link only works once.
                </p>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={async () => setLinkCopied(await copyText(`${location.origin}/?invite=${encodeURIComponent(props.token)}`))}
                >
                  {linkCopied ? 'Link copied ✓' : 'Copy link for the app'}
                </button>
              </div>
            )}
            <label className="field">
              <span className="label">Their name</span>
              <input maxLength={MAX_NAME} value={theirName} onChange={(e) => setTheirName(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Your name (what they'll see)</span>
              <input autoFocus={!myName} maxLength={MAX_NAME} value={myName} placeholder="e.g. Sam" onChange={(e) => setMyNameDraft(e.target.value)} />
            </label>
            {error && <p className="friends-error">{error}</p>}
            <div className="row">
              <button type="submit" className="btn solid" disabled={busy || !cleanName(theirName) || !cleanName(myName)}>
                {busy ? 'Adding…' : 'Add friend'}
              </button>
              <button type="button" className="btn ghost" onClick={() => props.onDone(null)}>
                No thanks
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
