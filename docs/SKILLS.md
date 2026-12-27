# Skills

A skill is a folder with a SKILL.md (open format, agentskills.io). Claude Code reads only its description until it is needed, but every description costs a little context in every tab. So this kit ships few.

## Included in .claude/skills

| Skill | From | Used for |
|---|---|---|
| module-audit | this kit | the self-review before a gate |
| ponytail | DietrichGebert/ponytail, MIT | keeps code small. Always on |
| supabase-postgres-best-practices | supabase/agent-skills, MIT | indexes, locks, pooling (M01, M03, M06) |
| redis-core | redis/agent-skills, MIT | keys and structures (M05) |
| redis-connections | redis/agent-skills, MIT | pipelines, timeouts (M05, M07) |
| systematic-debugging | obra/superpowers, MIT | when stuck |
| frontend-design | anthropics/skills, Apache 2.0 | M11 |

Each folder keeps its licence. They were copied on 27 December 2026.

About ponytail: its author reports 54% less code. JetBrains tested it on 80 paired tasks and measured about 15% less code and 10% less cost. Worth having, not magic.

## Optional

```
npx skills add vercel-labs/agent-skills --skill web-design-guidelines -a claude-code -y     # reviews M11's page
npx skills add mattpocock/skills --skill grill-me -a claude-code -y                         # quizzes you before the interview
```

**graphify** (turns a codebase into a graph you can query) needs Python 3.10+:
```
uv tool install graphifyy
graphify install --project
```
Not recommended today. It pays off on large unfamiliar codebases. Here each tab is told exactly which files to read, so building the graph would cost more than it saves.

**OpenRouter** and **openrouteservice** are services, not skills:
- OpenRouter runs the model for M09. Free models allow 20 requests a minute and 50 a day. Buying $10 of credit once raises that to 1,000 a day. M09 works without any model, so running out never breaks an answer.
- openrouteservice gives real road routes for the ETA, 2,000 a day free, at `api.heigit.org`. The old address `api.openrouteservice.org` was announced to shut down in September 2026. Optional in M07.

## Not included, on purpose

The rest of superpowers (its planning and sub-agent flow would compete with this kit's), video and slide skills, React skills (there is no React here).
