// Study screen: who is "new" and which groups show (UI redesign plan section 3.4). Pure, so it is unit-tested.

/** What the Study screen needs to know about the learner's past; computed from real data, never stored. */
export interface StudyHistory {
  /** Lessons finished at least once (rows in the lessons table). */
  finishedLessons: number
  /** Cards that have been reviewed at least once (reps > 0), however they got there: a backup, another device, a drill. */
  reviewedCards: number
}

export type StudyStage = 'new' | 'returning'

/** 'new' = no finished lesson and no reviewed card. Anything else, even a single review, is 'returning'. */
export function studyStage(h: StudyHistory): StudyStage {
  return h.finishedLessons > 0 || h.reviewedCards > 0 ? 'returning' : 'new'
}

export interface StudySections {
  review: boolean
  practiceBySkill: boolean
}

/** First-time users see only the strip's Start lesson and the lesson list; once any history exists nothing is hidden. */
export function studySections(stage: StudyStage): StudySections {
  const on = stage === 'returning'
  return { review: on, practiceBySkill: on }
}
