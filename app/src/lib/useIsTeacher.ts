import { useAuth, type AuthState } from './auth'

/**
 * Teachers are signed-in people whose account role is `admin` or `super` (the `role` of GET /api/account/me, kept in the auth
 * store). While the session is still loading, signed out, expired, or the server sent no role, the answer is "not a teacher".
 *
 * This only decides which guides and links the UI shows. It is a UI-level separation: the guide files are public static URLs, so
 * hiding them does not protect the content, and nothing here is a security check (the Worker enforces every real permission).
 */
export function teacherStatus(a: Pick<AuthState, 'status' | 'role'>): { isTeacher: boolean; known: boolean } {
  const isTeacher = a.status === 'signed-in' && (a.role === 'admin' || a.role === 'super')
  return { isTeacher, known: a.status !== 'loading' }
}

/** `known` is false until the session check has answered (so a deep link is not discarded too early). */
export function useTeacherStatus(): { isTeacher: boolean; known: boolean } {
  const auth = useAuth()
  return teacherStatus(auth)
}

export function useIsTeacher(): boolean {
  return useTeacherStatus().isTeacher
}
