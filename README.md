# NSU Course Planner MCP Server

Model Context Protocol (MCP) server and REST API for North South University (NSU) course advising, schedule planning, and conflict detection — backed directly by live course catalog data in Supabase (`public.courses_list`).

## Features
- **Live Supabase Catalog**: Queries indexed course offerings in Postgres (`public.courses_list`) and auto-detects the active semester via `get_semesters()`. Adding a new semester to Supabase updates the server automatically with no redeploys.
- **SQL-Level Filtering**: Pushes course code, faculty, day pattern, open-seat, curriculum-relevance (`is_relevant`), and early/late time-window filters down to Postgres.
- **Deterministic Time Solver**: Uses pre-parsed `start_time`/`end_time` columns (with string fallback for `TBA`) for conflict detection and backtracking routine optimization.
- **Preferences Engine**: Filter by preferred faculties, open seats, early/late class avoidance, max class days per week, and max final exams per day.
- **Multi-Transport**: Supports Streamable HTTP (`/mcp`), Server-Sent Events (`/sse`), stdio (`dist/stdio.js`), and OpenAPI 3.1 REST endpoints (`/api/*`).

## MCP Tools Exposed
1. `list_semesters`: Discover all available active and historical semester catalogs from Supabase.
2. `search_courses`: Search sections by course code, faculty initials, days, open seats (`hasSeatsOnly`), or curriculum relevance (`relevantOnly`).
3. `check_conflicts`: Verify if a list of course sections clash in time.
4. `generate_routines`: Generate optimal, clash-free routine combinations for target courses (with `hasSeatsOnly`, `maxDays`, `maxFinalsPerDay`, `noEarlyClasses`, `noLateClasses`, and `preferredFaculties`).

## Environment Variables
Copy `.env.example` to `.env` and set your Supabase project credentials:
```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key_here
```

## Local Development
```bash
npm install
npm run build
npm test
npm run dev
```
The MCP endpoints will be available at `http://localhost:3000/mcp` and `http://localhost:3000/sse`.

## Deploying to Vercel
1. Configure `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in your Vercel project environment variables.
2. Deploy:
```bash
vercel --prod
```
3. Connect `https://nsu-planner-mcp.vercel.app/mcp` (or `/sse`) in your MCP client.
