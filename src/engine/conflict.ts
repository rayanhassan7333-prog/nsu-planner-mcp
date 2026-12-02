import type { CourseSection, ParsedTime } from '../types/index.js'
import { parseCourseTime, overlap, DAY_NAMES } from './time.js'

export interface ConflictDetail {
  hasConflict: boolean
  conflicts: Array<{
    courseA: string
    sectionA: string
    timeA: string
    courseB: string
    sectionB: string
    timeB: string
    overlappingDays: string[]
    reason: string
  }>
}

export function checkSectionsForConflicts(sections: CourseSection[]): ConflictDetail {
  const parsedTimes: Array<{ row: CourseSection; parsed: ParsedTime }> = sections.map((row) => ({
    row,
    parsed: parseCourseTime(row),
  }))

  const conflicts: ConflictDetail['conflicts'] = []

  for (let i = 0; i < parsedTimes.length; i++) {
    for (let j = i + 1; j < parsedTimes.length; j++) {
      const a = parsedTimes[i]
      const b = parsedTimes[j]

      if (overlap(a.parsed, b.parsed)) {
        const sharedDayChars = a.parsed.days.filter((d) => b.parsed.days.includes(d))
        const overlappingDays = sharedDayChars.map((d) => DAY_NAMES[d] || d)

        conflicts.push({
          courseA: a.row.course,
          sectionA: a.row.section,
          timeA: a.row.time,
          courseB: b.row.course,
          sectionB: b.row.section,
          timeB: b.row.time,
          overlappingDays,
          reason: `Time clash between ${a.row.course} Sec ${a.row.section} and ${b.row.course} Sec ${b.row.section} on ${overlappingDays.join(', ')}`,
        })
      }
    }
  }

  return {
    hasConflict: conflicts.length > 0,
    conflicts,
  }
}
