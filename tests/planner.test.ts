import test from 'node:test'
import assert from 'node:assert/strict'
import { parseScheduleTime, parseCourseTime, overlap } from '../src/engine/time.js'
import { checkSectionsForConflicts } from '../src/engine/conflict.js'
import { solveRoutines } from '../src/engine/solver.js'
import { createPlannerService, UnknownSemesterError } from '../src/services/planner.js'
import type {
  CourseRepository,
  CourseSection,
  SemesterInfo,
} from '../src/types/index.js'

const FIXTURE_SEMESTERS: SemesterInfo[] = [
  {
    id: 'spring2027',
    name: 'Spring 2027',
    semester: 'Spring',
    year: 2027,
    isActive: true,
    courseCount: 6,
  },
  {
    id: 'fall2026',
    name: 'Fall 2026',
    semester: 'Fall',
    year: 2026,
    isActive: false,
    courseCount: 6,
  },
]

const FIXTURE_SECTIONS: CourseSection[] = [
  {
    course: 'CSE115',
    section: '1',
    faculty: 'NVA',
    days: 'ST',
    timeSlot: '08:00 AM - 09:30 AM',
    time: 'ST 08:00 AM - 09:30 AM',
    room: 'SAC308',
    seatsAvailable: 5,
    startTime: '08:00:00',
    endTime: '09:30:00',
    isRelevant: false,
  },
  {
    course: 'CSE115',
    section: '2',
    faculty: 'RJP',
    days: 'ST',
    timeSlot: '09:40 AM - 11:10 AM',
    time: 'ST 09:40 AM - 11:10 AM',
    room: 'SAC310',
    seatsAvailable: 0,
    startTime: '09:40:00',
    endTime: '11:10:00',
    isRelevant: false,
  },
  {
    course: 'CSE115',
    section: '3',
    faculty: 'TBZ',
    days: 'MW',
    timeSlot: '01:00 PM - 02:30 PM',
    time: 'MW 01:00 PM - 02:30 PM',
    room: 'SAC305',
    seatsAvailable: 12,
    startTime: '13:00:00',
    endTime: '14:30:00',
    isRelevant: false,
  },
  {
    course: 'MAT116',
    section: '1',
    faculty: 'ZHN',
    days: 'MW',
    timeSlot: '09:40 AM - 11:10 AM',
    time: 'MW 09:40 AM - 11:10 AM',
    room: 'NAC401',
    seatsAvailable: 8,
    startTime: '09:40:00',
    endTime: '11:10:00',
    isRelevant: true,
  },
  {
    course: 'MAT116',
    section: '2',
    faculty: 'AKM',
    days: 'ST',
    timeSlot: '04:20 PM - 05:50 PM',
    time: 'ST 04:20 PM - 05:50 PM',
    room: 'NAC402',
    seatsAvailable: 10,
    startTime: '16:20:00',
    endTime: '17:50:00',
    isRelevant: true,
  },
  {
    course: 'ENG102',
    section: '1',
    faculty: 'SLN',
    days: 'MW',
    timeSlot: '11:20 AM - 12:50 PM',
    time: 'MW 11:20 AM - 12:50 PM',
    room: 'NAC202',
    seatsAvailable: 4,
    startTime: '11:20:00',
    endTime: '12:50:00',
    isRelevant: true,
  },
  {
    course: 'BUS251',
    section: '1',
    faculty: 'TBA',
    days: 'TBA',
    timeSlot: 'TBA',
    time: 'TBA',
    room: 'TBA',
    seatsAvailable: 20,
    startTime: null,
    endTime: null,
    isRelevant: false,
  },
]

