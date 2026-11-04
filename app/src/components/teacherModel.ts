// Pure logic behind the teacher's "Your groups" view on the Friends tab (UI redesign plan, section 4.2c). No React, no network.
import { TEACHER } from '../lib/labels'

/** What the Friends tab opens on: the teacher's "Your groups" view for anyone who may create groups, else the learner's tab. */
export type FriendsView = 'teacher' | 'learner'
export function friendsViewFor(me: { canCreateGroups: boolean } | null | undefined): FriendsView {
  return me?.canCreateGroups ? 'teacher' : 'learner'
}

export type StepId = 'create' | 'share' | 'lessons'

export interface ChecklistInput {
  /** The group the checklist is about (the first one the person manages), or null when they have none yet. */
  groupName: string | null
  /** The invite link was shown and shared or copied (a local flag), or someone has already joined. */
  shared: boolean
  /** The weekly lessons are switched on for the group (server data). */
  lessonsSet: boolean
}

export interface ChecklistStep {
  id: StepId
  title: string
  done: boolean
  /** The first step that is not done. Marked aria-current="step". */
  current: boolean
  /** Status in words (never colour alone): "Done: Class 3B", or what to do. */
  status: string
}

export interface ChecklistState {
  steps: ChecklistStep[]
  doneCount: number
  allDone: boolean
  /** "1 of 3 steps done" */
  progress: string
}

/** Which steps are done, derived from real data. Step 2 and 3 can only be done once a group exists. */
export function checklistState(i: ChecklistInput): ChecklistState {
  const created = i.groupName !== null
  const done: Record<StepId, boolean> = { create: created, share: created && i.shared, lessons: created && i.lessonsSet }
  const order: StepId[] = ['create', 'share', 'lessons']
  const firstOpen = order.find((id) => !done[id])
  const status: Record<StepId, string> = {
    create: created ? `Done: ${i.groupName}` : 'Name it, for example Class 3B.',
    share: done.share ? 'Done: you shared the invite link.' : 'Send it in your class chat. Students join with one tap.',
    lessons: done.lessons ? "Done: this week's lessons are set." : 'Optional. Students see them at the top of Study.',
  }
  const steps = order.map((id, n): ChecklistStep => ({ id, title: TEACHER.steps[n]!, done: done[id], current: id === firstOpen, status: status[id] }))
  const doneCount = steps.filter((s) => s.done).length
  return { steps, doneCount, allDone: doneCount === steps.length, progress: `${doneCount} of ${steps.length} steps done` }
}

/** The checklist shows until all three steps are done or the person hides it. */
export const showChecklist = (state: ChecklistState, hidden: boolean): boolean => !state.allDone && !hidden

// ---- what is remembered on this device ------------------------------------------------------------------

export const SHARED_KEY = 'tctrainer.teacher.shared'
export const HIDDEN_KEY = 'tctrainer.teacher.hidden'

type Store = Pick<Storage, 'getItem' | 'setItem'>
const browserStore = (): Store | null => { try { return window.localStorage } catch { return null } }

/** Group ids whose invite link was shared or copied on this device. Losing it only shows the step again. */
export function readShared(store: Store | null = browserStore()): string[] {
  try {
    const v: unknown = JSON.parse(store?.getItem(SHARED_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : []
  } catch { return [] }
}
export function markShared(groupId: string, store: Store | null = browserStore()): string[] {
  const ids = readShared(store)
  if (ids.includes(groupId)) return ids
  const next = [...ids, groupId]
  try { store?.setItem(SHARED_KEY, JSON.stringify(next)) } catch { /* private mode: the step simply shows again later */ }
  return next
}
export const readHidden = (store: Store | null = browserStore()): boolean => { try { return store?.getItem(HIDDEN_KEY) === '1' } catch { return false } }
export function markHidden(store: Store | null = browserStore()): void { try { store?.setItem(HIDDEN_KEY, '1') } catch { /* ignore */ } }

/** Someone besides the teacher is already in the group, so the link has plainly been shared. */
export const hasOtherMembers = (memberCount: number): boolean => memberCount > 1

