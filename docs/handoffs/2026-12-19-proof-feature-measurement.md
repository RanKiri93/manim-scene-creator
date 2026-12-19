---
slug: proof-feature-measurement
created: 2026-12-19
status: done
owner_role: server-dev
next_tool: any
source: user request — approved proof features, autonomous §d5/9/12
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Give the editor two reliable answers from the existing measure server: did TeX wrap a line beyond the author's own breaks, and what does an axes item with just one visible rail or different ticks and tips on each axis look like? **Stage 4 of 7.** Start only after the verified fixes, in order: `2026-12-19-proof-project-validation.md` → `2026-12-19-proof-export-fixes.md` → `2026-12-19-proof-copilot-checks.md`. Verify both contracts here before `2026-12-19-proof-feature-editor.md` → `2026-12-19-proof-feature-export.md` → `2026-12-19-proof-feature-copilot.md`. All handoff names are relative to `docs/handoffs/`.

### Non-goals
- No heuristic based on height, width, a glyph's vertical position or the number of segments. No soft wrapping of our own, forced breaks, width changes, new endpoint, second TeX pass per line, new shell invocation or client-supplied TeX instrumentation.
- No change to axis domains, centring policy, project format, TypeScript or generated Python. No server-crash investigation. Preserve the three fixes and all other WIP; never edit or stage `.gitignore`. No commit.

### Touched files

Repo root. Load `verify-server`. Establish the line-break evidence **before** promising the warning to the editor.

**Typesetting**
- `hebrew_math_parser.py` — reuse `_LINE_BREAK` and the actual text pieces in `_assemble_line` to count intentional outer breaks, including spacing arguments and runs that close and reopen. Allow a private measurement-only paragraph probe at the end of the tagged body **inside** the LTR `english` environment when present. Default generated sources stay identical.
- `hebrew_math_line.py` — opt in only from `/measure`. Capture the number of lines TeX actually broke the outer paragraph into in the successful full-line compile. First prove a fixed end-of-paragraph `\par` / `\prevgraf` probe with a non-drawing, numeric SVG metadata marker survives XeLaTeX → XDV → dvisvgm and a cache hit. Read it from that compile's SVG, not a global log, ink paths or grouping of glyphs. Verify the instrumented and ordinary line have identical ink and segment geometry. If the marker is lost, ambiguous, changes output, or only a partial phantom render is available, report **unknown**, never infer a wrap. Discard evidence from a rejected tagged compile.

**Server**
- `measure_server.py` — add nullable `auto_wrapped` to `MeasureResponse`. For a supported single outer paragraph, true only when observed rows exceed one plus known explicit breaks; false for an exact match; null for no trustworthy count, unsupported forcing commands, extra paragraphs, fallback, or errors. Use the actual styled parts (`parts` takes precedence over `tex`), not raw newline counting. Same result with or without PNG. Preserve existing measurement and error handling.
- `measure_server.py` — extend `AxesPreviewRequest` with optional `axis_visibility` (`both` default, `x`, `y`), `x_ticks`/`y_ticks` (default true), `x_tip`/`y_tip` (absent inherits `include_tip`). On successful `/api/preview_axes`, return `axis_options_applied: true` in `AxesPreviewResponse` so the client can detect old servers that silently ignore these options. Keep v1 anchor metadata unchanged.
- `measure_server.py` — in `preview_axes_raster` use independent Manim `x_axis_config` / `y_axis_config` for ticks, tips and number visibility. Hidden axis: no numbers, label, ticks or tip; make its bare shaft invisible but keep it attached to the transformed `Axes` for `c2p`. No tiny fake range. Tick suppression alone does not disable `include_numbers`. Guard optional `ticks`/`tip` before styling; ensure a global `tips` argument cannot override a per-axis choice. Preserve the ordinary two-axis path. Hand the actual tested Manim kwargs, hidden-shaft family count and a sample request/response to stages 5–6.

**Tests**
- `test_measure_wrap.py` (new) — real TeX evidence, cache, geometry parity, unsupported cases and `/measure` response.
- `test_parser.py` — extend line-break cases for intended rows across wrappers and segment styles.
- `test_preview_axes.py` — asymmetric rail rendering, anchor basis, per-axis decoration and compatibility.

**Docs hand-back only** — give the two wire contracts and limitations to docs-keeper for the one post-stage-7 docs pass.