function createMockRepo(): CourseRepository {
  return {
    async listSemesters() {
      return FIXTURE_SEMESTERS
    },
    async searchCourses(_semester, filters) {
      let results = [...FIXTURE_SECTIONS]
      if (filters.query) {
        const q = filters.query.trim().toUpperCase()
        results = results.filter((c) => c.course.toUpperCase().includes(q))
      }
      if (filters.faculty) {
        const f = filters.faculty.trim().toUpperCase()
        results = results.filter((c) => c.faculty.toUpperCase().includes(f))
      }
      if (filters.days) {
        const d = filters.days.trim().toUpperCase()
        results = results.filter((c) => c.days.toUpperCase().includes(d))
      }
      if (filters.hasSeatsOnly) {
        results = results.filter((c) => c.seatsAvailable > 0)
      }
      if (filters.relevantOnly) {
        results = results.filter((c) => c.isRelevant === true)
      }
      const limit = filters.limit ?? 50
      return { count: results.length, results: results.slice(0, limit) }
    },
    async getSectionsByCourseCodes(_semester, courseCodes, sqlFilters) {
      const codeSet = new Set(courseCodes.map((c) => c.trim().toUpperCase()))
      let results = FIXTURE_SECTIONS.filter((c) => codeSet.has(c.course.toUpperCase()))
      if (sqlFilters?.hasSeatsOnly) {
        results = results.filter((c) => c.seatsAvailable > 0)
      }
      if (sqlFilters?.noEarlyClasses) {
        results = results.filter((c) => !c.startTime || c.startTime > '08:00:00')
      }
      if (sqlFilters?.noLateClasses) {
        results = results.filter((c) => !c.startTime || c.startTime < '16:20:00')
      }
      return results
    },
  }
}

test('time parser handles SQL startTime/endTime, string fallback, and TBA safely', () => {
  const fromSql = parseCourseTime(FIXTURE_SECTIONS[2])
  assert.deepEqual(fromSql.days, ['M', 'W'])
  assert.equal(fromSql.s, 13 * 60)
  assert.equal(fromSql.e, 14 * 60 + 30)

  const fromString = parseCourseTime({
    days: 'ST',
    startTime: null,
    endTime: null,
    time: 'ST 09:40 AM - 11:10 AM',
  })
  assert.deepEqual(fromString.days, ['S', 'T'])
  assert.equal(fromString.s, 9 * 60 + 40)
  assert.equal(fromString.e, 11 * 60 + 10)

  const tba = parseScheduleTime('TBA')
  assert.deepEqual(tba.days, [])
  assert.equal(tba.dayMask, 0)
  assert.equal(tba.s, 0)

  const tbaSql = parseCourseTime(FIXTURE_SECTIONS[6])
  assert.deepEqual(tbaSql.days, [])
  assert.equal(tbaSql.dayMask, 0)
})

test('overlap detection flags clashes correctly', () => {
  const a = parseScheduleTime('ST 09:40 AM - 11:10 AM')
  const b = parseScheduleTime('ST 10:00 AM - 11:30 AM')
  const c = parseScheduleTime('MW 09:40 AM - 11:10 AM')

  assert.equal(overlap(a, b), true, 'Same day overlapping time should clash')
  assert.equal(overlap(a, c), false, 'Different days should never clash')
})

test('conflict checker reports section collisions', () => {
  const sections: CourseSection[] = [
    {
      course: 'CSE115',
      section: '1',
      faculty: 'NVA',
      days: 'ST',
      timeSlot: '09:40 AM - 11:10 AM',
      time: 'ST 09:40 AM - 11:10 AM',
      room: 'SAC308',
      seatsAvailable: 10,
      startTime: '09:40:00',
      endTime: '11:10:00',
    },
    {
      course: 'MAT116',
      section: '1',
      faculty: 'ZHN',
      days: 'ST',
      timeSlot: '09:40 AM - 11:10 AM',
      time: 'ST 09:40 AM - 11:10 AM',
      room: 'NAC401',
      seatsAvailable: 10,
      startTime: '09:40:00',
      endTime: '11:10:00',
    },
  ]

  const report = checkSectionsForConflicts(sections)
  assert.equal(report.hasConflict, true)
  assert.equal(report.conflicts.length, 1)
})

