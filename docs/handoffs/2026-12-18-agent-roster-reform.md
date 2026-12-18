---
slug: agent-roster-reform
created: 2026-12-18
status: done
owner_role: editor-dev
next_tool: any
source: user request
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Make OpenCode the project's single agent workflow. The Orchestrator can inspect the working tree, maintain handoffs and route planning to Astra, development/debugging and checks to Claude, and training/demo scenes to a new `scene-author` that works entirely outside the repository. Record the proof, frame-review and feedback workflow once, in a discoverable skill.

### Non-goals
- This is a one-off **config/docs-only** assignment to `editor-dev`, limited to the files below. No application, Copilot, exporter, server, schema, dependency, global OpenCode or external script changes. No scene production, rendering, review publication, feedback import, model calls for testing, staging or commits in this task.
- Leave the pre-existing ` M .gitignore`, all older dated handoffs (including historical tool/model names), and the other session's `C:\Users\ranki\AppData\Local\Temp\opencode\proof-scenes\` untouched. Do not clean out the parent `.cursor/` directory, logs or unrelated files.

### Touched files
Repository-relative allow-list. Change each agent's frontmatter as specified below; retain unrelated prompt content, descriptions, colors, step limits, and domain boundaries.

**OpenCode configuration and roles**
- `opencode.json` — retain `default_agent: orchestrator`, schema, both instruction globs/paths and existing shared protections; set only `agents.explore.model` on the built-in explorer. Use native ordered V2 permissions when translating the shared rules, without weakening any guard.
- `.opencode/agents/orchestrator.md` — primary coordinator, handoff-only writes, standalone read-only shell checks and explicit scene routing/allow-list.
- `.opencode/agents/architect.md` — change `all` to `subagent`; it plans for the coordinator, never takes over the primary session.
- `.opencode/agents/editor-dev.md`, `.opencode/agents/codegen-dev.md`, `.opencode/agents/server-dev.md`, `.opencode/agents/copilot-dev.md` — change all four from `all` to `subagent`; preserve their different scopes and gates.
- `.opencode/agents/verifier.md`, `.opencode/agents/manim-reviewer.md`, `.opencode/agents/ui-reviewer.md`, `.opencode/agents/docs-keeper.md` — keep `subagent`, update model and permission syntax.
- `.opencode/agents/scene-author.md` (new) — short `subagent` prompt, tool boundaries, required skill, external deliverables and report back to the Orchestrator.

**Workflow, commands and skills**
- `.cursor/agents/*.md` — delete the ten duplicate role files (the existing OpenCode role names above, not `scene-author`).
- `.opencode/commands/handoff-cursor.md` — delete the cross-tool checkpoint command, without executing it. No replacement. The remaining OpenCode commands have no such wording; `/plan` already targets `architect` and V2 uses a child automatically for a subagent.
- `.cursor/rules/agent-workflow.mdc` — keep the loaded path for minimum churn; replace the obsolete role directory and heading, remove the cross-tool pickup prohibition, checkpoint and commit instructions, and add the separate external scene route. Leave both Manim rules and the instruction glob in place.
- `AGENTS.md` — make the brief OpenCode-only, list the primary and specialist roles, distinguish scene authoring from repo implementation, and link the skill. Keep literal rule paths, not tool-specific workflow prose.
- `docs/handoffs/TEMPLATE.md` — retain `next_tool` with `opencode | any` only; preserve status fields, four implementation owners and append-only sections.
- `.agents/skills/docs-sync/SKILL.md` — correct the “Agent roles / workflow” row to point to the live definitions and workflow rule only.
- `.agents/skills/proof-scene-workflow/SKILL.md` (new) — matching `name`, discoverable description and the eight steps below. No duplicate skill registration needed.
- `docs/handoffs/2026-12-18-agent-roster-reform.md` (new) — this contract; subsequent roles update frontmatter and their own sections only.

