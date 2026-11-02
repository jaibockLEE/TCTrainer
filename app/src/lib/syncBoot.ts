// Wires sign-in to the sync engine. One owner for "start syncing": the hook below watches the auth store, so a
// sign-in from the account panel, a page reload with a live session and a re-sign-in after expiry all take the
// same path. Nothing here blocks rendering or study; every engine call is fire-and-forget from the UI's side.
import { useEffect, useSyncExternalStore } from 'react'
import { getDeviceId, markExpired, signOut, useAuth, type AuthStatus } from './auth'
import { configureSync, startSyncForSession, stopSync, useSyncStatus, type SwitchDecision } from './sync'

// ---- pure decisions -----------------------------------------------------------------------------

export type BootAction = 'start' | 'stop' | 'none'

export interface BootInput {
  accounts: boolean
  status: AuthStatus
  userId?: string
  /** The user the engine currently runs for (or is waiting on a choice for). */
  activeFor: string | null
}

/** What the boot hook does for the current auth state. */
export function bootDecision(i: BootInput): BootAction {
  if (!i.accounts) return 'none'
  if (i.status === 'signed-in') return i.userId && i.userId !== i.activeFor ? 'start' : 'none'
  if (i.status === 'signed-out' || i.status === 'expired') return i.activeFor !== null ? 'stop' : 'none'
  return 'none' // still loading: leave things as they are
}

/** The sync status says the session ended on the server: the auth store should show the sign-in-again banner. */
export const sessionEnded = (syncState: string) => syncState === 'signed-out-needed'

// ---- conflict flow (a device that holds another account's progress) -------------------------------

export type ConflictPhase =
  | { step: 'idle' }
  | { step: 'choose'; userId: string }
  /** Second, destructive confirmation for "start fresh on this device". */
  | { step: 'confirm-fresh'; userId: string }

export type ConflictEvent = { type: 'found'; userId: string } | { type: 'askFresh' } | { type: 'back' } | { type: 'done' }

export function conflictReducer(p: ConflictPhase, e: ConflictEvent): ConflictPhase {
  switch (e.type) {
    case 'found': return { step: 'choose', userId: e.userId }
    case 'askFresh': return p.step === 'choose' ? { step: 'confirm-fresh', userId: p.userId } : p
    case 'back': return p.step === 'confirm-fresh' ? { step: 'choose', userId: p.userId } : p
    case 'done': return { step: 'idle' }
  }
}

// ---- controller (engine calls injected so tests can mock them) --------------------------------------

export interface BootDeps {
  start(userId: string, decision?: SwitchDecision): Promise<{ ok: true } | { conflict: 'other-account' }>
  stop(): void
  signOut(): Promise<unknown>
}

export interface SyncBoot {
  phase(): ConflictPhase
  subscribe(fn: () => void): () => void
  activeFor(): string | null
  /** Starts syncing for the user (idempotent per user). May end in the conflict phase. */
  ensure(userId: string): Promise<void>
  /** The learner's choice on the conflict screen. */
  decide(decision: SwitchDecision): Promise<void>
  askFresh(): void
  back(): void
  /** "Cancel" on the conflict screen: stop, forget the choice and sign out. */
  cancel(): Promise<void>
  stop(): void
}

export function createSyncBoot(deps: BootDeps): SyncBoot {
  let phase: ConflictPhase = { step: 'idle' }
  let active: string | null = null
  let gen = 0
  const listeners = new Set<() => void>()
  const set = (e: ConflictEvent) => {
    const next = conflictReducer(phase, e)
    if (next === phase) return
    phase = next
    listeners.forEach((l) => l())
  }

  async function run(userId: string, decision?: SwitchDecision) {
    const mine = ++gen
    active = userId
    let r: Awaited<ReturnType<BootDeps['start']>>
    try { r = await deps.start(userId, decision) } catch { if (mine === gen) active = null; return }
    if (mine !== gen) return // stopped or replaced meanwhile
    if ('conflict' in r) set({ type: 'found', userId })
    else set({ type: 'done' })
  }

  return {
    phase: () => phase,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    activeFor: () => active,
    ensure: (userId) => (active === userId ? Promise.resolve() : run(userId)),
    decide: async (decision) => {
      if (phase.step === 'idle') return
      await run(phase.userId, decision)
    },
    askFresh: () => set({ type: 'askFresh' }),
    back: () => set({ type: 'back' }),
    cancel: async () => {
      gen++
      active = null
      deps.stop()
      set({ type: 'done' })
      await deps.signOut()
    },
    stop: () => {
      gen++
      active = null
      deps.stop()
      set({ type: 'done' })
    },
  }
}

export const syncBoot = createSyncBoot({ start: startSyncForSession, stop: stopSync, signOut })

export function useConflictPhase(): ConflictPhase {
  return useSyncExternalStore(syncBoot.subscribe, syncBoot.phase, syncBoot.phase)
}

// ---- the hook App calls --------------------------------------------------------------------------

let configured = false

/** Mount once near the root. Starts syncing when the learner is signed in, stops when they are not. */
export function useSyncBoot(): void {
  const auth = useAuth()
  const syncState = useSyncStatus().state
  const accounts = auth.config.accounts

  useEffect(() => {
    if (!configured) { configured = true; configureSync({ getDeviceId }) }
    const action = bootDecision({ accounts, status: auth.status, userId: auth.userId, activeFor: syncBoot.activeFor() })
    if (action === 'start' && auth.userId) void syncBoot.ensure(auth.userId)
    else if (action === 'stop') syncBoot.stop()
  }, [accounts, auth.status, auth.userId])

  // A 401 inside the engine: let the account panel show "Sign in again".
  useEffect(() => { if (sessionEnded(syncState)) markExpired() }, [syncState])
}
