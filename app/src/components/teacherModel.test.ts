import { describe, expect, it } from 'vitest'
import { HIDDEN_KEY, SHARED_KEY, checklistState, friendsViewFor, hasOtherMembers, markHidden, markShared, readHidden, readShared, showChecklist } from './teacherModel'

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
}

describe('friendsViewFor (which Friends view opens)', () => {
  it('admins, owners and the super admin (canCreateGroups) open on Your groups', () => {
    expect(friendsViewFor({ canCreateGroups: true })).toBe('teacher')
  })
  it('plain learners, and a Friends tab that has not loaded, keep the learner view', () => {
    expect(friendsViewFor({ canCreateGroups: false })).toBe('learner')
    expect(friendsViewFor(null)).toBe('learner')
    expect(friendsViewFor(undefined)).toBe('learner')
  })
})

describe('checklistState', () => {
  const none = { groupName: null, shared: false, lessonsSet: false }
  it('no group yet: nothing done, step 1 is the current one, later steps cannot be done', () => {
    const c = checklistState({ ...none, shared: true, lessonsSet: true })
    expect(c.steps.map((s) => s.done)).toEqual([false, false, false])
    expect(c.steps.map((s) => s.current)).toEqual([true, false, false])
    expect(c.progress).toBe('0 of 3 steps done')
    expect(c.steps.map((s) => s.title)).toEqual(['Create a group', 'Share the invite link', "Choose this week's lessons"])
  })
  it('after creating: step 1 is done with the name in words, step 2 is current', () => {
    const c = checklistState({ ...none, groupName: 'Class 3B' })
    expect(c.steps.map((s) => s.done)).toEqual([true, false, false])
    expect(c.steps[0]!.status).toBe('Done: Class 3B')
    expect(c.steps.map((s) => s.current)).toEqual([false, true, false])
    expect(c.progress).toBe('1 of 3 steps done')
  })
  it('after sharing: two done, step 3 is current', () => {
    const c = checklistState({ groupName: 'Class 3B', shared: true, lessonsSet: false })
    expect(c.steps.map((s) => s.done)).toEqual([true, true, false])
    expect(c.steps[1]!.status.startsWith('Done')).toBe(true)
    expect(c.steps.map((s) => s.current)).toEqual([false, false, true])
    expect(c.progress).toBe('2 of 3 steps done')
  })
  it('lessons set without sharing: step 3 is done, step 2 is still the current one', () => {
    const c = checklistState({ groupName: 'Class 3B', shared: false, lessonsSet: true })
    expect(c.steps.map((s) => s.done)).toEqual([true, false, true])
    expect(c.steps.map((s) => s.current)).toEqual([false, true, false])
  })
  it('everything done: no current step, allDone', () => {
    const c = checklistState({ groupName: 'Class 3B', shared: true, lessonsSet: true })
    expect(c.allDone).toBe(true)
    expect(c.steps.some((s) => s.current)).toBe(false)
    expect(c.progress).toBe('3 of 3 steps done')
  })
})

describe('showChecklist', () => {
  it('shows until all steps are done or the teacher hides it', () => {
    const part = checklistState({ groupName: 'G', shared: false, lessonsSet: false })
    const all = checklistState({ groupName: 'G', shared: true, lessonsSet: true })
    expect(showChecklist(part, false)).toBe(true)
    expect(showChecklist(part, true)).toBe(false)
    expect(showChecklist(all, false)).toBe(false)
  })
})

describe('what is remembered on this device', () => {
  it('remembers shared groups per group id, without repeats', () => {
    const st = memory()
    expect(readShared(st)).toEqual([])
    expect(markShared('g1', st)).toEqual(['g1'])
    expect(markShared('g2', st)).toEqual(['g1', 'g2'])
    expect(markShared('g1', st)).toEqual(['g1', 'g2'])
    expect(readShared(st)).toEqual(['g1', 'g2'])
    expect(SHARED_KEY).toBe('tctrainer.teacher.shared')
  })
  it('survives corrupt storage and a missing store', () => {
    expect(readShared(memory({ [SHARED_KEY]: '{oops' }))).toEqual([])
    expect(readShared(memory({ [SHARED_KEY]: '{"a":1}' }))).toEqual([])
    expect(readShared(memory({ [SHARED_KEY]: '["a",3,null]' }))).toEqual(['a'])
    expect(readShared(null)).toEqual([])
    expect(markShared('g', null)).toEqual(['g'])
    const throwing = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(readShared(throwing)).toEqual([])
    expect(readHidden(throwing)).toBe(false)
    expect(() => markHidden(throwing)).not.toThrow()
  })
  it('hide this is remembered', () => {
    const st = memory()
    expect(readHidden(st)).toBe(false)
    markHidden(st)
    expect(readHidden(st)).toBe(true)
    expect(HIDDEN_KEY).toBe('tctrainer.teacher.hidden')
  })
  it('a group with other members has plainly been shared', () => {
    expect(hasOtherMembers(1)).toBe(false)
    expect(hasOtherMembers(2)).toBe(true)
  })
})