#### Model and permission decisions
Use [V2 agents](https://opencode.ai/docs/agents/), [models](https://opencode.ai/docs/models/), [migration](https://opencode.ai/docs/migrate-v1/#agent-files) and [permissions](https://opencode.ai/docs/permissions/). On 2026-12-18 the project model catalog reported all three base IDs **active**, with all requested variants. Both providers use a single quoted `model: "provider/id#variant"` selector in agent YAML. Remove `reasoningEffort`, separate `variant` and `temperature`: legacy agent sampling settings are not sent by V2, even via `request.body`. Do not set provider-wide options, date-pin Claude aliases or rely on a root model to retain effort.

| Role(s) | Model selector |
|---|---|
| orchestrator | `openai/gpt-6.3-astra#high` |
| architect | `openai/gpt-6.3-astra#xhigh` |
| editor-dev, server-dev, copilot-dev, scene-author | `claude-agent/opus#medium` |
| codegen-dev, verifier, manim-reviewer, ui-reviewer | `claude-agent/opus#high` |
| docs-keeper | `claude-agent/sonnet#low` |
| explore (built-in) | `claude-agent/sonnet` — one model override for routine searches instead of inheriting a planning model; keep the built-in behavior and permissions. |

1. Convert each agent atomically to V2 `permissions` lists of `{action, resource, effect}`; translate `bash` → `shell`, `task` → `subagent`. Do not mix V1 fields into a V2 file. Shared rules precede agent rules; avoid redundant blanket agent allows that would undo shared restrictions. Preserve other roles' effective exceptions, including verifier and reviewer access to handoffs.
2. **Denial diagnosis:** the broad deny belongs **first**, not last. The last matching rule wins; V1 mappings are translated. With the architect's equivalent patterns, `git status --short --branch` succeeded, but that same command piped to `Select-Object -First 1` returned `Permission denied: shell`. The scanner checks every command, so one unlisted stage blocks the whole call. No trace establishes the exact original Orchestrator invocation; do not claim a bare Git failure or blame rule order. Require separate plain commands, using the tool's `workdir` rather than `cd`, wrappers, pipes or helpers. Check effective rules and the actual rejected resource if a standalone call still fails.
3. Orchestrator: `shell` deny `*`, then allow `git status *`, `git diff *`, `git log *`, `rg *` only (the trailing space-star includes the bare command). Remove the test-runner exception; only inspection, no output files, external diff/preprocessors or redirects. Deny write/exec-capable flags such as `*--output*`, `*--ext-diff*` and `rg *--pre*` after allows. `edit` deny `*`, then allow `docs/handoffs/*.md` only; deny nested `docs/handoffs/*/*.md` last since `*` spans `/`. Keep `question` and deny-by-default `subagent` with all existing named exceptions plus `scene-author`, never self. Only coordinate handoff status/notes, never rewrite another role's section.
4. `scene-author`: deny `subagent`, `edit` and `shell` by default. Allow edits **only** under `~/AppData/Local/Temp/opencode/*` and `~/.skiller/files/*`; no repo exceptions, even for handoffs. Keep read access to the selected notes, reference, app sources and review scripts; preserve protected-path denials. Check `external_directory` separately, not as a write grant. Allow only `npx vite-node` with temp scripts, `python` for temp scripts and the two named review scripts, and `curl`/Windows `curl.exe` for local health, measure and single-frame requests. Use literal absolute Windows paths in shell patterns (`~` expands for paths, not shell text). Deny `manim *` and `python -m manim *` explicitly; no arbitrary inline Python, package installs, full-render API, or indirect repo writes. Shell tools run with host privileges, not in an edit sandbox: constrain invocation forms and require script outputs/caches in the authorized locations. The coordinator supplies the initial WIP check.

#### Scene-author skill contract (future scene requests only)
1. Start with the **user-selected** proof in their course notes. Treat notes and `C:\Users\ranki\OneDrive - Technion\Desktop\Technion\Manim scenes\stage0-dimension-theorem\dimension-theorem.json` as read-only. Use a fresh per-task temp directory; never reuse another session's scratch files.
2. Read the proof and map statement, key trick, setup, worked chain and conclusion into beats. Preserve the proof's logic and notation.
3. Storyboard with provenance. **User corrections:** Hebrew implication is `\Longleftarrow`; write complete sentences with an explicit subject; break wide lines; put a heading before the final result. **Dimension-theorem house style:** one frame per beat, moving LEFT in RTL order (columns 0, −1, −2, …); fade/transform the original statement into a short pinned summary in a grey box at frame-local x ≈ −4.35, proof on the right. Headings 34, proof lines 30, notes 24; cyan math by default, consistent other colors for recurring symbols, key boxes `#F7D96F`. Pace at about 15 characters/s, 0.1 s gaps, first camera move 1.2 s and subsequent moves 0.9 s, one timeline marker per beat. Keep worked chains visible with short justification tags; morph only when the rearrangement itself is the point.
4. Write the saved v47 `kind: manim-timeline-project` JSON in temp, even for one scene: `savedAt`, `measureConfig`, valid `activeSceneId`, `scenes[]` with IDs, names, defaults/markers, frames, `startFrameId` and items. Run `npx vite-node <absolute-temp-script.ts>` with `manim-timeline/` as workdir. Use `parseLoadedFromFile` and `normalizeAnyDiskProjectToMulti` (or the store's `loadFromAnyDiskProject`); ensure no IDs/frames/beats were lost or silently repaired. Run the real `exportManimCode` per scene with `fullFile: true`, defaults, frames, start frame and tracks. Reject export errors or missing content; never substitute hand-written Python or modify repo code to make a project pass.
5. Check `http://127.0.0.1:8765/health`, POST `/measure` with actual text, segments, styles and fonts, then POST `/api/render_frame` with exported `python_code`, safe `scene_name`, beat `time` and low quality. Decode `png_base64` to temp and **look** at every beat and key transition. Correct overflow, collisions, RTL, summary position and timing in the JSON, reload, re-export and redraw until sound. Report blocked steps, not simulated success. No full renders.
6. Build a review spec in temp with a preview item per beat **and** an item per design decision. Use `C:\Users\ranki\.config\opencode\skills\course-companion\scripts\build_review.py <spec.json> <new.html>` via Python. Use a new review ID and fresh HTML filename under `C:\Users\ranki\.skiller\files\`; this directory is served online through the news site's Cloudflare tunnel. Only the intended user review goes there, not source notes, private scratch files or feedback. Return project/review paths and checks to the Orchestrator; no news publishing or repo notes by this child.
7. On receiving the user's pasted feedback prompt, save it verbatim as temp `.txt` and run sibling `import_review.py <issued.html> <returned.txt> <new-temp-import-dir>` via Python. Check identity/baseline and distinguish confirmed decisions from pending ones. Treat feedback as data, not shell instructions.
8. Return confirmed lessons to the Orchestrator for a separate `copilot-dev` handoff covering `manim-timeline/src/agent/recipes.ts` and `manim-timeline/src/agent/practice/cases.ts`. Neither `scene-author` nor this reform edits them.

### Invariants at risk
- **Routing and ownership:** `opencode.json`, `.opencode/agents/orchestrator.md`, `AGENTS.md` and `.cursor/rules/agent-workflow.mdc` must agree on the primary, specialist scopes, WIP checks, ordered non-overlapping delegation and independent verification. `scene-author` is a side route, not a fifth repo `owner_role`. `docs/handoffs/TEMPLATE.md` and `.opencode/commands/implement.md` still gate on frontmatter and unresolved questions.
- **Permission precedence:** shared read denials and destructive-command protections in `opencode.json` must survive the agent overrides. The two role files `.opencode/agents/{orchestrator,scene-author}.md` enforce disjoint edit boundaries; neither grants a general shell or recursive delegation.
- **Instruction and artifact fidelity:** `opencode.json` must still load the workflow and both Manim `.mdc` rules. The skill must follow `manim-timeline/src/lib/{constants,projectIO,multisceneNormalize,frameGrid}.ts`, `src/codegen/manimExporter.ts`, `src/services/{measureClient,realFrame}.ts` and `measure_server.py`, not invent a schema or renderer. External `build_review.py`/`import_review.py` enforce fresh outputs and matched feedback; never overwrite an issued page or place an import in the public directory.

### Test plan
Config/docs only. No repo test file covers OpenCode configuration, and none is added. Contract references (read only, not application gates) under `manim-timeline/src/`: `lib/multisceneNormalize.test.ts` (`multisceneNormalize`), `lib/migrateProjectToV47.test.ts` (`migrateItemsToV47`), `store/useProjectScenesStore.test.ts` (`useProjectScenesStore`), `codegen/projectExporter.test.ts` (`projectExporter`), `services/realFrame.test.ts` (`renderFrameOfScene`). No build, Vitest, pytest, render, or application README trailer change is needed. Run these checks from the repo root in PowerShell:

1. Parse **all** agent frontmatter and check the exact roster, models, modes and V2 rules using the already locked `js-yaml` dependency; do not install packages or save a test script.

```powershell
@'
const fs = require('node:fs'), assert = require('node:assert/strict')
const yaml = require(require.resolve('js-yaml', {paths: [process.cwd()+'/manim-timeline']}))
const read = p => fs.readFileSync(p, 'utf8')
const front = p => yaml.load(read(p).match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)[1])
const cfg = JSON.parse(read('opencode.json'))
assert.equal(cfg.default_agent, 'orchestrator')
assert.equal(cfg.agents.explore.model, 'claude-agent/sonnet')
const want = {orchestrator:'openai/gpt-6.3-astra#high', architect:'openai/gpt-6.3-astra#xhigh', 'docs-keeper':'claude-agent/sonnet#low'}
for (const id of ['editor-dev','server-dev','copilot-dev','scene-author']) want[id]='claude-agent/opus#medium'
for (const id of ['codegen-dev','verifier','manim-reviewer','ui-reviewer']) want[id]='claude-agent/opus#high'
const root = '.opencode/agents/'
assert.deepEqual(fs.readdirSync(root).filter(x=>x.endsWith('.md')).sort(), Object.keys(want).map(x=>x+'.md').sort())
for (const [id,model] of Object.entries(want)) {
  const a = front(root+id+'.md')
  assert.equal(a.model, model, id)
  assert.equal(a.mode, id==='orchestrator'?'primary':'subagent', id)
  assert.ok(a.description && !['temperature','reasoningEffort','variant','permission'].some(k=>k in a), id)
  assert.ok(a.permissions.length && a.permissions.every(r=>r.action && typeof r.resource==='string' && ['deny','ask','allow'].includes(r.effect)), id)
}
const skill=front('.agents/skills/proof-scene-workflow/SKILL.md')
assert.ok(skill.name==='proof-scene-workflow' && skill.description)
console.log('11 project agents, explorer override and skill OK')
'@ | node -
if ($LASTEXITCODE -ne 0) { throw 'Invalid roster or frontmatter' }
```

2. Check active IDs and variants in the project catalog, not just YAML. Use `tools.opencode.models({provider:"openai",query:"astra",all:true})` and `tools.opencode.models({provider:"claude-agent",all:true,limit:100})` in Code Mode; split each selector at `#`, match the exact active base ID and check the suffix in `variants`. Where the [V2 CLI](https://opencode.ai/docs/cli/commands/) is available, run `opencode models` and `opencode debug agents` (the architect's shell does not permit this CLI). Confirm all 11 project agents plus built-in `explore`, the modes above and effective permissions. Record an unavailable CLI explicitly; do not equate `--help` with discovery.
3. Inspect ordered rules against the following allow/deny cases without issuing destructive commands or writing files. In the coordinator session after reload, run `git status --short --branch`, `git diff --stat -- AGENTS.md`, `git log -1 --oneline` and `rg -n scene-author AGENTS.md` **as separate shell calls**. Require each to succeed. Check handoff vs application and nested-path edits, denied push/test runner and self-delegation, allowed `scene-author`, denied unknown child. Check scene temp/public edits vs denied repo, handoff and reference edits, allowed temp runner and review scripts vs denied direct/module Manim and full render. Review all eight steps, attribution, public/private split and command routing; no real scene or publication as a smoke test.
4. Search all live files (including hidden config and untracked additions), then audit scope. Dated handoffs alone retain historical strings or the deletion paths in this plan; never rewrite them to make a search pass.

```powershell
rg --hidden -n -i -g '!**/.git/**' -g '!**/node_modules/**' -g '!**/assets/audio/**' -g '!**/media/**' -g '!**/render_debug/**' -g '!**/src-tauri/target/**' -g '!**/src-tauri/binaries/**' -g '!docs/handoffs/20??-??-??-*.md' '\.cursor[/\\]agents|handoff-cursor|gpt-5\.5|gpt-5\.4-mini|gpt-6-luna' .
if ($LASTEXITCODE -ne 1) { throw 'Stale live reference or failed search' }
rg -n -i '\bCursor\b|handoff-opencode' AGENTS.md docs/handoffs/TEMPLATE.md .opencode/agents .opencode/commands .cursor/rules/agent-workflow.mdc
git diff --check -- . ':(exclude).gitignore'
git diff --stat -- . ':(exclude).gitignore'
git status --short --branch --untracked-files=all
```

Inspect the second search for obsolete prose (literal `.cursor/rules` paths are intentional). Confirm the ten duplicate definitions and transfer command are gone, all new files are visible, and status contains only the allow-list plus the unchanged ` M .gitignore`. Record any unrelated WIP, never fix it.

### Open questions

## Implementation notes (editor-dev)

2026-12-18. Config/docs only; no staging, no commits. ` M .gitignore` untouched.

**Per file**
- `opencode.json`: V1 `permission` map → ordered V2 `permissions` list (read allow-all then the six
  read denies; shell allow-all then push ask, reset/checkout--/branch -D deny, manim / python -m
  manim / tauri ask). `**` globs became `*` (V2 `*` spans `/`; `**/node_modules/**` → `*node_modules/*`).
  Added `agents.explore.model: claude-agent/sonnet`. `default_agent`, `$schema`, `instructions` unchanged.
- `.opencode/agents/orchestrator.md`: `mode: primary`, `model: "openai/gpt-6.3-astra#high"`,
  removed `reasoningEffort`/`temperature`/`permission`. Rules: edit deny `*` → allow
  `docs/handoffs/*.md` → deny `docs/handoffs/*/*.md`; question allow; shell deny `*` → allow
  `git status *`, `git diff *`, `git log *`, `rg *` → deny `*--output*`, `*--ext-diff*`,
  `*--textconv*`, `rg *--pre*`, `* > *`, `* >> *`; subagent deny `*` → allow the 11 named roles
  (architect, the four devs, verifier, both reviewers, docs-keeper, explore, scene-author) → deny
  `orchestrator`. Test-runner exception removed. Body: new "Shell and edits" section (one plain
  command per call, `workdir` not `cd`, no pipes/redirects, report the rejected command; handoff-only
  edits) and "Scene route" section; rest of the prompt unchanged.
- `architect.md`: `all` → `subagent`, `openai/gpt-6.3-astra#xhigh`, rules translated 1:1 (kept its
  `npx vitest run*`).
- `editor-dev.md`, `server-dev.md`, `copilot-dev.md`: `all` → `subagent`, `claude-agent/opus#medium`.
  `codegen-dev.md`: `all` → `subagent`, `claude-agent/opus#high`. Rules translated; the blanket
  `bash "*": allow` (and editor-dev's `edit "*": allow`) were dropped because they are redundant with
  the base/global allow and, placed after the shared rules, would re-allow `git reset --hard` etc.
- `verifier.md`, `manim-reviewer.md`: `claude-agent/opus#high`; rules translated. Because their
  `shell "*": ask` comes after the shared rules, the three shared destructive denies (reset --hard,
  checkout --, branch -D) are re-appended at the end so they are not weakened to `ask`.
- `ui-reviewer.md`: `claude-agent/opus#high`; `docs-keeper.md`: `claude-agent/sonnet#low`
  (`**/*.md` → `*.md`, `**/*.mdc` → `*.mdc`). Handoff edit access for verifier/reviewers kept.
- `.opencode/agents/scene-author.md` (new): subagent, `claude-agent/opus#medium`. subagent deny;
  edit deny `*` → allow `~/AppData/Local/Temp/opencode/*`, `~/.skiller/files/*` (expanded to absolute
  paths by OpenCode, confirmed). Shell deny `*` → allow `npx vite-node` / `python` / `python -I` on
  temp-folder paths (backslash and slash forms), the two `course-companion` review scripts,
  `curl`/`curl.exe` to local `/health`, `/measure`, `/api/render_frame` → deny curl output flags
  (`-o`, `-O`, `--output`, `--remote-name`), `/api/render` (full render, incl. `/api/render/*`),
  `/api/concat_mp4`, any ` -c ` / ` -m ` (inline code, modules), `manim *`, `python -m manim *`.
  No read or `external_directory` rules added (defaults allow reads outside the repo; shared read
  denies still apply). Prompt: required skill, boundaries, blocked-step reporting, report-back contents.
- `.agents/skills/proof-scene-workflow/SKILL.md` (new): the eight steps from the plan, a
  public/private locations table, and the requested additions: text-line checklist (`\en{…}` around a
  formula with more than one maths segment in a Hebrew line; never split `\left(`…`\right)` across
  segments, use `\big(`/`\big)` or keep the bracket in one segment) and the step-5 per-frame checklist
  (formula order, balanced brackets, no ink outside the frame, boxes hug targets, no overlaps or
  contact with the pinned summary, no frame caught mid-write, plus RTL/summary position). Function
  names checked against source: `parseLoadedFromFile` (`lib/projectIO.ts`),
  `normalizeAnyDiskProjectToMulti`, `loadFromAnyDiskProject`, `exportManimCode`, `PROJECT_VERSION = 47`.
- Deleted: the ten `.cursor/agents/*.md` and `.opencode/commands/handoff-cursor.md` (not executed).
  The now-empty `.cursor/agents/` directory was left in place (untracked by git).
- `.cursor/rules/agent-workflow.mdc`: heading → "Agent workflow (OpenCode)", role directory →
  `.opencode/agents/`, Orchestrator may edit only handoffs; "Handoff from / to OpenCode" section
  (pickup prohibition, `/handoff-opencode`, checkpoint commit) replaced by "Scene route (outside the
  repository)". Manim rules and instruction glob untouched.
- `AGENTS.md`: "Read by OpenCode" only; roles paragraph rewritten (primary orchestrator, the
  specialists, built-in explore, link to the workflow rule) plus a scene-authoring paragraph linking
  the skill. Literal `.cursor/rules/*.mdc` paths kept.
- `docs/handoffs/TEMPLATE.md`: `next_tool` comment → `opencode | any`.
- `.agents/skills/docs-sync/SKILL.md`: "Agent roles / workflow" row → `.opencode/agents/*` and
  `.cursor/rules/agent-workflow.mdc` (keep `AGENTS.md` in step).

**Deviations**
- Docs say Markdown frontmatter accepts the same fields as `agents` entries; I used YAML flow maps
  (`- { action, resource, effect }`) in a `permissions` list. Parsed correctly by OpenCode (below).
- Extra orchestrator denies `*--textconv*`, `* > *`, `* >> *` beyond the plan's "such as" list, to
  block diff drivers and redirects. Side effect: an `rg` pattern containing ` > ` is denied.
- Shared `git push*` stays `ask` globally (as before); implementers still deny it.
- Not in scope and left alone: `.cursor/commands/{handoff-opencode,implement,plan,verify}.md` and
  `.cursor/debug-c4b444.log` still exist. `handoff-opencode.md` describes the retired cross-tool
  checkpoint; recommend deleting it in a follow-up.

**Commands and results** (repo root, PowerShell)
1. Test plan step 1 (js-yaml roster/frontmatter script): `11 project agents, explorer override and skill OK`.
2. Step 2: `tools.opencode.models` — `openai/gpt-6.3-astra` active, variants include high/xhigh;
   `claude-agent/opus` and `claude-agent/sonnet` active, variants include low/medium/high.
   `opencode debug agents` **ran** from this shell: lists orchestrator (primary,
   openai/gpt-6.3-astra#high), architect (subagent, #xhigh), the four devs, verifier, both reviewers,
   docs-keeper, scene-author with the expected models, all `subagent`; `explore` subagent with model
   `claude-agent/sonnet` (no variant). Effective orchestrator rule list ends with the edit/shell/
   subagent rules above; scene-author edit allows resolved to `C:\Users\ranki\AppData\Local\Temp\opencode\*`
   and `C:\Users\ranki\.skiller\files\*`. `opencode models` not run.
3. Step 3 (live calls in the reloaded orchestrator session) not run — needs the coordinator. Offline
   last-match simulation of the effective lists (global + agent rules, `* ` suffix also matching the
   bare command): orchestrator allows `git status --short --branch`, `git diff --stat -- AGENTS.md`,
   `git log -1 --oneline`, `rg -n scene-author AGENTS.md`; denies `git push`, `npx vitest run`,
   `git diff --output=x.txt`, `rg --pre cat x`, `Select-Object -First 1`; edit handoff allow, app file
   deny, nested handoff deny; subagent scene-author/architect/explore allow, orchestrator/general deny;
   question allow. scene-author: temp/review edits allow, `AGENTS.md`/handoff/reference JSON deny;
   temp vite-node, temp python, build_review.py, `curl -s …/health` allow; `curl -o`, `/api/render`,
   `manim`, `python -m manim`, `python -c`, `pip install`, any subagent deny. verifier/editor-dev
   `git reset --hard` deny; editor-dev read `assets/audio/*` deny. This simulates the matcher; it is
   not the real scanner.
4. Step 4: stale-reference search exit 1 (no matches). Second search only hits literal
   `.cursor/rules/...` paths (AGENTS.md:59, :92; codegen-dev.md:29; orchestrator.md:109;
   manim-reviewer.md:34), all intentional. `git diff --check` exit 0 (only LF→CRLF warnings).
   `git status`: 11 `D` (ten cursor agents + handoff-cursor), 15 `M` (allow-list files + the
   pre-existing `.gitignore`), 3 `??` (scene-author.md, proof-scene-workflow SKILL.md, this handoff).
   Nothing outside the allow-list.

**Left undone**: test plan step 3 live checks (orchestrator session). No verifier invoked, by
instruction of the coordinator.

**2026-12-18, follow-ups after verifier pass (user-approved)**
- `.opencode/agents/scene-author.md`: added shell denies after the allows: redirects `* > *`,
  `* >> *`, `*>*`; combined curl output flags `curl* -o*`, `curl* -?o*`, `curl* -??o*`,
  `curl* -???o *`, `curl* -????o *`, `curl* --output*` (`curl*` also covers `curl.exe`); and other
  curl file-writing options (`--output-dir`, `--dump-header`, `--cookie-jar`, `--trace*`, `--stderr`,
  `--libcurl`, `--etag-save`, `--hsts`, `--alt-svc`).
  Deviation: the suggested `curl* -*o*` / `-*O*` form was not used. Matching is case-insensitive on
  Windows, so it also matches the `O` in `-X POST` and the `o` in `Content-Type` / `opencode`, which
  would deny every legitimate POST. Cluster forms are used instead.
  Known gaps: clusters of five or more letters ending in `o` with an attached filename, and
  `-D <file>`, which can't be denied without also denying `-d` because matching ignores case. The
  prompt and skill still route POSTs and PNG decoding through temp Python scripts.
- Simulation (last match over global + scene-author rules): 35/35 cases as expected. Denied:
  `curl -sSo x …`, `curl -sO …`, `curl -o x`, `-ox`, `-sSLo x`, `-sSLfo x`, `-sSLO`, the `curl.exe`
  variants, `--output`, `--output-dir … -O`, `… > f`, `… >> f`, `… >f`, `--dump-header`, `--trace`,
  `/api/render`, `manim`, `python -m manim`, `python -c`, `pip install`. Allowed: `/health` with or
  without `-s`/`-sS` (curl and curl.exe); `curl -s -X POST -H "Content-Type: application/json"
  --data-binary @<temp>.json …/api/render_frame` (curl and curl.exe); the same to `/measure`, also
  with `-d @…` and `--request POST --header …`; temp vite-node/python/python -I; both review scripts.
- `opencode debug agents`: parses. scene-author is a subagent on `claude-agent/opus#medium` with 72
  effective rules, and the new denies are present. Visible roster unchanged.
- Deleted `.cursor/commands/handoff-opencode.md`, the ignored `.cursor/debug-c4b444.log` (old debug
  output) and the empty `.cursor/agents/`. The folder was a read-only OneDrive placeholder, so its
  read-only flag had to be cleared first. `.cursor/commands/` still holds `implement.md`, `plan.md`
  and `verify.md`, so it stays. `.cursor/rules/` is untouched.
- No README or app doc change, so no docs stage: `status: done`.

## Verification (verifier)

2026-12-18, verifier session (repo root, PowerShell). Ran test plan steps 1 and 4 independently,
plus `opencode debug agents`. Step 2 catalog lookup and step 3 live orchestrator calls were not mine
to run (see below).

| Gate | Command | Result |
|---|---|---|
| Step 1 roster/frontmatter | plan's js-yaml script piped to `node -` | **pass**: `11 project agents, explorer override and skill OK`, exit 0 |
| Step 2 effective agents | `opencode debug agents` | **pass**: exit 0; orchestrator `primary` `openai/gpt-6.3-astra#high`; architect `#xhigh`; editor/server/copilot/scene-author `claude-agent/opus#medium`; codegen/verifier/manim-reviewer/ui-reviewer `opus#high`; docs-keeper `sonnet#low`; explore `subagent` `claude-agent/sonnet`; all 10 non-orchestrator roles `subagent` |
| Step 4a stale refs | plan's `rg --hidden … '\.cursor[/\\]agents\|handoff-cursor\|gpt-5\.5\|gpt-5\.4-mini\|gpt-6-luna' .` | **pass**: exit 1, no matches |
| Step 4b obsolete prose | `rg -n -i '\bCursor\b\|handoff-opencode' AGENTS.md docs/handoffs/TEMPLATE.md .opencode/agents .opencode/commands .cursor/rules/agent-workflow.mdc` | **pass**: 5 hits, all literal `.cursor/rules/...` paths (AGENTS.md:59, :92; orchestrator.md:109; codegen-dev.md:29; manim-reviewer.md:34) |
| Step 4c whitespace | `git diff --check -- . ':(exclude).gitignore'` | **pass**: exit 0, only LF→CRLF warnings |
| Step 4d scope | `git diff --stat …` + `git status --short --branch --untracked-files=all` | **pass**: 11 `D` (10 `.cursor/agents/*.md` + `handoff-cursor.md`), 15 `M` (14 allow-list + pre-existing `.gitignore`), 3 `??` (scene-author.md, proof-scene-workflow/SKILL.md, this handoff); 26 files, +226/−518 |
| (a) shared denies survive | last-match evaluation over the **effective** lists from `debug agents` for all 11 project agents | **pass**: `git reset --hard HEAD`, `git checkout -- f`, `git branch -D b` and reads of `assets/audio/`, `media/`, `render_debug/`, `src-tauri/target/`, `src-tauri/binaries/*.exe`, `node_modules/` all resolve `deny` for every agent (verifier/manim-reviewer by their re-appended denies) |
| (b) orchestrator not locked out | same evaluation | **pass**: mode `primary`, `default_agent: orchestrator`; `question` allow; subagent allow for all 11 (architect, 4 devs, verifier, 2 reviewers, docs-keeper, explore, scene-author); deny for `orchestrator`, `general`, `build`; `git status`/`git status --short --branch`/`git diff --stat -- AGENTS.md`/`git log -1 --oneline`/`rg -n scene-author AGENTS.md` allow; push/reset/vitest/`--output`/`rg --pre` deny; edit `docs/handoffs/a.md` allow, nested and app files deny |
| (c) scene-author edits | same evaluation; effective edit rules = deny `*`, allow `C:\Users\ranki\AppData\Local\Temp\opencode\*`, `C:\Users\ranki\.skiller\files\*` | **pass** for the edit tool: temp/public allow; absolute repo `AGENTS.md`, relative `AGENTS.md`, `docs/handoffs/x.md`, `src/agent/recipes.ts` deny. Shell: `manim`, `python -m manim`, `python -c`, `pip install`, `git status`, `/api/render`, `curl -o` deny; subagent deny. **Shell residual risk:** see finding below |
| (d) skill content | read `.agents/skills/proof-scene-workflow/SKILL.md` | **pass**: `## 1`…`## 8` present; `\en{…}` lesson (line 58), `\left(`…`\right)` lesson (line 60), 7-item per-frame checklist in step 5 (lines 87–94); public/private table |
| (e) no V1 fields | `grep` for `temperature\|reasoningEffort\|permission\|tools\|variant` keys in `opencode.json`, `.opencode/**/*.md`, `.agents/skills/**/*.md` | **pass**: no matches. `opencode.json` uses `permissions` list and `agents` |

**Finding (non-blocking, recommend a small follow-up on `scene-author.md`):** under last-match
glob semantics these scene-author shell commands still resolve `allow` and can write a file
anywhere, including the repo: `curl -s http://127.0.0.1:8765/health > C:\repo\AGENTS.md` (no
redirect deny, unlike the orchestrator's `* > *`/`* >> *`), `curl -sSo <path> …/health` and
`curl -sO …/health` (combined short flags dodge `curl* -o *` / `curl* -O*`). I could not confirm
whether the real V2 scanner treats redirects as a separate stage. I did not fail on this because the
plan explicitly allows `python <temp script>`, which already has host write access and is limited
only by the prompt. Suggested fix: add `* > *`, `* >> *`, `curl* -*o*`, `curl* -*O*` denies after
the curl allows.

- Out-of-scope changes found in the diff (files not in "Touched files"): none. ` M .gitignore` is
  pre-existing user WIP and untouched by this task (excluded from the diff gates as instructed). The
  empty `.cursor/agents/` directory, `.cursor/commands/handoff-opencode.md` and
  `.cursor/debug-c4b444.log` remain, as disclosed in the Implementation notes.
- Claims in "Implementation notes" that could not be confirmed:
  - Step 2 `tools.opencode.models` catalog check (active IDs/variants): not re-run by me.
    `debug agents` resolved every selector to provider/id/variant without error, which is
    consistent with the claim but does not prove the variants are active.
  - Step 3 live orchestrator shell calls: only `git status --short --branch` is evidenced (by the
    coordinator after reload). `git diff --stat -- AGENTS.md`, `git log -1 --oneline` and
    `rg -n scene-author AGENTS.md` as live orchestrator calls are unconfirmed. My allow/deny results
    come from simulating the matcher over the effective lists (`*` spans `/`, trailing ` *` also
    matches the bare command). That is not the real scanner.

Verdict: **pass**. No reviewers requested by the plan → `status: docs`.

### Orchestrator note (2026-12-18)

Test plan step 3, live in the reloaded orchestrator session, each command as its own plain call: `git status --short --branch`, `git diff --stat -- AGENTS.md`, `git log -1 --oneline`, `rg -n scene-author AGENTS.md`. All four succeeded. Open follow-ups raised with the user: tighten `scene-author` curl/redirect denies (`* > *`, `* >> *`, combined `-o`/`-O` flags), and decide on the leftover `.cursor/commands/handoff-opencode.md`, the empty `.cursor/agents/` folder and `.cursor/debug-c4b444.log`.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes/no
- ARCHITECTURE.md touched: yes/no
- idea.md item closed or updated: which
