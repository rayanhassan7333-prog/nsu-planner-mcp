import path from 'path'
import express, { type Response } from 'express'
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createPlannerMcpServer } from './server.js'
import { createPlannerService, UnknownSemesterError } from './services/planner.js'

const app = express()
const port = process.env.PORT || 3000
const planner = createPlannerService()

// In serverless instances, keep a session registry for SSE
const sseTransports = new Map<string, SSEServerTransport>()

function handleRouteError(res: Response, error: unknown): void {
  if (error instanceof UnknownSemesterError) {
    res.status(400).json({ error: error.message })
    return
  }
  console.error('API route error:', error)
  const message = error instanceof Error ? error.message : 'Internal server error'
  res.status(500).json({ error: message })
}

// Standard middleware
app.use((_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*')
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  next()
})
app.use(express.json())

// Serve static assets (logo.png, favicon.ico, etc.) safely across local and Vercel serverless environments
const publicDir = path.join(process.cwd(), 'public')
app.use(express.static(publicDir))

// Health check / root
app.get('/', (_req, res) => {
  res.json({
    status: 'online',
    server: 'nsu-course-planner-mcp',
    version: '1.0.0',
    dataSource: 'supabase',
    protocols: ['streamable-http', 'sse', 'rest-openapi'],
    endpoints: {
      mcp: '/mcp (Streamable HTTP)',
      sse: '/sse (SSE Transport)',
      openapi: '/api/openapi.json (OpenAPI 3.1 Spec for ChatGPT)',
      semesters: '/api/semesters',
      search: '/api/search',
      conflicts: '/api/conflicts',
      generate: '/api/generate',
    },
  })
})

// ==========================================
// REST API Endpoints (Used by ChatGPT Actions)
// ==========================================

// 1. Semesters
app.get('/api/semesters', async (_req, res) => {
  try {
    res.json(await planner.listSemesters())
  } catch (error) {
    handleRouteError(res, error)
  }
})

// 2. Search courses
app.get('/api/search', async (req, res) => {
  try {
    const rawLimit = req.query.limit ? Number(req.query.limit) : undefined
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined

    const result = await planner.searchCourses({
      semester: req.query.semester as string | undefined,
      query: req.query.query as string | undefined,
      faculty: req.query.faculty as string | undefined,
      days: req.query.days as string | undefined,
      hasSeatsOnly: req.query.hasSeatsOnly === 'true',
      relevantOnly: req.query.relevantOnly === 'true',
      limit,
    })
    res.json(result)
  } catch (error) {
    handleRouteError(res, error)
  }
})

// 3. Conflict detection
app.post('/api/conflicts', async (req, res) => {
  try {
    const { sections, semester } = req.body || {}
    const report = await planner.checkConflicts({
      sections: Array.isArray(sections) ? sections : [],
      semester,
    })
    res.json(report)
  } catch (error) {
    handleRouteError(res, error)
  }
})

// 4. Routine generation
app.post('/api/generate', async (req, res) => {
  try {
    const {
      courses: targetCourses,
      maxDays,
      maxFinalsPerDay,
      noEarlyClasses,
      noLateClasses,
      hasSeatsOnly,
      preferredFaculties,
      semester,
      limit,
    } = req.body || {}

    const result = await planner.generateRoutines({
      courses: Array.isArray(targetCourses) ? targetCourses : [],
      maxDays,
      maxFinalsPerDay,
      noEarlyClasses,
      noLateClasses,
      hasSeatsOnly,
      preferredFaculties,
      semester,
      limit,
    })
    res.json(result)
  } catch (error) {
    handleRouteError(res, error)
  }
})

