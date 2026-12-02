import type { CourseSection, GenerationPreferences, GeneratedRoutine, ParsedTime } from '../types/index.js'
import { parseCourseTime, overlap, DAY_NAMES, formatMinutes, timeToSlot } from './time.js'

interface CandidateSection {
  section: CourseSection
  parsed: ParsedTime
}

function normalizeFacultyPrefs(
  prefs?: Record<string, string[]>
): Record<string, string[]> {
  if (!prefs) return {}
  const normalized: Record<string, string[]> = {}
  for (const [course, faculties] of Object.entries(prefs)) {
    normalized[course.trim().toUpperCase()] = faculties.map((f) => f.trim().toUpperCase())
  }
  return normalized
}

export function computeFinalsPerDay(items: Array<CourseSection | CandidateSection>): {
  maxFinalsOnAnyDay: number
  finalsExamSchedule: Record<string, { oddSlotExams: string[]; evenSlotExams: string[] }>
} {
  // Day group mapping at NSU:
  // ST courses share exam days for ST; MW for MW; single days (R, A, F) have their own exam days.
  // Within a day group, Odd slots (1, 3, 5) share an exam day and Even slots (2, 4, 6) share another.
  const groups: Record<string, { odd: string[]; even: string[] }> = {}

  for (const item of items) {
    const isCandidate = 'parsed' in item
    const section = isCandidate ? item.section : item
    const parsed = isCandidate ? item.parsed : parseCourseTime(item)

    // Skip unscheduled / TBA sections
    if (parsed.dayMask === 0 || parsed.s === 0) continue

    const slot = timeToSlot(parsed.s) // 1 = 8:00am, 2 = 9:40am, 3 = 11:20am, etc.
    const dayGroup = parsed.rawDays || 'OTHER'

    if (!groups[dayGroup]) {
      groups[dayGroup] = { odd: [], even: [] }
    }

    const courseLabel = `${section.course}.${section.section} (Slot ${slot})`
    if (slot % 2 === 1) {
      groups[dayGroup].odd.push(courseLabel)
    } else {
      groups[dayGroup].even.push(courseLabel)
    }
  }

  let maxFinalsOnAnyDay = 0
  const finalsExamSchedule: Record<string, { oddSlotExams: string[]; evenSlotExams: string[] }> = {}

  for (const [dayGroup, data] of Object.entries(groups)) {
    finalsExamSchedule[dayGroup] = {
      oddSlotExams: data.odd,
      evenSlotExams: data.even,
    }
    if (data.odd.length > maxFinalsOnAnyDay) maxFinalsOnAnyDay = data.odd.length
    if (data.even.length > maxFinalsOnAnyDay) maxFinalsOnAnyDay = data.even.length
  }

  return {
    maxFinalsOnAnyDay,
    finalsExamSchedule,
  }
}

function buildTimetable(items: CandidateSection[]): GeneratedRoutine['timetable'] {
  const internal: Record<
    string,
    Array<{
      course: string
      section: string
      faculty: string
      start: string
      end: string
      room: string
      startMinutes: number
    }>
  > = {}

  for (const { section, parsed } of items) {
    if (parsed.days.length === 0 || parsed.s === 0) continue

    for (const d of parsed.days) {
      const dayName = DAY_NAMES[d] || d
      if (!internal[dayName]) internal[dayName] = []
      internal[dayName].push({
        course: section.course,
        section: section.section,
        faculty: section.faculty || 'TBA',
        start: formatMinutes(parsed.s),
        end: formatMinutes(parsed.e),
        room: section.room || 'TBA',
        startMinutes: parsed.s,
      })
    }
  }

  const timetable: GeneratedRoutine['timetable'] = {}
  for (const [day, entries] of Object.entries(internal)) {
    entries.sort((a, b) => a.startMinutes - b.startMinutes)
    timetable[day] = entries.map(({ startMinutes: _ignored, ...rest }) => rest)
  }

  return timetable
}

