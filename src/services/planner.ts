import { supabaseCourseRepository } from '../data/index.js'
import { checkSectionsForConflicts } from '../engine/conflict.js'
import { solveRoutines } from '../engine/solver.js'
import type {
  CourseRepository,
  CourseSection,
  GenerationPreferences,
  SearchCoursesFilters,
  SemesterInfo,
} from '../types/index.js'

export class UnknownSemesterError extends Error {
  readonly statusCode = 400

  constructor(requested: string, availableIds: string[]) {
    super(
      `Unknown semester "${requested}". Available semesters: ${availableIds.join(', ')}.`
    )
    this.name = 'UnknownSemesterError'
  }
}

export interface CheckConflictsInput {
  sections: Array<{ course: string; section: string }>
  semester?: string
}

export interface GenerateRoutinesInput {
  courses: string[]
  maxDays?: number
  maxFinalsPerDay?: number
  noEarlyClasses?: boolean
  noLateClasses?: boolean
  hasSeatsOnly?: boolean
  preferredFaculties?: Record<string, string[]>
  semester?: string
  limit?: number
}

function normalizeSectionNumber(value: string): string {
  const trimmed = String(value).trim()
  const numeric = Number(trimmed)
  if (trimmed !== '' && Number.isInteger(numeric) && numeric >= 0) {
    return String(numeric)
  }
  return trimmed.toUpperCase()
}

export function createPlannerService(
  repo: CourseRepository = supabaseCourseRepository
) {
  async function listSemesters(): Promise<SemesterInfo[]> {
    return repo.listSemesters()
  }

  async function resolveSemester(semesterInput?: string): Promise<SemesterInfo> {
    const semesters = await repo.listSemesters()
    if (semesters.length === 0) {
      throw new Error('No semesters available in database.')
    }

    if (semesterInput?.trim()) {
      const normalized = semesterInput.toLowerCase().replace(/[^a-z0-9]/g, '')
      const match = semesters.find((s) => s.id === normalized)
      if (!match) {
        throw new UnknownSemesterError(
          semesterInput,
          semesters.map((s) => s.id)
        )
      }
      return match
    }

    return semesters.find((s) => s.isActive) ?? semesters[0]
  }

  async function searchCourses(filters: SearchCoursesFilters) {
    const sem = await resolveSemester(filters.semester)
    const { count, results } = await repo.searchCourses(sem, {
      query: filters.query,
      faculty: filters.faculty,
      days: filters.days,
      hasSeatsOnly: filters.hasSeatsOnly,
      relevantOnly: filters.relevantOnly,
      limit: filters.limit,
    })

    return {
      semester: sem.name,
      semesterId: sem.id,
      count,
      results,
    }
  }

  async function checkConflicts(input: CheckConflictsInput) {
    const sem = await resolveSemester(input.semester)
    const requested = input.sections || []
    const uniqueCodes = Array.from(
      new Set(requested.map((item) => item.course.trim().toUpperCase()).filter(Boolean))
    )

    const catalogSections = await repo.getSectionsByCourseCodes(sem, uniqueCodes)
    const foundSections: CourseSection[] = []
    const missingFromCatalog: string[] = []

    for (const item of requested) {
      const targetCourse = item.course.trim().toUpperCase()
      const targetSection = normalizeSectionNumber(item.section)
      const match = catalogSections.find(
        (c) =>
          c.course.toUpperCase() === targetCourse &&
          normalizeSectionNumber(c.section) === targetSection
      )
      if (match) {
        foundSections.push(match)
      } else {
        missingFromCatalog.push(`${item.course} Section ${item.section}`)
      }
    }

    const report = checkSectionsForConflicts(foundSections)
    return {
      semester: sem.name,
      semesterId: sem.id,
      checkedSectionsCount: foundSections.length,
      missingFromCatalog,
      hasConflict: report.hasConflict,
      conflicts: report.conflicts,
    }
  }

  async function generateRoutines(input: GenerateRoutinesInput) {
    const sem = await resolveSemester(input.semester)
    const normalizedCourses = Array.from(
      new Set((input.courses || []).map((c) => c.trim().toUpperCase()).filter(Boolean))
    )

    const sections = await repo.getSectionsByCourseCodes(sem, normalizedCourses, {
      hasSeatsOnly: input.hasSeatsOnly,
      noEarlyClasses: input.noEarlyClasses,
      noLateClasses: input.noLateClasses,
    })

    const foundCourseSet = new Set(sections.map((s) => s.course.toUpperCase()))
    const missingCourses = normalizedCourses.filter((c) => !foundCourseSet.has(c))

    const preferences: GenerationPreferences = {
      maxDays: (input.maxDays as GenerationPreferences['maxDays']) || null,
      maxFinalsPerDay: input.maxFinalsPerDay || null,
      noEarlyClasses: input.noEarlyClasses,
      noLateClasses: input.noLateClasses,
      hasSeatsOnly: input.hasSeatsOnly,
      preferredFacultiesByCourse: input.preferredFaculties,
      limit: input.limit || 3,
    }

    const routines = solveRoutines(sections, normalizedCourses, preferences)

    return {
      semester: sem.name,
      semesterId: sem.id,
      targetCourses: normalizedCourses,
      missingCourses,
      foundRoutinesCount: routines.length,
      routines,
    }
  }

  return {
    listSemesters,
    resolveSemester,
    searchCourses,
    checkConflicts,
    generateRoutines,
  }
}
