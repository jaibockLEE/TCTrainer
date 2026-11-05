import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let mocked: { status: string; role?: string } = { status: 'loading' }
vi.mock('./auth', () => ({ useAuth: () => mocked }))

import { teacherStatus, useIsTeacher, useTeacherStatus } from './useIsTeacher'

const as = (status: string, role?: string) => { mocked = { status, role } }
const render = () => {
  const Probe = () => createElement('i', null, String(useIsTeacher()))
  return renderToStaticMarkup(createElement(Probe))
}

describe('teacherStatus', () => {
  it.each([
    ['signed-in', 'admin', true],
    ['signed-in', 'super', true],
    ['signed-in', 'user', false],
    ['signed-in', undefined, false],
    ['signed-out', 'admin', false],
    ['expired', 'admin', false],
    ['loading', 'admin', false],
    ['loading', undefined, false],
  ])('%s / %s -> teacher %s', (status, role, want) => {
    expect(teacherStatus({ status: status as never, role: role as never }).isTeacher).toBe(want)
  })
  it('is unknown only while loading', () => {
    expect(teacherStatus({ status: 'loading' }).known).toBe(false)
    expect(teacherStatus({ status: 'signed-out' }).known).toBe(true)
    expect(teacherStatus({ status: 'signed-in', role: 'user' }).known).toBe(true)
  })
})

describe('useIsTeacher', () => {
  beforeEach(() => as('loading'))
  it('is false while loading and signed out', () => {
    expect(render()).toContain('false')
    as('signed-out')
    expect(render()).toContain('false')
  })
  it('is true for admin and super, false for a plain user', () => {
    as('signed-in', 'admin'); expect(render()).toContain('true')
    as('signed-in', 'super'); expect(render()).toContain('true')
    as('signed-in', 'user'); expect(render()).toContain('false')
  })
  it('useTeacherStatus reports known once the session answered', () => {
    as('signed-out')
    const Probe = () => createElement('i', null, JSON.stringify(useTeacherStatus()))
    expect(renderToStaticMarkup(createElement(Probe))).toContain('&quot;known&quot;:true')
  })
})
