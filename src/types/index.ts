export interface CourseSection {
  course: string
  section: string
  faculty: string
  days: string
  timeSlot: string
  time: string
  room: string
  seatsAvailable: number
  startTime: string | null
  endTime: string | null
  isRelevant?: boolean
}

export interface ParsedTime {
  days: string[]
  rawDays: string
  s: number
  e: number
  ss: string
  es: string
  dayMask: number
}

export interface SemesterInfo {
  id: string
  name: string
  semester: string
  year: number
  isActive: boolean
  courseCount: number
}

export interface SearchCoursesFilters {
  query?: string
  faculty?: string
  days?: string
  hasSeatsOnly?: boolean
  relevantOnly?: boolean
  semester?: string
  limit?: number
}

export interface SectionSqlFilters {
  hasSeatsOnly?: boolean
  noEarlyClasses?: boolean
  noLateClasses?: boolean
}

export interface CourseRepository {
  listSemesters(): Promise<SemesterInfo[]>
  searchCourses(
    semester: SemesterInfo,
    filters: Omit<SearchCoursesFilters, 'semester'>
  ): Promise<{ count: number; results: CourseSection[] }>
  getSectionsByCourseCodes(
    semester: SemesterInfo,
    courseCodes: string[],
    sqlFilters?: SectionSqlFilters
  ): Promise<CourseSection[]>
}

export interface GenerationPreferences {
  maxDays?: 2 | 3 | 4 | 5 | 6 | null
  maxFinalsPerDay?: number | null // Limit exams on the same day (Odd slots vs Even slots per day)
  dayPattern?: string // e.g. "ST" or "MW" or "RA"
  noEarlyClasses?: boolean // Avoid 08:00 AM slots
  noLateClasses?: boolean // Avoid evening slots (04:20 PM and later)
  hasSeatsOnly?: boolean // Only consider sections with available seats > 0
  preferredFacultiesByCourse?: Record<string, string[]>
  limit?: number
}

export interface GeneratedRoutine {
  rank: number
  score: number
  daysCount: number
  uniqueDays: string[]
  maxFinalsOnAnyDay: number
  finalsExamSchedule: Record<
    string,
    {
      oddSlotExams: string[]
      evenSlotExams: string[]
    }
  >
  sections: Array<{
    course: string
    section: string
    faculty: string
    days: string
    time: string
    room: string
    seatsAvailable: number
    slot: number
  }>
  timetable: Record<
    string,
    Array<{
      course: string
      section: string
      faculty: string
      start: string
      end: string
      room: string
    }>
  >
}
