import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { createPlannerService } from './services/planner.js'
import type { CourseRepository } from './types/index.js'
import { NSU_SERVER_ICONS } from './icons.js'

function formatToolError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: message,
      },
    ],
  }
}

export function createPlannerMcpServer(repo?: CourseRepository): McpServer {
  const planner = createPlannerService(repo)

  const server = new McpServer(
    {
      name: 'NSU Advising Planner',
      title: 'NSU Course Planner',
      version: '1.0.0',
      description:
        'North South University (NSU) course advising, schedule planning, and clash detection MCP server.',
      websiteUrl: 'https://nsu-planner-mcp.vercel.app',
      icons: NSU_SERVER_ICONS,
    },
    {
      capabilities: {
        tools: {},
      },
    }
  )

  // 1. Tool: list_semesters
  server.tool(
    'list_semesters',
    'List all available academic semesters (active and historical) stored in Supabase.',
    {},
    async () => {
      try {
        const semesters = await planner.listSemesters()
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(semesters, null, 2),
            },
          ],
        }
      } catch (error) {
        return formatToolError(error)
      }
    }
  )

  // 2. Tool: search_courses
  server.tool(
    'search_courses',
    'Search course catalog by course code, faculty initials, days, open seats, or curriculum relevance.',
    {
      query: z.string().optional().describe('Course code query, e.g. "CSE115" or "MAT"'),
      faculty: z.string().optional().describe('Faculty initial query, e.g. "TBZ" or "RAH1"'),
      days: z.string().optional().describe('Days filter, e.g. "ST" or "MW" or "R"'),
      hasSeatsOnly: z
        .boolean()
        .optional()
        .describe('Only show sections with seats available > 0'),
      relevantOnly: z
        .boolean()
        .optional()
        .describe('Only show courses flagged as relevant to your curriculum (is_relevant = true)'),
      semester: z
        .string()
        .optional()
        .describe('Semester ID, e.g. "spring2027" or "fall2026" (defaults to active)'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe('Maximum number of matching sections to return (default 50, max 100)'),
    },
    async (args) => {
      try {
        const result = await planner.searchCourses(args)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        }
      } catch (error) {
        return formatToolError(error)
      }
    }
  )

  // 3. Tool: check_conflicts
  server.tool(
    'check_conflicts',
    'Check if a specific set of course sections have any time clashes or overlaps.',
    {
      sections: z
        .array(
          z.object({
            course: z.string().describe('Course code, e.g. CSE115'),
            section: z.string().describe('Section number, e.g. "1"'),
          })
        )
        .describe('List of course sections to check'),
      semester: z
        .string()
        .optional()
        .describe('Semester ID, e.g. "spring2027" or "fall2026" (defaults to active)'),
    },
    async (args) => {
      try {
        const report = await planner.checkConflicts(args)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(report, null, 2),
            },
          ],
        }
      } catch (error) {
        return formatToolError(error)
      }
    }
  )

  // 4. Tool: generate_routines
  server.tool(
    'generate_routines',
    'Generate optimal non-conflicting weekly routines for a set of target courses with preferences.',
    {
      courses: z
        .array(z.string())
        .describe('List of target course codes, e.g. ["CSE115", "MAT116", "ENG102"]'),
      maxDays: z.number().optional().describe('Preferred max days per week, e.g. 2 or 4'),
      maxFinalsPerDay: z
        .number()
        .optional()
        .describe(
          'Maximum number of final exams you can handle on the same day (e.g. 1 or 2). Odd slots (1,3,5) and Even slots (2,4,6) share final exam days at NSU.'
        ),
      noEarlyClasses: z.boolean().optional().describe('Avoid 08:00 AM slots if possible'),
      noLateClasses: z
        .boolean()
        .optional()
        .describe('Avoid late evening classes (04:20 PM and later)'),
      hasSeatsOnly: z
        .boolean()
        .optional()
        .describe('Only consider sections with open seats (seats_available > 0)'),
      preferredFaculties: z
        .record(z.string(), z.array(z.string()))
        .optional()
        .describe('Course-specific preferred faculty initials, e.g. {"CSE115": ["TBZ"]}'),
      semester: z
        .string()
        .optional()
        .describe('Semester ID, e.g. "spring2027" or "fall2026" (defaults to active)'),
      limit: z
        .number()
        .optional()
        .describe('Number of top routine combinations to return (default 3)'),
    },
    async (args) => {
      try {
        const result = await planner.generateRoutines(args)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        }
      } catch (error) {
        return formatToolError(error)
      }
    }
  )

  return server
}