### Invariants at risk
- `hebrew_math_parser.py` (`_assemble_line`), `hebrew_math_line.py` (`_compile_tagged`, `_compile_phantom`) and `hebrew_tex_template.py`: preserve typed segment indices, whitespace and glyph order, language environments, baseline, default template/cache and fallback. XDV grouping is unreliable here. A count must survive real cold and warm measures; no extra visible or addressable path, no untrusted file lookup.
- `measure_server.py` (`measure_line`, `preview_axes_raster`, `mobject_to_cropped_png_base64`): missing diagnostics must not turn a valid line into an error. Keep `/health`, request validation, existing TeX safety boundary and error envelopes. Explicit finite increasing ranges and positive steps/scales required even for a hidden axis. Derive graph anchors after group recentering, independently of PNG cropping.
- `test_preview_axes.py` and `manim-timeline/src/lib/axesRasterPreview.ts`: the labelled group, not the plot alone, is centred. Hiding a stroke must not destroy the hidden coordinate basis, change the domain, or leave a mark at zero.

### Test plan
- `test_parser.py` → `test_line_break_*`: plain text, explicit break with optional spacing, mixed-language and math-internal breaks. `test_measure_wrap.py` → `test_auto_wrap_*`: long breakable Hebrew and English paragraphs (prove true in both directions), short lines, tall fractions, subscripts, matrices, typed multiline text with exactly the requested rows, extra automatic rows, unbreakable overfull content, `parts` differing from `tex`, missing marker and phantom fallback. Compare default vs probed positions, segment and child counts, bounds and ink with PNG on/off. Repeat identical inputs from cache. No height-threshold substitutes. If genuine positive cases cannot be distinguished without altering layout, report the warning blocked to the Orchestrator; do not ship a guess or pass an always-null test.
- `test_preview_axes.py` → `test_preview_axes_*`: default legacy request, global tips off, asymmetric tips both ways, ticks off with numbers still on, labelled x-only and y-only, tiny but valid unused range, non-uniform scales. Inspect actual visible subobjects and raster alpha near zero, not just response fields. Assert both basis vectors and domain extents, acknowledgement and existing invalid-range errors.

Repo root, in the Manim environment:

```powershell
$env:PYTHONUTF8 = '1'
python -c "import measure_server; print(measure_server.app is not None)"
pytest test_parser.py test_script_alignment.py -q
pytest test_measure_wrap.py test_segment_order.py test_preview_axes.py test_tex_errors.py -q
uvicorn measure_server:app --port 8765
```

Use an existing matching server or start the last command in a separate terminal. Exercise both real endpoints from the repo root:

```powershell
curl http://127.0.0.1:8765/health
$base = 'http://127.0.0.1:8765'
$line = @{tex=('a short test phrase ' * 15);base_dir='ltr';hebrew_font='Alef';include_preview=$false} | ConvertTo-Json
$m = Invoke-RestMethod "$base/measure" -Method Post -ContentType 'application/json' -Body $line
if (-not $m.ok -or $m.auto_wrapped -ne $true) { throw 'Missing real wrap evidence' }
$rail = @{x_range=@(0,8,1);y_range=@(-1,1,1);axis_visibility='x';x_label='t';y_label='hidden';x_ticks=$false;x_tip=$true;y_tip=$false} | ConvertTo-Json
$a = Invoke-RestMethod "$base/api/preview_axes" -Method Post -ContentType 'application/json' -Body $rail
if (-not $a.ok -or -not $a.axis_options_applied -or -not $a.png_base64 -or $a.metadata_version -ne 1) { throw 'Rail preview failed' }
```

Verifier: require `{"status":"ok"}`, both real responses and measured parity evidence, without logging PNG data. Record any unsupported TeX cases explicitly.

### Open questions

None for the user. Reliable evidence is an acceptance gate, not a choice between a real detector and a heuristic.

## Implementation notes (<owner_role>)

- What changed, per file.
- Deviations from the plan and why.
- Commands run and their result (paste short excerpts, not full logs).
- Anything left undone and why.

### server-dev — 2026-12-19

