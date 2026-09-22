# Codex Project Instructions



## Primary Goal



Work efficiently and minimize unnecessary context usage.



Do not scan or read the entire repository unless the task genuinely

requires repository-wide analysis.



Prefer targeted inspection and minimal edits.



---



## Workflow



For every task:



1\. Identify the type of task.

2\. Start from files explicitly named by the user.

3\. If the location is unknown, consult the existing Graphify project map

&#x20;  before broad repository exploration.

4\. Read only the files required to understand and implement the change.

5\. Load specialized project knowledge only when relevant.

6\. Make the smallest safe change.

7\. Do not refactor unrelated code.

8\. Validate only what is necessary for the change.

9\. Keep explanations concise.



---



## Graphify



The repository already contains:



- graphify-out/GRAPH\_REPORT.md

- graphify-out/graph.json

- assistant-knowledge/



Use Graphify as a navigation aid when the location or relationship of

code is unclear.



Do not read the entire GRAPH\_REPORT.md or graph.json for every task.



Do not regenerate Graphify before every edit.



Use Graphify only when it can reduce repository exploration.



---



## Knowledge Router



Load knowledge selectively.



### Solar sizing or engineering

Use relevant files from:



assistant-knowledge/engineering/



### Product compatibility

Use relevant files from:



assistant-knowledge/compatibility/



### Solar products

Use relevant files from:



assistant-knowledge/products/



### Installation or technical inspection

Use relevant files from:



assistant-knowledge/installation/



### Proposal behavior or terminology

Use relevant files from:



assistant-knowledge/proposals/



### Warranty

Use relevant files from:



assistant-knowledge/warranties/



### Maintenance

Use relevant files from:



assistant-knowledge/maintenance/



### General solar questions

Use relevant files from:



assistant-knowledge/faq/



Do not load these directories when they are unrelated to the requested

code change.



---



## UI Tasks



For simple UI changes such as:



- spacing

- typography

- colors

- card layout

- alignment

- responsive styling

- text changes



start from the relevant HTML/CSS/JS/component only.



Do not inspect Supabase, SQL migrations, Edge Functions, proposal

calculations, or unrelated application modules.



---



## Backend Tasks



Only inspect backend/Supabase code when the requested task involves:



- database operations

- authentication

- email

- Edge Functions

- API behavior

- persistence

- proposal submission



Do not modify backend behavior during a UI-only task.



---



## Editing Rules



Prefer modifying existing code over creating new architecture.



Do not:



- refactor unrelated files

- rename unrelated components

- install packages unless necessary

- change database schema unless requested

- change calculations unless requested

- change email behavior unless requested

- change deployment configuration unless requested



Preserve existing functionality.



---



## Validation



For small visual changes, do not automatically run every repository-wide

test.



Use targeted validation first.



Run broader tests/builds when:



- multiple modules were changed

- shared logic was changed

- dependencies were changed

- backend behavior was changed

- the user explicitly requests full validation



---



## Context Efficiency



Before opening another file, ask:



"Is this file necessary to complete the requested change?"



If no, do not read it.



Do not repeatedly reread unchanged files.



Do not produce long explanations unless requested.



Stop exploration once enough context exists to safely implement the task.


---



## Skill Router



Skills are stored under `.codex/skills/`.



Do NOT load every skill for every task.



Select the minimum skill set required.



### Frontend Design



For tasks involving:

- visual redesign

- layout

- typography

- color systems

- section composition

- cards

- landing pages

- visual hierarchy

- making UI less generic



Read:



`.codex/skills/frontend-design.md`



before designing or implementing.



Do NOT load this skill for:

- simple text replacement

- backend work

- database work

- calculations

- configuration changes

- trivial bug fixes



### Skill Loading Rule



Default: load zero skills.



Simple task:

0 skills



Specialized task:

1 relevant skill



Complex cross-discipline task:

maximum 2 relevant skills unless additional expertise is genuinely required.



Never read the entire `.codex/skills/` directory automatically.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).


## Graphify Efficiency Override

Use Graphify selectively to minimize unnecessary context and tool usage.

If the user explicitly identifies the exact file or component and the task
is localized, inspect that file directly.

Use `graphify query` when:
- the relevant file is unknown
- multiple files may be involved
- dependencies or relationships are unclear
- the task involves unfamiliar architecture
- locating implementation would otherwise require broad repository search

Do not use Graphify merely to rediscover a file already explicitly identified
by the user.

Prefer:
exact file -> relevant skill if needed -> edit -> targeted validation

Otherwise:
Graphify query -> relevant skill if needed -> relevant files -> edit

