# STEC Solar Solution — Claude Code Instructions

## IMPORTANT: Graphify-first workflow

This repository already has a generated Graphify knowledge graph.

Before exploring the codebase broadly:

1. Read `graphify-out/GRAPH_REPORT.md`.
2. Use Graphify queries to locate relevant code.
3. Only read the specific source files needed for the task.
4. Do NOT recursively scan or read the entire repository unless absolutely necessary.
5. Do NOT repeatedly read unchanged files.

Graphify files:
- `graphify-out/GRAPH_REPORT.md`
- `graphify-out/graph.json`
- `graphify-out/graph.html`

## Preferred workflow

For every development task:

1. Understand the requested change.
2. Consult `graphify-out/GRAPH_REPORT.md`.
3. Run targeted Graphify queries if needed.
4. Identify the smallest set of relevant files.
5. Read only those files.
6. Make the required changes.
7. Run build/tests.
8. Report exactly what was changed.

## Token efficiency

Avoid unnecessary repository-wide exploration.

Prefer:

Graphify → relevant files → inspect → edit → test.

Do not spend tokens explaining code that does not need modification.

## Existing architecture

The project contains:
- frontend application
- Supabase integration
- Supabase SQL migrations
- client information
- energy profiles
- technical inspections
- system configurations
- system recommendations
- products
- pricing packages
- proposal-related data
- proposal email logs
- admin profiles
- audit logs

Preserve existing working functionality.

## Database

SQL parsing is enabled in Graphify.

Before changing Supabase/database functionality:
- inspect the relevant migration/schema
- check dependencies
- avoid duplicate tables or columns
- preserve existing data
- use safe migrations

## Development rules

Do not rewrite working modules unnecessarily.

Prefer small, reliable changes.

Before completing a task:
- run the appropriate build
- check for errors
- verify imports
- verify database dependencies
- verify affected user flows