**Evidence first (before any wire promise).** A `\special{dvisvgm:raw <g id='mtl-rows-…'/>}` with
`\the\prevgraf` survives XeLaTeX → XDV → dvisvgm 3.4.3 and a Manim TeX cache hit. Two findings
shaped the design:
1. Inside Manim's `center` environment `\\` is `\@centercr`, which **ends the paragraph**. So a single
   end-of-line `\prevgraf` sees only the last paragraph. The probe therefore reads `\prevgraf` after
   every outer break as well as at the end, and sums the readings. A break that leaves TeX in
   horizontal mode reports `H`, and its rows land in the next reading.
2. `center` starts its first paragraph with an empty list label and a `\penalty0` (LaTeX's
   `\@item` hook in `\everypar`). When the first unbreakable piece is wider than the line, TeX
   breaks there and leaves an **empty first row that draws nothing**. Seen as `$xxx…$`, 150 x's:
   `\prevgraf`=2, but one visible row. The probe detects this exactly. A `first` marker is prepended once
   to `\everypar` (it switches itself off), and a `start` marker sits after `\leavevmode`. dvisvgm
   expands `{?y}` in both to DVI positions, which are equal unless that first row is empty, and an
   empty first row is not counted. The test is string equality of two non-drawing markers, not a
   glyph-position or height threshold.

**Files**
- `hebrew_math_parser.py`: `generate_tagged_source(…, line_probe=False)`. The default output is
  byte-identical, and a test asserts this. With `line_probe=True` it adds `_START_PROBE` (prefix, inside
  `english` for LTR), `_break_probe(k)` right after each outer `\\` / `\\[len]` (outside every
  colour/language group, so also across a run that closes and reopens) and `_END_PROBE`
  (`\ifvmode` → `end-V`, else `\par` + `end-P\the\prevgraf`). The pieces themselves are untouched,
  so a probed compile is accepted or rejected exactly when the exported one is.
  New `count_outer_line_breaks(segments)` counts the same `_LINE_BREAK` splits `_assemble_line`
  makes. It returns `None` for `\par`, `\newline`, `\linebreak`, `\break`, `\pagebreak`, `\newpage`, `\clearpage`,
  `\endgraf`, `\item`, `\cr`, `\crcr`, `\begin`/`\end` in text, a blank line, `\\*`, a `\\` inside braces
  in text, or a `\\` in math outside braces or an environment. Matrix, `cases` and `\substack` breaks are
  allowed. New `read_row_markers(svg_text, breaks)` returns `None` when a marker is missing, repeated,
  zero, unexpanded (`{?y}` literal), or `end-V` (trailing break). `_assemble_line` gains
  optional `after_break` / `suffix` hooks, both no-ops by default.
- `hebrew_math_line.py`: new kwarg `count_rows=False`, plus attributes `explicit_breaks` and `typeset_rows`
  (both `None` by default). Only the tagged single compile is probed. The SVG read is the file that compile
  produced, never another path. If the tagged compile is rejected (untagged path → phantom fallback),
  `typeset_rows` stays `None`, so evidence is discarded. If the *probed* compile raises, it is
  recompiled once without the probe (rows `None`), so a marker can never turn a valid line into an
  error. That retry happens only on a TeX failure.
- `measure_server.py`
  - `MeasureResponse.auto_wrapped: bool | None`. `measure_line` builds the line with
    `count_rows=True` from the actual styled parts (`parts` wins over `tex`). `_auto_wrapped` is true
    when rows > breaks + 1, false when rows == breaks + 1, and null otherwise or when unknown. The value
    does not depend on `include_preview`.
  - `AxesPreviewRequest`: `axis_visibility: 'both'|'x'|'y' = 'both'`, `x_ticks`/`y_ticks: bool = True`,
    `x_tip`/`y_tip: bool | None = None` (None inherits `include_tip`). Any other `axis_visibility` → 422.
  - `AxesPreviewResponse.axis_options_applied: bool | None`, `True` on every successful preview and
    absent/null on errors and on older servers. v1 anchor fields are unchanged (`metadata_version` stays 1).
  - Construction moved into `_axes_preview_group(req) -> (grp, ax)`, with the same validation and the same
    order. `preview_axes_raster` derives anchors from it after recentering, then rasterizes.
- Tests: `test_parser.py` (+`test_line_break_*`), `test_measure_wrap.py` (new, real TeX),
  `test_preview_axes.py` (+`test_preview_axes_*`).