export function solveRoutines(
  sectionsData: CourseSection[],
  targetCourseCodes: string[],
  preferences: GenerationPreferences = {}
): GeneratedRoutine[] {
  // 1. Normalize and deduplicate target course codes preserving caller order
  const uniqueTargetCodes: string[] = []
  const seen = new Set<string>()
  for (const code of targetCourseCodes) {
    const normalized = code.trim().toUpperCase()
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      uniqueTargetCodes.push(normalized)
    }
  }

  const orderIndex = new Map<string, number>()
  uniqueTargetCodes.forEach((code, idx) => orderIndex.set(code, idx))

  const courseCodeMap = new Map<string, CandidateSection[]>()
  for (const sec of sectionsData) {
    const code = sec.course.trim().toUpperCase()
    if (!seen.has(code)) continue
    let list = courseCodeMap.get(code)
    if (!list) {
      list = []
      courseCodeMap.set(code, list)
    }
    list.push({ section: sec, parsed: parseCourseTime(sec) })
  }

  const availableTargetCodes = uniqueTargetCodes.filter((code) => courseCodeMap.has(code))
  if (availableTargetCodes.length === 0) {
    return []
  }

  const facultyPrefs = normalizeFacultyPrefs(preferences.preferredFacultiesByCourse)

  // Pre-filter candidate pools for each course
  const candidatePools: CandidateSection[][] = []
  for (const code of availableTargetCodes) {
    let pool = courseCodeMap.get(code)!

    if (preferences.hasSeatsOnly) {
      pool = pool.filter((item) => item.section.seatsAvailable > 0)
    }

    if (preferences.noEarlyClasses) {
      pool = pool.filter((item) => !(item.parsed.s > 0 && item.parsed.s <= 8 * 60))
    }

    if (preferences.noLateClasses) {
      // Exclude Slot 6 (04:20 PM) and later evening classes
      pool = pool.filter((item) => item.parsed.s === 0 || item.parsed.s < 16 * 60 + 20)
    }

    const prefList = facultyPrefs[code]
    if (prefList?.length) {
      const preferred = pool.filter((item) =>
        prefList.includes((item.section.faculty || '').toUpperCase())
      )
      if (preferred.length > 0) {
        pool = preferred
      }
    }

    if (pool.length === 0) {
      return []
    }

    candidatePools.push(pool)
  }

  // MRV heuristic: search courses with fewest candidate sections first to fail fast
  candidatePools.sort((a, b) => a.length - b.length)

  // 2. Combinatorial Backtracking to find non-conflicting schedules
  const validCombinations: CandidateSection[][] = []
  const maxLimit = preferences.limit || 5

  function backtrack(index: number, currentCombo: CandidateSection[]) {
    if (validCombinations.length >= 250) return
    if (index === candidatePools.length) {
      validCombinations.push([...currentCombo])
      return
    }

    const currentCandidates = candidatePools[index]
    for (const candidate of currentCandidates) {
      let clash = false
      for (const chosen of currentCombo) {
        if (overlap(candidate.parsed, chosen.parsed)) {
          clash = true
          break
        }
      }

      if (!clash) {
        currentCombo.push(candidate)

        if (preferences.maxFinalsPerDay) {
          const finalsInfo = computeFinalsPerDay(currentCombo)
          if (finalsInfo.maxFinalsOnAnyDay > preferences.maxFinalsPerDay) {
            currentCombo.pop()
            continue
          }
        }

        backtrack(index + 1, currentCombo)
        currentCombo.pop()
      }
    }
  }

  backtrack(0, [])

  // 3. Score and Rank combinations
  const ranked = validCombinations.map((combo) => {
    const daysSet = new Set<string>()
    let totalFacultyMatches = 0
    let lateSlotPenalty = 0

    for (const { section, parsed } of combo) {
      parsed.days.forEach((d) => daysSet.add(d))

      if (parsed.s >= 16 * 60) {
        lateSlotPenalty += 1
      }

      const prefFaculty = facultyPrefs[section.course.toUpperCase()]
      if (prefFaculty?.includes((section.faculty || '').toUpperCase())) {
        totalFacultyMatches += 2
      }
    }

    const daysCount = daysSet.size
    let dayPenalty = 0
    if (preferences.maxDays && daysCount > preferences.maxDays) {
      dayPenalty += 10
    }

    const score =
      100 + totalFacultyMatches * 10 - daysCount * 5 - lateSlotPenalty * 2 - dayPenalty

    return {
      combo,
      score,
      daysCount,
      uniqueDays: Array.from(daysSet).map((d) => DAY_NAMES[d] || d),
    }
  })

  ranked.sort((a, b) => b.score - a.score)

  // 4. Format top results in caller's original course order
  return ranked.slice(0, maxLimit).map((item, idx) => {
    const orderedCombo = [...item.combo].sort(
      (a, b) =>
        (orderIndex.get(a.section.course.toUpperCase()) ?? 0) -
        (orderIndex.get(b.section.course.toUpperCase()) ?? 0)
    )
    const finalsInfo = computeFinalsPerDay(orderedCombo)

    return {
      rank: idx + 1,
      score: item.score,
      daysCount: item.daysCount,
      uniqueDays: item.uniqueDays,
      maxFinalsOnAnyDay: finalsInfo.maxFinalsOnAnyDay,
      finalsExamSchedule: finalsInfo.finalsExamSchedule,
      sections: orderedCombo.map(({ section, parsed }) => ({
        course: section.course,
        section: section.section,
        faculty: section.faculty || 'TBA',
        days: section.days || parsed.rawDays || 'TBA',
        time: section.time,
        room: section.room || 'TBA',
        seatsAvailable: section.seatsAvailable,
        slot: parsed.s > 0 ? timeToSlot(parsed.s) : 0,
      })),
      timetable: buildTimetable(orderedCombo),
    }
  })
}