test('solver generates conflict-free routine, sorts timetable chronologically, and enforces filters', () => {
  const routines = solveRoutines(
    FIXTURE_SECTIONS,
    ['CSE115', 'MAT116', 'ENG102'],
    {
      hasSeatsOnly: true,
      noEarlyClasses: true,
      noLateClasses: true,
      limit: 3,
    }
  )

  assert.equal(routines.length, 1)
  const r = routines[0]
  assert.deepEqual(
    r.sections.map((s) => `${s.course}.${s.section}`),
    ['CSE115.3', 'MAT116.1', 'ENG102.1']
  )

  // Verify chronological sorting on Monday (9:40 AM -> 11:20 AM -> 1:00 PM)
  const mondayStarts = r.timetable.Monday.map((entry) => entry.start)
  assert.deepEqual(mondayStarts, ['9:40 AM', '11:20 AM', '1:00 PM'])

  // Verify no conflicts among chosen sections
  const chosenSections = r.sections.map(
    (s) => FIXTURE_SECTIONS.find((f) => f.course === s.course && f.section === s.section)!
  )
  assert.equal(checkSectionsForConflicts(chosenSections).hasConflict, false)
})

test('solver enforces maxFinalsPerDay and handles TBA sections gracefully', () => {
  // CSE115.3 (MW slot 4, even) + MAT116.1 (MW slot 2, even) share MW even final day -> maxFinalsOnAnyDay = 2
  const blockedByStrictFinals = solveRoutines(
    FIXTURE_SECTIONS,
    ['CSE115', 'MAT116', 'ENG102'],
    {
      hasSeatsOnly: true,
      noEarlyClasses: true,
      noLateClasses: true,
      maxFinalsPerDay: 1,
    }
  )
  assert.equal(blockedByStrictFinals.length, 0)

  const allowedTwoFinals = solveRoutines(
    FIXTURE_SECTIONS,
    ['CSE115', 'MAT116', 'ENG102'],
    {
      hasSeatsOnly: true,
      noEarlyClasses: true,
      noLateClasses: true,
      maxFinalsPerDay: 2,
    }
  )
  assert.equal(allowedTwoFinals.length, 1)
  assert.equal(allowedTwoFinals[0].maxFinalsOnAnyDay, 2)

  // With BUS251 (TBA), solver should still produce a valid routine without throwing or creating bogus days
  const withTba = solveRoutines(FIXTURE_SECTIONS, ['CSE115', 'BUS251'], {
    hasSeatsOnly: true,
    noEarlyClasses: true,
  })
  assert.equal(withTba.length, 1)
  assert.equal(withTba[0].sections.find((s) => s.course === 'BUS251')?.slot, 0)
})

test('planner service resolves semesters, handles filters, and reports missing courses', async () => {
  const service = createPlannerService(createMockRepo())

  const semesters = await service.listSemesters()
  assert.equal(semesters.length, 2)
  assert.equal(semesters[0].id, 'spring2027')

  const defaultSem = await service.resolveSemester()
  assert.equal(defaultSem.id, 'spring2027')

  const normalizedSem = await service.resolveSemester('Fall 2026')
  assert.equal(normalizedSem.id, 'fall2026')

  await assert.rejects(
    () => service.resolveSemester('winter2099'),
    (err: unknown) => err instanceof UnknownSemesterError && err.statusCode === 400
  )

  const searchRes = await service.searchCourses({
    relevantOnly: true,
    hasSeatsOnly: true,
  })
  assert.equal(searchRes.semesterId, 'spring2027')
  assert.equal(searchRes.count, 3)

  const conflictRes = await service.checkConflicts({
    sections: [
      { course: 'CSE115', section: '01' },
      { course: 'MAT116', section: '1' },
      { course: 'UNKNOWN101', section: '1' },
    ],
  })
  assert.equal(conflictRes.checkedSectionsCount, 2)
  assert.deepEqual(conflictRes.missingFromCatalog, ['UNKNOWN101 Section 1'])
  assert.equal(conflictRes.hasConflict, false)

  const genRes = await service.generateRoutines({
    courses: ['CSE115', 'FAKE999'],
    hasSeatsOnly: true,
    noEarlyClasses: true,
  })
  assert.deepEqual(genRes.missingCourses, ['FAKE999'])
  assert.equal(genRes.foundRoutinesCount, 1)
})