**Manim kwargs actually used (for stage 6 export parity)**
```python
show_x = axis_visibility in ("both", "x"); show_y = axis_visibility in ("both", "y")
x_tip = show_x and (include_tip if x_tip is None else x_tip)    # same for y
Axes(x_range=[…], y_range=[…], x_length=(xmax-xmin)*scale_x, y_length=(ymax-ymin)*scale_y,
     axis_config={…existing global keys: include_numbers, decimal_number_config, stroke_color,
                  stroke_width, tick_size, and tip_shape/tip_height/tip_width only if x_tip or y_tip},
     x_axis_config={"include_tip": x_tip, "include_ticks": show_x and x_ticks}  # + "include_numbers": False if hidden
     y_axis_config={"include_tip": y_tip, "include_ticks": show_y and y_ticks}, # + "include_numbers": False if hidden
     tips=False  # passed only when neither axis has a tip; per-axis configs override it anyway
)
hidden_axis.set_stroke(opacity=0); hidden_axis.set_fill(opacity=0)   # stays inside the Axes
```
- Tick and tip styling are guarded: `ticks` is styled only when non-empty, and `tip` only on an axis whose tip is on.
- A hidden axis has no label, so `x_label`/`y_label` for it is ignored.
- **Hidden-shaft family count: 1**, i.e. `len(hidden_axis.family_members_with_points()) == 1`, the bare
  shaft with stroke opacity 0. It still counts in `grp.move_to(ORIGIN)`, so the whole group,
  invisible shaft included, is centred. Export must do the same to match the anchors.
- Pre-existing behaviour, not changed: ranges arrive as floats, so Manim prints numbers as `1.0`.
- The legacy request (no new fields) gives a byte-identical PNG to the pre-change construction, both with
  tips (numbers + labels) and with `include_tip=false` + tick styling. Tests assert this.

**Wire contracts (stage 5 consumes these)**
- `/measure` response: **`auto_wrapped: boolean | null`**. This is the field stage 5 reads. `true` = TeX
  wrapped beyond the typed breaks; `false` = exactly the typed rows; `null` = unknown, so show no warning.
- `/api/preview_axes` request: `axis_visibility?: 'both' | 'x' | 'y'`, `x_ticks?: boolean`,
  `y_ticks?: boolean`, `x_tip?: boolean | null`, `y_tip?: boolean | null`. Response:
  **`axis_options_applied?: boolean | null`**.
- Sample: request `{"x_range":[0,8,1],"y_range":[-1,1,1],"axis_visibility":"x","x_label":"t","y_label":"hidden","x_ticks":false,"x_tip":true,"y_tip":false}`
  → `ok:true, axis_options_applied:true, metadata_version:1, origin_x:-4.0306, origin_y:0.0,
  x_unit=(1,0), y_unit=(0,1), coord_left:-4.0306, coord_right:3.9694, coord_top:1.0, coord_bottom:-1.0`,
  PNG 1094×96.

**Client delta for editor-dev** (I did not edit TS):
- `manim-timeline/src/services/measureClient.ts`, `interface MeasureResponseBody`: add
  `auto_wrapped?: boolean | null;`. Surface it in the measure result. Treat `undefined` (old server)
  like `null`.
- `manim-timeline/src/services/measureClient.ts`, `interface AxesPreviewResponseBody`: add
  `axis_options_applied?: boolean | null;`. When the request used non-default axis options and this
  is not `true`, the server is old and ignored them, so treat the preview as stale/unsupported.
- `manim-timeline/src/lib/axesPreviewRequest.ts`, `interface AxesPreviewRequestBody`: add
  `axis_visibility?: 'both' | 'x' | 'y'; x_ticks?: boolean; y_ticks?: boolean; x_tip?: boolean | null; y_tip?: boolean | null;`.
  Fill them in `buildAxesPreviewRequestBody`. The cache key in that file includes the body, so it changes automatically.

**Limitations (for docs-keeper)**
- `auto_wrapped` is `null` for a **Hebrew (RTL) line with a typed `\\` whose next row starts in
  the base language**. This is pre-existing: after the paragraph break, the RTL setup drops that row's tag
  colour, so the single compile is rejected and both export and measure use the per-segment
  fallback. In that fallback, phantom boxes cannot wrap, so there is no trustworthy count. LTR lines with
  breaks, and Hebrew lines whose break falls inside an `\en{…}` run, are supported. I tried a
  probe-only `\leavevmode`: it recovers a count, but it shifted the last row by about 0.07 units against the
  exported fallback geometry, which violates parity, so I reverted it. Fixing this for real means changing the
  default tagged source (and the TeX cache). That needs its own handoff.
