import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type {
  CourseRepository,
  CourseSection,
  SearchCoursesFilters,
  SectionSqlFilters,
  SemesterInfo,
} from '../types/index.js'

interface DbCourseRow {
  course_code: string
  section: number
  faculty: string | null
  days: string | null
  time_slot: string | null
  room: string | null
  seats_available: number | null
  start_time: string | null
  end_time: string | null
  is_relevant: boolean | null
}

interface DbSemesterRow {
  id: string
  name: string
  semester: string
  year: number
  course_count: number
  is_active: boolean
}

const COURSE_COLUMNS =
  'course_code,section,faculty,days,time_slot,room,seats_available,start_time,end_time,is_relevant'

const SEMESTER_CACHE_TTL_MS = 5 * 60 * 1000
const DEFAULT_SEARCH_LIMIT = 50
const MAX_SEARCH_LIMIT = 100

let supabaseClient: SupabaseClient | null = null
let envLoaded = false
let semesterCache: { expiresAt: number; data: SemesterInfo[] } | null = null

function ensureEnvLoaded(): void {
  if (envLoaded) return
  envLoaded = true

  if (
    process.env.SUPABASE_URL &&
    (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY)
  ) {
    return
  }

  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  const envPath = path.resolve(moduleDir, '../../.env')
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath })
  }
}

function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) return supabaseClient

  ensureEnvLoaded()
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY

  if (!url || !key) {
    throw new Error(
      'Missing Supabase configuration. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.'
    )
  }

  supabaseClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
  return supabaseClient
}

export function mapDbRowToSection(row: DbCourseRow): CourseSection {
  const days = (row.days || 'TBA').trim()
  const timeSlot = (row.time_slot || 'TBA').trim()
  const isTba =
    days.toUpperCase() === 'TBA' || timeSlot.toUpperCase() === 'TBA' || !days || !timeSlot

  return {
    course: row.course_code,
    section: String(row.section),
    faculty: (row.faculty || 'TBA').trim() || 'TBA',
    days,
    timeSlot,
    time: isTba ? 'TBA' : `${days} ${timeSlot}`,
    room: (row.room || 'TBA').trim() || 'TBA',
    seatsAvailable: Number(row.seats_available ?? 0),
    startTime: row.start_time,
    endTime: row.end_time,
    isRelevant: row.is_relevant ?? undefined,
  }
}

export function clearSemesterCache(): void {
  semesterCache = null
}

export const supabaseCourseRepository: CourseRepository = {
  async listSemesters(): Promise<SemesterInfo[]> {
    const now = Date.now()
    if (semesterCache && semesterCache.expiresAt > now) {
      return semesterCache.data
    }

    const client = getSupabaseClient()
    const { data, error } = await client.rpc('get_semesters')
    if (error) {
      throw new Error(`Failed to fetch semesters from Supabase: ${error.message}`)
    }

    const rows = (data || []) as DbSemesterRow[]
    const mapped: SemesterInfo[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      semester: row.semester,
      year: Number(row.year),
      isActive: Boolean(row.is_active),
      courseCount: Number(row.course_count),
    }))

    semesterCache = {
      expiresAt: now + SEMESTER_CACHE_TTL_MS,
      data: mapped,
    }
    return mapped
  },

  async searchCourses(
    semester: SemesterInfo,
    filters: Omit<SearchCoursesFilters, 'semester'>
  ): Promise<{ count: number; results: CourseSection[] }> {
    const client = getSupabaseClient()
    const clampedLimit = Math.min(
      Math.max(1, filters.limit ?? DEFAULT_SEARCH_LIMIT),
      MAX_SEARCH_LIMIT
    )

    let queryBuilder = client
      .from('courses_list')
      .select(COURSE_COLUMNS, { count: 'exact' })
      .eq('semester', semester.semester)
      .eq('year', semester.year)

    if (filters.query?.trim()) {
      const q = filters.query.trim().toUpperCase()
      queryBuilder = queryBuilder.ilike('course_code', `%${q}%`)
    }

    if (filters.faculty?.trim()) {
      const f = filters.faculty.trim().toUpperCase()
      queryBuilder = queryBuilder.ilike('faculty', `%${f}%`)
    }

    if (filters.days?.trim()) {
      const d = filters.days.trim().toUpperCase()
      queryBuilder = queryBuilder.ilike('days', `%${d}%`)
    }

    if (filters.hasSeatsOnly) {
      queryBuilder = queryBuilder.gt('seats_available', 0)
    }

    if (filters.relevantOnly) {
      queryBuilder = queryBuilder.eq('is_relevant', true)
    }

    const { data, count, error } = await queryBuilder
      .order('course_code', { ascending: true })
      .order('section', { ascending: true })
      .limit(clampedLimit)

    if (error) {
      throw new Error(`Failed to search courses in Supabase: ${error.message}`)
    }

    const mapped = ((data || []) as DbCourseRow[]).map(mapDbRowToSection)
    return {
      count: count ?? mapped.length,
      results: mapped,
    }
  },

  async getSectionsByCourseCodes(
    semester: SemesterInfo,
    courseCodes: string[],
    sqlFilters?: SectionSqlFilters
  ): Promise<CourseSection[]> {
    const normalizedCodes = Array.from(
      new Set(courseCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))
    )
    if (normalizedCodes.length === 0) {
      return []
    }

    const client = getSupabaseClient()
    let queryBuilder = client
      .from('courses_list')
      .select(COURSE_COLUMNS)
      .eq('semester', semester.semester)
      .eq('year', semester.year)
      .in('course_code', normalizedCodes)

    if (sqlFilters?.hasSeatsOnly) {
      queryBuilder = queryBuilder.gt('seats_available', 0)
    }

    // Combine time filters into a single .or() call because PostgREST overwrites earlier .or() calls
    if (sqlFilters?.noEarlyClasses && sqlFilters?.noLateClasses) {
      queryBuilder = queryBuilder.or(
        'start_time.is.null,and(start_time.gt.08:00:00,start_time.lt.16:20:00)'
      )
    } else if (sqlFilters?.noEarlyClasses) {
      queryBuilder = queryBuilder.or('start_time.is.null,start_time.gt.08:00:00')
    } else if (sqlFilters?.noLateClasses) {
      queryBuilder = queryBuilder.or('start_time.is.null,start_time.lt.16:20:00')
    }

    const { data, error } = await queryBuilder
      .order('course_code', { ascending: true })
      .order('section', { ascending: true })
      .limit(1000)

    if (error) {
      throw new Error(`Failed to fetch course sections from Supabase: ${error.message}`)
    }

    return ((data || []) as DbCourseRow[]).map(mapDbRowToSection)
  },
}
