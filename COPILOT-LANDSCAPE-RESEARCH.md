# The copilot landscape, and what jupyterlite-ai should do about it

Research date: 2026-08-09. Sources are linked inline throughout.

This document has three parts:

1. **Where jupyterlite-ai actually stands today** — a read of the codebase as of commit `ba1e886`.
2. **What the research says** — the copilot/agent landscape, the Jupyter ecosystem, and JupyterLite's real audience.
3. **Recommendations**, ordered by leverage.

---

## Part 1 — Where the code actually stands

Read of `packages/agent`, `packages/ai`, and `packages/persona` at `ba1e886` (plus the in-flight merge bringing in upstream's `python/` restructure and the persona extension).

### What is genuinely good

- **The agent loop is modern and not hand-rolled.** `AgentManager` (`packages/agent/src/agent.ts`) sits on AI SDK 6's `ToolLoopAgent` with `stepCountIs(maxTurns)`, native `needsApproval` tool approvals, abort via `AbortController`, and per-provider prompt-cache options applied to both tools and the trailing message. Very few browser-side agents are this complete.
- **`sanitizeModelMessages`** is a real piece of engineering — it enforces tool-call/tool-result and approval-request/approval-response pairing before anything enters history. This is the class of bug that silently breaks every long agent conversation, and it's handled.
- **Self-correcting tools.** `execute_command` returns `suggestions` on an unknown command id and `expectedArgs` on a throw. That is exactly the "errors should teach" pattern Anthropic recommends in [Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents), and it was shipped before the guidance was widely adopted.
- **Skills** follow [agentskills.io](https://agentskills.io) with genuine progressive disclosure (snapshot in the system prompt, `load_skill` for full text, resource files loaded on demand). Aligned with an emerging cross-vendor standard.
- **Commands-as-tools** (`discover_commands` / `execute_command` over the Lumino `CommandRegistry`) is a legitimately clever answer to "MCP mostly can't work in a browser." It gives the agent the entire JupyterLab surface for two tool definitions.

### The structural weaknesses

**1. No first-class notebook tools; everything is a string-keyed command lookup.**

The agent's only route into a notebook is `discover_commands(query) → execute_command(id, args)`. Every notebook operation therefore costs a discovery round-trip, and the default system prompt has to compensate with instructions like *"Always use `jupyterlab-ai-commands` as the query for file/notebook tasks."* The model is being asked to do string matching against a registry at runtime, per conversation, instead of being handed typed tools.

**2. The default system prompt is enormous and mostly static.**

`packages/ai/src/models/settings-model.ts` carries a ~5,000-word default prompt covering capabilities, tool policy, execution strategy, kernel preferences, communication style, and multi-step handling. Much of it is teaching the model to work around weakness (1). It is a large fixed token cost on every request and, per [context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents), well past the point where more instruction improves steering.

**3. No automatic notebook or kernel context.**

There is no injection of the active notebook, the selected cell, live kernel variables, or DataFrame schemas. `@`-mentions exist but only for the persona (`packages/persona/src/chat-commands/mention.tsx` matches `@jupyternaut`) — there is no `@`-mention of a file, a cell, or a variable. Attachments work, but the user must attach manually.

**4. `contextAwareness` and `codeExecution` are dead settings.**

Both are declared in `schema/settings-model.json` and defaulted in `settings-model.ts`, and neither is read anywhere in the codebase. They present a promise the product doesn't keep.

**5. The completion provider is the weakest component by a wide margin.**

`packages/ai/src/completion/completion-provider.ts` (copied verbatim into `packages/persona/`):

- Calls `generateText` on **every** trigger. `context.triggerKind` is never read, so an implicit keystroke trigger and an explicit invoke are treated identically.
- No cache, no in-flight cancellation, no `AbortSignal`.
- Does not implement `stream()`, though `IInlineCompletionProvider` supports it.
- Does not implement `configure()`/`schema`, so it contributes no per-provider settings.
- Returns exactly one item, though the API supports a cycling list.
- For notebooks it **abandons fill-in-the-middle entirely** and builds a prose prompt (`# Code before cursor:` / `# Complete the code at cursor position` / `# Code after cursor:`) — with *every* cell above and *every* cell below concatenated in full, unbounded.
- Strips fenced code blocks with `.replace(/```[\s\S]*?```/g, '')`, which deletes the content of a fenced block rather than unwrapping it.

For comparison, [Continue.dev's defaults](https://docs.continue.dev/customize/deep-dives/autocomplete) are a 1024-token prompt budget, 250ms debounce with cancellation, and a 150ms model timeout.

**6. Known UX friction is already documented and unfixed.**

`ux-campaign/ux-test-report.md` (2026-06-18) found, across three personas: the chat panel opens with **no message box** until you click "＋ Create a new chat" (hit all three personas), no thinking indicator before the first token, and tool-call headers that read as code to novices.

---

## Part 2 — What the research says

### 2.1 The audience is anonymous, and the product assumes it isn't

This is the most important finding, and it reframes everything else.

JupyterLite's two largest populations both consist of people who will **never enter an API key**:

- **Scientific docs sites.** NumPy ([PR #26745](https://github.com/numpy/numpy/pull/26745)), SciPy, pandas ([PR #61061](https://github.com/pandas-dev/pandas/pull/61061)), scikit-learn ([PR #25887](https://github.com/scikit-learn/scikit-learn/pull/25887)), SymPy, PyMC, xarray and the widget ecosystem all embed JupyterLite via `jupyterlite-sphinx`, mostly through `TryExamples` — which turns every rendered doctest into a live notebook. This is drive-by traffic at documentation scale.
- **National education platforms.** **Capytale** (French Ministry of Education) serves roughly **500,000 registered high-school students and 200,000+ sessions a week** from essentially one server, because compute is in the browser ([The New Stack](https://thenewstack.io/teaching-a-billion-people-to-code-how-jupyterlite-is-scaling-the-impossible/)). **Jupyter Everywhere** (Quansight, Gates-funded, US K-12) states its design principle as *"no server, no login, no data leaving the device."*

Against that, jupyterlite-ai's current key story (`docs/api-keys.md`) is `jupyter-secrets-manager` with an **in-memory connector that resets on reload**, or plaintext in browser settings. Neither works for an anonymous visitor.

One genuinely useful detail that cuts the other way: JupyterLite settings are stored per-origin (`JupyterLite Storage - <baseUrl>`) and are **shared across every JupyterLite instance on that domain**. A key or gateway config set once on `numpy.org` carries across every `TryExamples` widget on the site. And [`jupyter-iframe-commands`](https://jupyterlite.readthedocs.io/en/latest/howto/configure/advanced/iframe.html) lets the host page drive commands into the embed over postMessage — so a docs site *can* configure the assistant and inject page context. The plumbing exists; the deployment mode doesn't.

I found **no scientific docs site currently shipping an in-page LLM assistant**. The space is empty.

### 2.2 jupyter-ai v3 stopped being a competitor

`jupyter-ai` v3 (v3.1.2, July 2026) pivoted away from building its own agent. Per [issue #1531](https://github.com/jupyterlab/jupyter-ai/issues/1531), the team concluded that building a production-grade agent was too resource-intensive, and v3 is now an **integration layer over ACP** (the [Agent Client Protocol](https://agentclientprotocol.com/overview/introduction), from Zed) that drives external CLI agents — Claude Code, Codex, Gemini CLI, Goose, OpenCode — as **local stdio subprocesses**. Plus MCP for tools, LiteLLM for providers, and personas replacing v2's slash commands.

None of that can run in a browser. And there's a live signal: on a [Jupyter Discourse thread](https://discourse.jupyter.org/t/using-jupyter-ai-without-real-time-collaboration-rtc/38782), a JupyterHub admin complained that jupyter-ai 3.0 force-installs RTC components and slows notebook opening — and a JupyterLab maintainer's answer was **"switch to jupyterlite-ai, it doesn't include RTC."** A follow-up user then reported jupyterlite-ai's UI not appearing on plain JupyterLab/JupyterHub. That is an unfixed adoption blocker on the exact channel where the project is being recommended.

**Two governance items matter more than any feature:**

- **JEP 123** ([pre-proposal #143](https://github.com/jupyter/enhancement-proposals/issues/143)) proposes renaming `jupyter-ai-contrib` to `jupyter-ai-project`, elevating it to an official sub-project, and **transferring both `jupyterlab/jupyter-ai` and `jupyterlite/ai` into it**. The proposed council includes Jeremy Tuloup, so JupyterLite has a seat.
- **Persona API v0.1** is being redesigned right now ([issue #1571](https://github.com/jupyterlab/jupyter-ai/issues/1571)), drafted at the Jupyter AI Dev Summit in June 2026. jupyter-ai personas are Python classes registered via entry points; `@jupyternaut/persona` is a frontend TS persona over `IChatTracker`. **This is the open window to get a frontend persona contract blessed upstream.**

There is also a **[JEP for `_ai_repr_`](https://github.com/jupyter/enhancement-proposals/pull/129)** — a protocol for "what does an agent see when it looks at this object" — open since Feb 2025 and still unimplemented. In Pyodide you could implement it in-browser and be the reference implementation.

### 2.3 The agent-design consensus

Converged findings from Anthropic's engineering posts, Cursor, Zed, Cognition, and the aider/diff-format literature:

- **Cell-id-addressed whole-cell edits beat everything else.** The diff-format debate ([Diff-XYZ](https://arxiv.org/html/2510.12487v1), [arXiv 2510.13859](https://arxiv.org/pdf/2510.13859)) found unified diff performs *worst* on Pass@1 while burning more tokens, and whole-file is more stable multi-turn. Notebooks dissolve the tradeoff: cells are already small units, so whole-cell replacement keyed on cell id gives whole-file stability at diff-level cost, with no line arithmetic.
- **Separate agent-private execution from user-visible execution.** [`jupyter-mcp-server`](https://github.com/datalayer/jupyter-mcp-server) splits `execute_code` (direct kernel, leaves no cell) from `insert_execute_code_cell` (creates a visible cell). This is the single most important tool-design idea in the notebook-agent space: it lets the agent probe `df.dtypes` freely without polluting the user's document.
- **Read-only subagents are safe; writing subagents are not.** Cognition's [Don't build multi-agents](https://cognition.com/blog/dont-build-multi-agents) and its [follow-up](https://cognition.com/blog/multi-agents-working) converge here.
- **Cap tool responses** (Claude Code uses 25,000 tokens) and offer a `response_format` brief/detailed knob.
- **Cap self-repair at 2–3 retries.** Self-repair is more token-efficient than resampling ([arXiv 2604.10508](https://arxiv.org/html/2604.10508v1)), but unlimited execution has near-zero marginal benefit ([arXiv 2606.26978](https://arxiv.org/html/2606.26978)). Richer error signal beats more attempts.

### 2.4 Data-work context is a solved recipe nobody here implements

Colab's Data Science Agent, Positron, Databricks and Snowflake have all converged on the same context payload: **live kernel variables (name, type, shape), and for DataFrames the column names + dtypes + a `head()` sample** — never the whole frame. ARCADE's ablations found structured schema information significantly improves performance, and that the *representation*, not the token count, drives the gain.

Two notebook-specific hazards worth designing around:

- **>70% of notebooks are not reproducible**, driven by out-of-order execution and hidden state ([Pimentel et al.](https://leomurta.github.io/papers/pimentel2019a.pdf)). Skipped `execution_count` values are a detectable signature. The agent should see execution counts and be told when document order diverges from execution order — the code it is reading may not be the code that ran.
- **Prefer live kernel introspection over reading stored cell outputs**, which may be stale.

On errors, the cheap high-value move is returning the traceback **plus the repr/dtypes of the variables named in the failing line**. That converts most `KeyError`/`AttributeError` loops into one-shot fixes.

The evaluation picture ([DABStep](https://arxiv.org/html/2506.23719v1), 450+ real analytics tasks) is sobering: the best agents score ~14.6% on the hard split versus ~76–80% on easy, and easy-set performance correlates only **49%** with hard-set performance. The named top failure mode is **planning** — agents fail to decompose tasks and miss implicit connections between data sources. [DS-STAR](https://arxiv.org/pdf/2509.21825)'s answer is an explicit verifier loop that validates intermediate results and re-plans.

### 2.5 Completion: the bar has moved from ghost text to suppression

The most transferable result is [Cursor's Tab RL work](https://cursor.com/blog/tab-rl). They fold "should I show anything?" into the model's policy with a reward of +0.75 for an accept and −0.25 for a reject, which makes the optimal threshold fall out as **only suggest when acceptance probability > 25%**. Result: **21% fewer suggestions, 28% higher accept rate**.

You cannot train a model. You can adopt the asymmetry as a gate: a wrong suggestion costs more than no suggestion.

Other directly copyable mechanics: [Zed's Zeta](https://zed.dev/blog/edit-prediction) targets p50 < 200ms / p90 < 500ms; Continue.dev's defaults are 1024-token prompts, 250ms debounce, 150ms timeout, positional caching for backspace/cursor-return. Continue is explicit that **chat models are the wrong tool** — autocomplete models are trained on a specific FIM format and the SOTA ones are ≤10B params (Qwen2.5-Coder 1.5B/7B, Codestral, Mercury).

### 2.6 Zero-key inference is now genuinely possible — with caveats

Chrome's **Prompt API** (`LanguageModel`) shipped **on by default for desktop web in Chrome 148, May 2026** — past origin trial, no API key, no cost, no data egress ([Chrome release notes](https://developer.chrome.com/release-notes/148), [adsm.dev](https://adsm.dev/posts/prompt-api/)). It has been stable for *extensions* since Chrome 138, which is why some documentation still describes an origin trial for web pages; the web-page-by-default status is the newer change.

Caveats that matter: **desktop Chrome only** (no Android/iOS, no standard ChromeOS), Gemini Nano is a small general chat model with **no FIM training**, a one-time multi-GB browser-level model download, five supported languages, and `create()` requires user activation. Gate on `LanguageModel.availability()`.

**Verdict: viable as a no-config chat/explain fallback tier. Not viable as the inline-completion default.**

For the rest of the local-inference space: **WebLLM/Transformers.js** need a 500MB–1.5GB first download and compete with Pyodide for the same GPU — fatal for completion latency, defensible for a term-long course deployment. **wllama** at 5–15 tok/s is disqualifying. **Ollama** is the best *quality* local option (real FIM models) but requires the user to set `OLLAMA_ORIGINS` to your origin — document the scoped form only, never `*`, since `*` lets any site you visit reach your local Ollama.

A more interesting use of local inference: not producing the completion, but **deciding whether to fire the remote one**.

### 2.7 The browser-MCP situation improved, and WebMCP is unclaimed

The [MCP 2026-07-28 release candidate](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/) **removes the handshake and session ID entirely**, making every request self-contained. That eliminates a whole class of CORS breakage (previously a server had to expose `Mcp-Session-Id` via `Access-Control-Expose-Headers` or a browser client couldn't hold session state).

More significant: **WebMCP** (`document.modelContext`) is a [W3C Community Group draft](https://www.spronta.com/blog/state-of-webmcp-july-2026/) from Google and Microsoft engineers, in Chrome origin trial through roughly Chrome 156. A page registers tools with a name, description, JSON schema and an async `execute` — and the *browser* handles protocol and transport, so **CORS is bypassed entirely**. Note the property moved from `navigator.modelContext` to `document.modelContext` in July 2026.

A JupyterLite page could register `run_cell` / `read_notebook` / `insert_cell` via `document.modelContext` and let any browsing agent drive the notebook, with no server and no CORS. **Nobody in the Jupyter ecosystem has claimed this.** The main caveat is that mainstream agents haven't adopted WebMCP yet — they still scrape DOM and screenshots.

Relatedly: a Pyodide kernel can't bind a socket, so it can't host a network MCP server. But it *can* run MCP server logic in-process with the Pyodide JS↔Python bridge as the transport — "MCP servers that need no server." Any pure-Python MCP server installable via `micropip` would work.

### 2.8 Reusable frontend building blocks already exist

All of these are frontend-only and therefore JupyterLite-compatible, and all map onto open issues in this repo:

| Package | Use |
|---|---|
| [`jupyterlab-diff`](https://github.com/jupyter-ai-contrib/jupyterlab-diff) | Already used by `diff-manager.ts`; the route around the completer API's text-only limit for agent-proposed edits |
| [`jupyterlab-notebook-awareness`](https://github.com/jupyter-ai-contrib/jupyterlab-notebook-awareness) | Adds `activeCellId` + `notebookPath` to awareness — plausible fix for issue #338 (context lost on view switch) |
| [`jupyter-chat-components`](https://github.com/jupyter-ai-contrib/jupyter-chat-components) | Custom React renderers in chat, for friendlier tool-call rendering |
| [`jupyterlab-cell-input-footer`](https://github.com/jupyter-ai-contrib/jupyterlab-cell-input-footer) | UI primitive for in-cell AI affordances (issue #298) |
| [`nb-cli`](https://github.com/jupyter-ai-contrib/nb-cli) | Its **AI-Optimized Markdown** notebook format (`@@notebook`/`@@cell`/`@@output` sentinels, content-hashed outputs) is a well-designed serialization for LLM context |

And for **vocabulary alignment** — don't vendor these, but match their tool names so prompts and skills port across the ecosystem: [`jupyter-ai-tools`](https://github.com/jupyter-ai-contrib/jupyter-ai-tools) (`nb_toolkit`: `read_notebook`, `read_cell`, `add_cell`, `insert_cell`, `delete_cell`, `edit_cell`, `create_notebook`) and [`jupyter-mcp-server`](https://github.com/datalayer/jupyter-mcp-server).

### 2.9 The education evidence is unusually actionable

The CS-education literature converges on a finding with a direct product implication: **inline autocomplete is the most pedagogically dangerous modality for novices, and conversational hint-giving is the safest.**

- [The Widening Gap](https://arxiv.org/abs/2405.17739) (Prather et al.) — 21 lab sessions with eye tracking. Advanced students used GenAI to write code they already intended to write and correctly ignored bad suggestions; struggling students had metacognitive difficulties *compounded* and developed an **"illusion of competence."** The authors argue for scaffolding, not removal.
- ["It's Weird That it Knows What I Want"](https://dl.acm.org/doi/10.1145/3617367) (TOCHI) names two novice failure modes with Copilot: **shepherding** (typing code to match the suggestion, then not accepting it) and **straying** (accepting wrong code and descending into a debugging rabbit hole).
- [CodeHelp](https://arxiv.org/abs/2308.06921) (Koli Calling 2023) is the reference design for the alternative: an LLM with guardrails that guides toward a solution without producing it, deployed to 52 students over 12 weeks, which instructors found **complemented rather than replaced** their support.
- [Quarto Live](https://r-wasm.github.io/quarto-live/) already ships non-AI exercises with hints, solutions and custom graders — the UX precedent for staged disclosure in a WASM notebook.
- Students *will* try to jailbreak a Socratic mode; [answer-leakage robustness](https://arxiv.org/pdf/2604.18660) is now a measurable, benchmarked property.

Nobody has shipped a notebook-native, assignment-aware, guardrailed assistant. `nbgrader` has no AI integration, and the 2025–26 literature is about *grading*, not in-notebook student support.

### 2.10 The competitive teardown: what's table stakes, what's differentiating, what's broken

Four of the products worth benchmarking against have been renamed or restructured since 2025, so older notes are stale: Hex **Magic** is now agent-only branding; **Positron Assistant** was deprecated and replaced by **Posit Assistant**; **Databricks Assistant** is now **Genie Code** and its Chat/Agent selector was *removed* on 29 June 2026, making it agent-only; **Snowflake Copilot** is being replaced by **Cortex Code**.

**Table stakes in 2026** — you cannot ship without these:

1. Inline ghost-text completion in cells, Tab to accept.
2. Chat panel **and** in-cell inline prompt. `Cmd+I` is the de facto binding (Databricks, VS Code).
3. A mode ladder. marimo's is the cleanest: **Manual / Ask / Agent / Code**, where Code gives the assistant `execute_code` against the kernel scratchpad.
4. A **"fix this error" button on the traceback**, distinct from chat. Colab has two (Fix / Explain), Databricks has Quick Fix + Diagnose Error, Fabric has Fix with Copilot, JetBrains has AI Fix Cell.
5. **The agent runs cells and reads outputs.** Now universal. The only holdouts are Cursor (no agent-side execution) and CLI agents (no kernel).
6. Diff review with per-change accept/reject plus an approval gate.
7. `@`-mentions of dataframes/tables/variables, with schema pulled in.
8. A markdown rules/memory file — **AGENTS.md has won**.
9. Agent Skills with progressive disclosure (three-plus independent implementations in ~12 months).
10. MCP support, and cost/token visibility for anything sold to teams.
11. **Plan mode** — a reviewable plan before edits.

**Genuinely differentiating, and portable to this project:**

- **Hex's ephemeral SQL tool** — investigative queries that run but never land in the notebook. The best single idea in the category for keeping agent trial-and-error out of the durable artifact, and it maps directly onto a Jupyter kernel scratchpad.
- **marimo's `get_cell_dependency_graph`** and its "code mode" (`marimo pair`, launched 20 Jul 2026), which deliberately **rejects MCP tools in favour of the agent running Python directly in the kernel**. Their framing from the HN thread is worth internalising: agents can *offload state to the notebook* instead of holding it in conversation context, which yields "a notebook as an executable trace of how the model answered a query."
- **Posit's `inspectVariables` / `getPlot` / `executeCode`** against a live R or Python session, with the Variables and Connections panes as *automatic* context.
- **Fabric's approval model**: Allow / Allow-and-auto-approve / Skip, then Keep/Undo with a two-sided diff, and **hard-coded always-approve for multi-cell runs and package installs**. Compare Databricks' unusually blunt admission that its classifier-based auto-approve *"is a productivity feature, not a security boundary."*
- **Colab's Custom Instructions stored inside the `.ipynb`**, so they travel with the notebook when shared. An underrated primitive, and trivially implementable here.
- **Hex's published evals** — the only vendor with a real harness. "Metric City" is a 90-day simulation testing context *accumulation*: Claude Sonnet 4.6 goes from ~4% on day zero to **24% on day ninety**. Their conclusion is the thesis of this whole document: agent performance "is more a function of the rich context stores they access than their system prompts or the models powering them."

**The number-one complaint in the entire category is not model quality — it is the edit-application layer.** Every product's model can write pandas; the IDE-class products fail at *applying* the edit to notebook JSON:

- **VS Code**: [vscode-jupyter#17373](https://github.com/microsoft/vscode-jupyter/issues/17373) — agent does whole-cell replacement only and **edits the wrong cell**; the reporter's diagnosis is that *"the notebook editor does not expose a proper model for the Agent,"* so it *"guesses cell boundaries and applies text edits to something that isn't a normal text document."* [#17405](https://github.com/microsoft/vscode-jupyter/issues/17405) documents a disk-vs-editor desync where five separate tools reported success, the file changed on disk, but the open editor served stale content — so the agent retried. **Both closed as "not planned."**
- **Cursor**: [`EditNotebook` silently strips required fields](https://forum.cursor.com/t/editnotebook-tool-silently-strips-required-fields-from-ipynb-files-producing-invalid-notebooks/151314) — measured at **0/44 cells retaining their `id` after a single invocation, including cells it never touched.** Breaks Sphinx, myst-nb and nbconvert, and guarantees a maximally noisy git diff.
- **Claude Code's `NotebookEdit`** gets addressing right (one cell per call, by `cell_id`, read-before-edit enforced) but writes `source` as a single JSON string with literal `\n` instead of the list-of-strings form, churning the field in every diff.
- **Colab**: [colabtools#5898](https://github.com/googlecolab/colabtools/issues/5898) — generated code lands at the bottom of the notebook instead of the targeted cell.

**Cell IDs and `nbformat_minor: 5` are the hinge.** VS Code *needs* them to compute diffs; Cursor deletes them wholesale.

Other recurring complaints, in rough order of frequency: *"it creates a bunch of useless cells"* (Deepnote users specifically — which is exactly what Hex's ephemeral tool prevents); the agent losing track of variables across a long notebook; **large cell outputs breaking the tooling** (Copilot file-editing fails silently workspace-wide with large Plotly outputs; Cursor caps `.ipynb` attachments at ~8 MB; `nb-cli` externalises outputs over 4,000 chars for exactly this reason); the AI layer interfering with the execution layer ([colabtools#5903](https://github.com/googlecolab/colabtools/issues/5903) — clicking "Stop generating" sends a `KeyboardInterrupt` to the *running notebook cell*); assistant quality being bounded by metadata quality rather than model capability; and **no off switch** (Colab has no granular AI kill-switch — Google's advice to educators is to disable Colab entirely).

**The most important design datapoint in the whole survey** comes from JetBrains, who published [the only real efficacy study](https://arxiv.org/html/2410.14393) on notebook error-fix agents. Their agent resolved errors better (**4.03 vs 3.41** user rating) at **2.5× the cost per error ($0.22 vs $0.09)** — but scored *worse* on UI and control, with net SUS essentially flat (~72.7 either way). Complaints were "overwhelmed UI," unclear cell-editing visibility, and insufficient control during execution. Also: **most errors resolve in 1–2 steps, with frequency dropping sharply after step 3** — corroborating the 2–3 retry cap.

A better agent that users feel less in control of is not a better product.

---

## Part 3 — Recommendations

Ordered by leverage. The first three are about closing the gap with table stakes; the next two are the strategic bets; the rest is hygiene and positioning.

### The one-paragraph version

JupyterLite AI has two structural advantages that the entire commercial field is currently failing at, and it is exploiting neither. First, **it lives inside the real notebook model** — `INotebookModel`, stable cell `id`s, `sharedModel` — which makes the industry's #1 bug class (guessing cell boundaries, destroying cell IDs, disk/editor desync) *structurally impossible* rather than merely fixable. Second, **it has live kernel state**, which is the moat no CLI agent has and the thing VS Code auto-injects precisely because it is decisive. The work is to turn those two advantages into typed tools and automatic context, instead of routing everything through a string-keyed command lookup and a 5,000-word system prompt.

### R1 — Typed notebook and kernel tools (highest leverage by a wide margin)

Replace the `discover_commands` → `execute_command` round-trip for notebook work with a small set of typed tools. Keep the command proxy — it is genuinely clever and should remain the escape hatch for the rest of JupyterLab — but stop making it the primary path for the most common operations.

The set, with names deliberately matched to [`jupyter-ai-tools`](https://github.com/jupyter-ai-contrib/jupyter-ai-tools) and [`jupyter-mcp-server`](https://github.com/datalayer/jupyter-mcp-server) so prompts and skills stay portable across the ecosystem:

| Tool | Notes |
|---|---|
| `read_notebook` | `response_format: brief \| detailed`. Brief = structure + cell ids + first line. Cap output at ~25k tokens. |
| `read_cell`, `insert_cell`, `delete_cell`, `move_cell` | All addressed by **cell id**, never index, never line number |
| `edit_cell` | **Whole-cell replacement by cell id.** Not a diff, not line edits |
| `execute_code` | **The scratchpad. Runs in the kernel, leaves no cell.** See below |
| `run_cell` | User-visible execution of an existing cell |
| `inspect_variables` | Name, type, shape/len; for DataFrames columns + dtypes + `head()` |
| `get_notebook_errors` | Traceback **plus reprs/dtypes of the variables named in the failing line** |

**`execute_code` is the single highest-value item in this document.** It is Hex's ephemeral SQL tool, marimo's Code mode, and `jupyter-mcp-server`'s `execute_code`, and it solves the *"the agent creates a bunch of useless cells"* complaint by construction. The agent gets to probe `df.dtypes`, check a join key, and test a one-liner without ever touching the user's document.

Two consequences worth planning for:

- **The system prompt should shrink by most of its length.** A large fraction of the current ~5,000 words exists to teach the model to navigate the command registry. Typed tools with good descriptions replace prose instructions, and per [context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) that is a direct quality win, not just a cost saving.
- **Cap tool responses and never inline large outputs.** Follow `nb-cli` and externalise anything over a few thousand characters. Large-output handling is a top-five complaint across every competitor.

### R2 — Automatic context, and `@`-mentions for it

Today the model gets nothing about the notebook unless the user attaches it. Every competitor injects context automatically.

- **Wire up `contextAwareness`.** It is declared in the schema, defaulted to `true`, and read nowhere. Make it mean: inject the active notebook path, the selected cell id, and a live variable summary on each turn.
- **DataFrame schemas: columns + dtypes + `head()`.** Never the whole frame. This is the one recipe every serious product converged on.
- **Surface execution-order divergence.** Include `execution_count` per cell and flag when document order and execution order disagree — [>70% of notebooks are not reproducible](https://leomurta.github.io/papers/pimentel2019a.pdf) for exactly this reason, and the agent needs to know the code it is reading may not be the code that ran.
- **Extend `@`-mentions beyond the persona.** `packages/persona/src/chat-commands/mention.tsx` already implements the mechanism for `@jupyternaut`; the same `IChatCommandProvider` surface should offer `@cell`, `@file`, and `@variable`.
- **Adopt Colab's notebook-level custom instructions**, stored in the `.ipynb` metadata so they travel with a shared notebook. Cheap, and a real differentiator in education, where an instructor ships the notebook.
- Evaluate [`jupyterlab-notebook-awareness`](https://github.com/jupyter-ai-contrib/jupyterlab-notebook-awareness), which adds `activeCellId`/`notebookPath` to awareness state and is a plausible fix for issue #338.

### R3 — Rebuild the completion provider

It currently fires a full `generateText` on every keystroke trigger, with no cache, no cancellation, no FIM for notebooks, and an unbounded prompt. Concretely:

- **Read `context.triggerKind`.** Implicit (typing) and explicit (invoke) must not behave identically.
- **Budget the prompt to ~1024 tokens**, split roughly 70/30 prefix/suffix, trimming from the top of the prefix and the bottom of the suffix.
- **Use real FIM for notebooks.** Treat the notebook as a synthetic file with `# %%` separators — prior cells in execution order are the prefix, the rest of the current cell plus following cells are the suffix. Do not build the current prose prompt.
- **Add a positional cache** so backspace and cursor-return re-show instantly, and **cancel in-flight requests** on further typing.
- **Add a suppression gate.** You cannot train a policy the way [Cursor did](https://cursor.com/blog/tab-rl), but you can adopt the asymmetry: don't fire mid-identifier, immediately after an accept, inside a string literal, or in an empty cell with no preceding context. Their result — **21% fewer suggestions, 28% higher accept rate** — came from suggesting *less*.
- **Implement `stream()`** and `configure()`/`schema`, both of which the API supports and this provider ignores.
- **Fix the code-fence strip.** `.replace(/```[\s\S]*?```/g, '')` deletes the contents of a fenced block; it should unwrap it.
- **Default to a small FIM-trained model**, not a chat model. Continue.dev is explicit that chat models are the wrong tool and that SOTA autocomplete models are ≤10B params (Qwen2.5-Coder 1.5B/7B, Codestral, Mercury).
- Instrument shown-rate, accept-rate, retention-at-30s, and p50/p90 latency locally.

### R4 — Ship a "site-operator pays" deployment mode (the strategic unlock)

This is the recommendation with the largest addressable impact, because it is the one that matches the product to its actual audience.

JupyterLite's two biggest populations — scientific docs sites and national education platforms — consist of people who will never enter an API key. The current story (in-memory secrets that reset on reload, or plaintext in settings) serves neither. What is needed is not another how-to page but a **supported configuration**: `jupyter-lite.json` points at a gateway, the extension fetches an ephemeral scoped token, the operator sets budgets and rate limits.

Cloudflare AI Gateway's keyless REST API is the lowest-friction reference target; LiteLLM and any-llm-gateway/Otari are the self-hosted ones (both already documented, but as self-host instructions rather than a deployment mode). Combine with [`jupyter-iframe-commands`](https://jupyterlite.readthedocs.io/en/latest/howto/configure/advanced/iframe.html) so a docs page can inject page context, and lean on the fact that JupyterLite settings are shared per-origin so configuration happens once per site.

**Add a Chrome Prompt API provider alongside it.** Since Chrome 148 (May 2026) `LanguageModel` is on by default for desktop web — no key, no cost, no data egress. Gate on `LanguageModel.availability()` and treat it as a degraded no-config *chat/explain* tier with graceful fallback. It is desktop-Chrome-only and Gemini Nano has no FIM training, so it is explicitly **not** an inline-completion default. Even so, it is a category-defining option that no server-based competitor — jupyter-ai, Colab, VS Code — can match.

This also happens to be the answer to open issue #24 (in-browser code SLM), at a fraction of the cost of bundling WebGPU weights.

### R5 — Pedagogical and policy modes (the defensible niche)

The CS-education evidence is unusually actionable and points at a product nobody has shipped: **inline autocomplete is the most pedagogically dangerous modality for novices, and guardrailed hint-giving is the safest.** [The Widening Gap](https://arxiv.org/abs/2405.17739) found struggling students' metacognitive difficulties *compounded* by GenAI, producing an "illusion of competence," while advanced students were unaffected. [CodeHelp](https://arxiv.org/abs/2308.06921) is the working counter-example.

Concretely, and `packages/persona/` is the natural home:

- A **Socratic/hint-only persona** with staged disclosure (hint → concept → solution).
- A **`completionsEnabled: false` policy lock** and other instructor-set settings shipped in `jupyter-lite.json` that **students cannot override**.
- Test **answer-leakage robustness** — students will jailbreak it, and it is now [a benchmarked property](https://arxiv.org/pdf/2604.18660).

The moat here is that JupyterLite's static-bundle model lets an *institution* ship a frozen, auditable configuration to 500,000 students. Colab, VS Code and jupyter-ai all assume a user who controls their own settings, and Capytale and Jupyter Everywhere cannot adopt Colab anyway (accounts, age gating, data residency). "The assistant an education ministry can actually approve" is a position nobody else can occupy.

### R6 — Trust and control UX

The JetBrains result — better resolution, worse perceived control, flat net usability — says this is not polish, it is the product.

- **Fix the known friction first.** `ux-campaign/ux-test-report.md` has been sitting on three quick wins since June: render the chat input (or auto-create a chat) on panel open so users don't hit an empty panel; add a "thinking…" indicator before the first token; map known command ids to friendly verbs in tool-call headers ("Running cell…") while keeping the raw id in the expandable detail.
- **Add a plan mode.** Reviewable plan before multi-cell edits. Universal across competitors and specifically addresses DABStep's #1 failure mode.
- **Adopt Fabric's approval model**, which is the best documented in the category: Allow / Allow-and-auto-approve / Skip, then Keep/Undo with a two-sided diff — and **hard-code always-approve for multi-cell runs and package installs** regardless of the auto-approve setting. Move from per-action prompting toward a session-wide *posture* (read-only / propose-only / auto-run); the [permission-UX research](https://arxiv.org/html/2607.13718v2) is unambiguous that per-action prompting produces fatigue and then blanket approval.
- **Checkpoint per agent turn** over the notebook JSON — cheap, since you own the model — **with an explicit warning that kernel state is not restored.** Cell edits are perfectly reversible; a mutated global or an in-place `df.drop` is not. Do not call it "undo" without that caveat.
- **Cap self-repair at 2–3 retries**, per both the self-repair literature and JetBrains' finding that errors resolve in 1–2 steps with a sharp drop-off after 3.
- Surface cost and context usage. BYO-key users feel every token, and there are already open issues (#312, #291, #271) clustered here.

### R7 — Engage the governance and API windows now

Two of these close on someone else's schedule:

- **JEP 123** ([pre-proposal #143](https://github.com/jupyter/enhancement-proposals/issues/143)) proposes transferring `jupyterlite/ai` into a new `jupyter-ai-project` sub-project org. JupyterLite has a council seat. This is the single most consequential item for this repo and it is not a feature.
- **Persona API v0.1** ([issue #1571](https://github.com/jupyterlab/jupyter-ai/issues/1571)) is under active redesign. jupyter-ai personas are Python classes registered via entry points; `@jupyternaut/persona` is a frontend TS persona over `IChatTracker`. Get a **frontend persona contract** into v0.1 so it is a first-class citizen rather than a bolt-on. *Read the proposal itself first — the research pass could not retrieve it (persistent rate-limiting), so its contents are unverified.*
- **Sequence the `jovia` rename (PR #341) against the org move.** Two identity changes at once is expensive.
- **Chase the Discourse report** that jupyterlite-ai's UI doesn't appear on plain JupyterLab/JupyterHub. A JupyterLab maintainer is [publicly recommending this project](https://discourse.jupyter.org/t/using-jupyter-ai-without-real-time-collaboration-rtc/38782) as the RTC-free alternative to jupyter-ai, and that thread contains an unfixed adoption blocker.
- **Verify PR #360 degrades gracefully in browser-only JupyterLite** before merging — `jupyter-mcp-manager` ships a Python server extension, and the PR removes the `mcpServers` settings key.
- **Land AI SDK v7 (PR #358)** watching one specific semantic change: in v7 top-level `usage`/`content`/`toolCalls`/`toolResults` **accumulate across all steps**, with final-step-only data moved to `result.finalStep`. That will silently skew token accounting if missed. Also `system` → `instructions`, `fullStream` → `stream`, `onFinish` → `onEnd`, and `needsApproval` moving off the tool onto a generation-level `toolApproval`.

### R8 — Build a small eval harness

Hex is the only vendor with published evals, and their finding is the thesis of this document: performance "is more a function of the rich context stores they access than their system prompts or the models powering them." Their 90-day simulation going from ~4% to 24% is the strongest public evidence that context engineering dominates model choice.

You don't need their scale. Build 20–50 in-house notebook tasks in [ARCADE](https://arxiv.org/pdf/2212.09248)'s format (several linked intents in one notebook context) and score them [DABStep](https://arxiv.org/html/2506.23719v1)-style: numeric with tolerance, order-agnostic lists, fuzzy string match above a threshold. Run on every prompt change. Given that the default system prompt is ~5,000 words of accumulated heuristics, having *any* regression signal before R1 shrinks it is close to a prerequisite.

Add a **verifier step** after the agent believes it is done — [DS-STAR](https://arxiv.org/pdf/2509.21825) found that is where the wins are. In a notebook the natural verifier is restart-and-run-all.

### Two novel bets, if there is appetite

Neither is on the critical path, but both are uncontested and only this project is positioned to ship them.

- **WebMCP.** Register notebook tools via `document.modelContext` (note: moved from `navigator.modelContext` in July 2026) so any browsing agent can drive a JupyterLite notebook with no server and no CORS. Chrome origin trial runs through roughly Chrome 156. The caveat is real — mainstream agents haven't adopted WebMCP yet and still scrape the DOM — so treat it as a cheap option, not a plan.
- **Pyodide-hosted MCP.** A WASM kernel can't bind a socket, but it can run MCP server logic in-process with the Pyodide JS↔Python bridge as the transport. "MCP servers that need no server" is a genuinely novel capability, and any pure-Python MCP server installable via `micropip` would work.

### What not to do

- **Don't chase jupyter-ai's ACP/subprocess agents.** They require a server and local CLI binaries. The clean split is: *jupyter-ai = authenticated power user with a server; jupyterlite-ai = anonymous learner or reader with only a browser tab.*
- **Don't bundle WebLLM or Transformers.js weights for completion.** A 500MB–1.5GB first download competing with Pyodide for the same GPU cannot hit the sub-300ms p50 that is now table stakes.
- **Don't build unified-diff or line-number-based editing.** Unified diff measures *worst* on Pass@1 while burning more tokens, and cell-id addressing makes the whole question moot.
- **Don't add parallel writing subagents.** Read-only fan-out is safe; concurrent writers are not.
- **Don't document `OLLAMA_ORIGINS=*`.** It lets any site the user visits reach their local Ollama. Scoped origins only.
- **Don't add per-action approval prompts as the primary model.** They produce fatigue, then blanket approval.

### Suggested sequencing

1. `execute_code` scratchpad tool + `inspect_variables` — small, self-contained, immediately visible in output quality.
2. The eval harness — needed before touching the system prompt.
3. The rest of the typed notebook tools, then shrink the system prompt against the evals.
4. Automatic context and `@`-mentions.
5. The three UX quick wins from `ux-campaign/`, plus plan mode and checkpoints.
6. The completion provider rebuild.
7. Gateway deployment mode + Chrome Prompt API provider.
8. Pedagogical/policy modes.

Governance engagement (R7) runs in parallel and is time-sensitive independently of all of the above.

---

## Sourcing caveats

- **Chrome Prompt API**: the on-by-default-for-web status in Chrome 148 is corroborated by the Chrome 148 release notes and independent write-ups, but `developer.chrome.com/docs/ai/prompt-api` still reads as describing an origin trial for web pages (it has been stable for *extensions* since Chrome 138). Verify against `LanguageModel.availability()` in practice before depending on it.
- **The Persona API v0.1 proposal** could not be retrieved — readthedocs rate-limited every attempt. Its existence and purpose are confirmed via issue #1571; its contents are not. Read it directly before acting on R7.
- Reddit was inaccessible to the research passes, so practitioner sentiment comes from GitHub issues, Hacker News, vendor forums and G2 — arguably better evidence, but differently biased.
- Several vendor claims are flagged unverified in the underlying research: Hex's auto-run behaviour (their own docs and launch blog contradict each other), Colab's current model version and whether runtime variables enter its prompt, Cursor's agent execution capability, and Databricks' published success rates.