- Also `null`: a trailing `\\`, any forcing command listed above, a line with its own colours
  (`\textcolor`), TeX errors, and `compile_mode="phantom"`.
- Inline math is breakable at binary operators, so a long `$x+x+…$` legitimately reports `true`.

**Commands and results** (repo root, `PYTHONUTF8=1`)
- `python -c "import measure_server; print(measure_server.app is not None)"` → `True`
- `pytest test_parser.py test_script_alignment.py -q` → `72 passed`
- `pytest test_measure_wrap.py test_segment_order.py test_preview_axes.py test_tex_errors.py -q` → `87 passed`
  (`test_measure_wrap.py` 29, `test_preview_axes.py` 26). A cold run of `test_measure_wrap.py`
  alone: 28 passed in 31 s before the last two cases were added.
- Extra regression run: `pytest test_hebrew_matrix.py test_manim_frame.py test_render_progress.py -q` → `30 passed`
- Own server `uvicorn measure_server:app --port 8774` (stopped afterwards; 8765 untouched):
  `/health` → `{"status":"ok"}`. `/measure` long LTR phrase → `ok, auto_wrapped=True` (w 17.01, h 2.241).
  Short Hebrew with preview → `auto_wrapped=False`, 3 segments, PNG. Long Hebrew via `parts` →
  `True`. The plan's exact PowerShell snippet passed against 8774. The axes rail sample is shown above.
- Parity evidence (`test_auto_wrap_probe_keeps_segments_bounds_and_ink`): for 7 lines (long RTL,
  long LTR, mixed math, LTR with `\\[3pt]`, `\en` run with a break, Hebrew with a typed break (fallback),
  overfull math), the probed and plain lines have equal segment and child counts, centres and sizes,
  `np.array_equal` on all points, and an identical cropped PNG plus ink extents. Cache: the same line
  measured cold, warm with PNG, and warm without PNG gives the same `auto_wrapped` and the same bounds and
  segment boxes.

**Not done:** no docs edits (handed to docs-keeper above), no TS edits, no commit. `.gitignore` untouched.

## Verification (verifier)

Verifier run 2026-12-19, repo root, `PYTHONUTF8=1`. Own server on port 8775 (started, used, stopped; afterwards nothing listens on 8775). The user's server on 8765 was not touched.

| Gate | Command | Result |
|---|---|---|
| Import | `python -c "import measure_server; print(measure_server.app is not None)"` | pass: `True` |
| Parser + alignment | `pytest test_parser.py test_script_alignment.py -q` | pass: `72 passed, 2 warnings in 1.61s` |
| Wrap, segments, axes, TeX errors (real TeX) | `pytest test_measure_wrap.py test_segment_order.py test_preview_axes.py test_tex_errors.py -q` | pass: `87 passed, 1188 warnings in 15.50s` (the warnings are a Pillow `mode=` deprecation in `measure_server.py:397`, which predates this change) |
| Liveness | `python -m uvicorn measure_server:app --port 8775`, then `GET /health` | pass: `{"status":"ok"}` |
| Plan snippet, `/measure` | long LTR phrase, `include_preview=$false` | pass, no throw: `ok=True auto_wrapped=True w=17.0105 h=2.2408 segs=1` (matches the notes: w 17.01, h 2.241) |
| Plan snippet, `/api/preview_axes` | x-only rail sample | pass, no throw: `ok=True axis_options_applied=True metadata_version=1 origin=(-4.0306,0.0)`, PNG 1094×96, matching the notes' sample |
| Extra: short line, PNG on vs off | `/measure` `אם $x>0$` | `auto_wrapped=False` both ways; width/height identical (1.39572 / 0.28128); PNG 194×42 when on |
| Extra: legacy axes request | `/api/preview_axes` `x_range=[-3,3,1]`, `y_range=[-2,2,1]` only | `ok=True axis_options_applied=True metadata_version=1` |
| Extra: invalid `axis_visibility` | `axis_visibility='z'` | HTTP 422 as stated |