// 5. OpenAPI JSON specification for ChatGPT Actions
app.get('/api/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'NSU Advising Planner API',
      description:
        'Course catalog, clash detection, and routine generation API for North South University (NSU).',
      version: '1.0.0',
    },
    servers: [
      {
        url: 'https://nsu-planner-mcp.vercel.app',
      },
    ],
    paths: {
      '/api/semesters': {
        get: {
          operationId: 'listSemesters',
          summary: 'List available semesters',
          responses: {
            '200': {
              description: 'List of academic terms',
            },
          },
        },
      },
      '/api/search': {
        get: {
          operationId: 'searchCourses',
          summary: 'Search course catalog by course code, faculty, days, seats, or curriculum relevance',
          parameters: [
            {
              name: 'query',
              in: 'query',
              schema: { type: 'string' },
              description: 'Course code query, e.g. CSE115',
            },
            {
              name: 'faculty',
              in: 'query',
              schema: { type: 'string' },
              description: 'Faculty initial, e.g. TBZ',
            },
            {
              name: 'days',
              in: 'query',
              schema: { type: 'string' },
              description: 'Days filter, e.g. ST or MW',
            },
            {
              name: 'hasSeatsOnly',
              in: 'query',
              schema: { type: 'boolean' },
              description: 'Only sections with seats > 0',
            },
            {
              name: 'relevantOnly',
              in: 'query',
              schema: { type: 'boolean' },
              description: 'Only courses flagged as relevant to your curriculum',
            },
            {
              name: 'semester',
              in: 'query',
              schema: { type: 'string' },
              description: 'Semester ID (defaults to active)',
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer' },
              description: 'Maximum sections to return (default 50, max 100)',
            },
          ],
          responses: {
            '200': {
              description: 'Matching course sections',
            },
          },
        },
      },
      '/api/conflicts': {
        post: {
          operationId: 'checkConflicts',
          summary: 'Check if a list of course sections clash in time',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    sections: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          course: { type: 'string' },
                          section: { type: 'string' },
                        },
                        required: ['course', 'section'],
                      },
                    },
                    semester: { type: 'string' },
                  },
                  required: ['sections'],
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Conflict detection report',
            },
          },
        },
      },
      '/api/generate': {
        post: {
          operationId: 'generateRoutines',
          summary: 'Generate optimal conflict-free weekly class routines',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    courses: {
                      type: 'array',
                      items: { type: 'string' },
                      description: 'List of target course codes, e.g. ["CSE115", "MAT116"]',
                    },
                    maxDays: {
                      type: 'integer',
                      description: 'Preferred days per week (2, 3, or 4)',
                    },
                    maxFinalsPerDay: {
                      type: 'integer',
                      description: 'Max final exams allowed on the same exam day',
                    },
                    noEarlyClasses: {
                      type: 'boolean',
                      description: 'Avoid 8:00 AM classes',
                    },
                    noLateClasses: {
                      type: 'boolean',
                      description: 'Avoid evening classes (4:20 PM and later)',
                    },
                    hasSeatsOnly: {
                      type: 'boolean',
                      description: 'Only consider sections with seats available > 0',
                    },
                    preferredFaculties: {
                      type: 'object',
                      additionalProperties: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                      description: 'Course-specific preferred faculty initials',
                    },
                    semester: { type: 'string', description: 'Semester ID' },
                    limit: { type: 'integer', description: 'Number of routines to return' },
                  },
                  required: ['courses'],
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Generated routine options',
            },
          },
        },
      },
    },
  })
})

// 1. Streamable HTTP endpoint (/mcp) - used by Claude & modern MCP clients
app.post('/mcp', async (req, res) => {
  const server = createPlannerMcpServer()
  try {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // Stateless mode
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)

    res.on('close', () => {
      transport.close()
      server.close()
    })
  } catch (error: any) {
    console.error('Error handling MCP request:', error)
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: error.message || 'Internal server error',
        },
        id: null,
      })
    }
  }
})

app.get('/mcp', async (_req, res) => {
  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed. Use POST for Streamable HTTP.',
    },
    id: null,
  })
})

// 2. SSE endpoint (/sse) - used by Gemini & older MCP clients
app.get('/sse', async (_req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')

  const server = createPlannerMcpServer()
  const transport = new SSEServerTransport('/messages', res)

  sseTransports.set(transport.sessionId, transport)

  transport.onclose = () => {
    sseTransports.delete(transport.sessionId)
  }

  await server.connect(transport)
})

// SSE message handler
app.post('/messages', async (req, res) => {
  const sessionId = req.query.sessionId as string
  if (!sessionId) {
    res.status(400).send('Missing sessionId')
    return
  }

  const transport = sseTransports.get(sessionId)
  if (!transport) {
    res.status(404).send('Session not found or expired')
    return
  }

  await transport.handlePostMessage(req, res)
})

export default app

if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`NSU Planner MCP Server running on port ${port}`)
  })
}