Diff review against "Invariants at risk":
- `hebrew_math_parser.py`: with `line_probe=False`, `generate_tagged_source` calls `_assemble_line` exactly as before. The new `after_break` (None) and `suffix` (`""`) are no-ops, so the default source is unchanged; `test_line_break_probe_leaves_default_source_unchanged` asserts this. The probe adds only `\special{dvisvgm:raw …}` markers and a final `\par`. The pieces themselves are unchanged. `read_row_markers` returns None for a missing, duplicate, non-numeric, zero or `V` marker.
- `hebrew_math_line.py`: a probe compile only when `count_rows=True` and the breaks are countable. A TeX failure in the probed compile recompiles once without the probe. `typeset_rows` is set only on the accepted tagged path, so phantom fallback leaves it None. The SVG read is the file that compile returned.
- `measure_server.py`: `_auto_wrapped` is None unless both counts exist; true only when rows > breaks+1. The axes construction moved verbatim into `_axes_preview_group`, with the same validation order. Per-axis `x_axis_config`/`y_axis_config`; a hidden axis keeps its shaft with stroke and fill opacity 0. Labels are dropped for a hidden axis. Tick and tip styling are guarded. `axis_options_applied=True` only on success.
- Tests do not substitute thresholds: `test_measure_wrap.py` asserts True for long RTL, LTR and `\en` paragraphs and for extra rows after a typed break. It asserts False for short, tall-fraction, sub/superscript, matrix, exact typed-row and overfull-math lines. It asserts None for the fallback, `\textcolor`, `\newline`, trailing-break, lost-marker, phantom and TeX-error cases. Parity is checked with `np.array_equal` on points plus an identical cropped PNG, for 7 lines. Cache and PNG on/off are covered too. `test_preview_axes.py` checks raster alpha at hidden tick positions (`test_preview_axes.py:194-208`) and the hidden-shaft family count of 1 (`:185`).

- Out-of-scope changes found in the diff (files not in "Touched files"): none. `git status --short` shows `.gitignore` and the four untracked planning handoffs, all pre-existing WIP excluded by the orchestrator and left untouched. Every other change is in the plan's list: `hebrew_math_parser.py`, `hebrew_math_line.py`, `measure_server.py`, `test_parser.py`, `test_preview_axes.py`, new `test_measure_wrap.py`. `git diff --stat`: 6 files, +673/−101, including `.gitignore` (4 lines, not ours).
- Claims in "Implementation notes" that could not be confirmed:
  - "Long Hebrew via `parts` → `True`" on the live server: not reproduced live. My request had the wrong shape (`parts` is `list[str]`, so it got a 422), and Windows PowerShell sends non-ASCII bodies as `?`. The same claim is confirmed in-process by `test_auto_wrap_uses_parts_not_tex` (passing). Hebrew on `/measure` over HTTP is confirmed by `test_auto_wrap_in_measure_response` (TestClient).
  - "Byte-identical legacy PNG vs pre-change construction": confirmed only through the passing `test_preview_axes_default_request_*` tests. I did not render the pre-change commit separately.
  - Cold-cache timing ("28 passed in 31 s"): not re-measured. My run hit a warm cache (15.5 s for all four files).
  - dvisvgm version 3.4.3 and the `\@centercr` / empty-first-row analysis: not independently re-derived. The behaviour they predict is covered by the passing overfull-math and typed-break tests.
- Unsupported TeX cases (recorded as the plan asks), where `auto_wrapped` is null: a Hebrew (RTL) line with a typed `\\` whose next row is in the base language (pre-existing per-segment fallback); a trailing `\\`; `\par`/`\newline`/`\linebreak`/`\break`/`\pagebreak`/`\newpage`/`\clearpage`/`\endgraf`/`\item`/`\cr`/`\crcr`; `\begin`/`\end` in text; a blank line; `\\*`; a `\\` inside braces in text; an outer `\\` in math; `\textcolor`; TeX errors; `compile_mode="phantom"`.

Verdict: **pass**. The plan requested no reviewers, so `status: docs`. Per the plan, docs-keeper consumes this in the single post-stage-7 docs pass, using the wire contracts and limitations above.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. Measure server (`auto_wrapped` field, its null cases including the Hebrew-line-with-typed-`\\` limitation; axes request fields and metadata v2 in "Rasterized axes"), Graph-axis preview alignment, Troubleshooting rows; trailer "Proof graph features" (combined pass for the four feature handoffs; 1,707 app, 370 agent tests).
- ARCHITECTURE.md touched: no for this stage (server only).
- idea.md item closed or updated: none.
