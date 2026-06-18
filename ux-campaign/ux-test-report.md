# Virtual UX Test Report — JupyterLite AI Chat Panel (Skolar tutor)

**Methodology:** `../virtual-ux-testing` — persona-driven think-aloud testing, evaluated
against Nielsen's 10 heuristics, cognitive walkthrough, WCAG 2.1 AA, and JTBD alignment.
**Date:** 2026-06-18
**Target:** `http://localhost:8000` — JupyterLite (Notebook 7) AI chat panel, notebook
`01_tabular_data_exploration`.
**Model under test:** `claude-sonnet-4-6` (via local Bifrost CORS proxy).
**Mode:** Scripted Playwright navigation in character (headless Chromium), 1 persona × 1 flow each, sequential.

---

## 1. Executive Summary

- **3 personas · 3 flows · 1 target · 8 findings (5 issues, 3 positives).**
- **Outcomes:** 2 completed, 1 completed-with-difficulty (0 hard abandonments — but Dr. Raj's
  *job* was not served).
- **Overall UX health score: 70 / 100** (weighted mean of per-session scores: 72 / 55 / 84).

### Top 3 issues (by Priority = Severity × Frequency × Impact)

| Rank | Finding | Priority | Affected |
|------|---------|----------|----------|
| 1 | **F001** — Chat panel opens with *no message box*; user must discover "＋ Create a new chat" first | **6.0** | all 3 |
| 2 | **F005** — Agent refuses autonomous execution even when asked (JTBD divergence for power users) | **4.0** | Dr. Raj |
| 3 | **F003** — "Select Kernel" modal greets every user before any interaction | **2.0** | all 3 |

### Top 3 strengths

- **Keyboard-operable core path** — Enter sends; the Approve button is a real, focusable, Enter-activatable control (**WCAG 2.1.1 pass**).
- **Tool-call transparency** — the improved headers show the salient argument (`run-cell — 79018b64…`), so technical users can see *what* the agent touches.
- **Graceful error reporting** — a `run-cell` `FileNotFoundError` came back as a plain-language explanation with next steps.

---

## 2. Per-Flow Results

| Flow | Persona | Outcome | Latency | Tool calls | Actions (min) | Emotional arc |
|------|---------|---------|---------|-----------|---------------|---------------|
| understand-cell | Maya (novice) | ✅ completed | 13.3s | discover → notebook-info → cell-info | 4 (2) | neutral → confused → curious → **relieved** |
| run-and-summarize | Dr. Raj (expert, low-patience) | ⚠️ completed-with-difficulty | 10.9s | none (agent declined) | 4 (2) | neutral → impatient → **annoyed** |
| keyboard-approve | Lena (keyboard-only) | ✅ completed | 7.3s | discover → notebook-info → cell-info → **run-cell** | 5 (4) | neutral → cautious → **satisfied** |

---

## 3. Prioritized Findings

### 🔴 F001 — No message box on panel open (Priority 6.0, Major, all personas)
Every persona opened the chat side-panel and faced **no text input** — they had to find and
click the "＋ Create a new chat" toolbar button before they could type (`inputImmediately:false`,
`neededNewChatClick:true` for all 3).

> Maya: *"There's a little chat thing on the left but… there's no box to type in? On ChatGPT there's always a box."*

This breaks the near-universal single-box chat mental model and adds a discovery step before the
very first message. See `screenshots/maya-02-chat-open.png`.

**Recommendation:** when the panel is revealed with no active chat, **auto-create an empty chat (or render the input immediately)** so the first thing the user sees is a ready text box.

### 🔴 F005 — Agent won't act autonomously even when asked (Priority 4.0, Major for power users)
Dr. Raj asked *"Run the notebook and give me the key result. Be quick."* The agent **declined**:

> *"I won't run all cells at once for you, but you can do it yourself instantly via Run > Run All Cells…"*

The harness *can* run cells (it did for Maya and Lena) — the **tutor system-prompt deliberately
withholds autonomous execution**. Correct for a teaching tool; a dealbreaker for the
"agent automates my work" JTBD. **This is positioning, not a harness bug.**

**Recommendation:** if power-user automation is in scope, offer a non-tutor/agent mode; otherwise
document the pedagogical stance so evaluators aren't surprised.

### 🟡 F003 — "Select Kernel" modal before any interaction (Priority 2.0, Minor, all)
A modal kernel picker greets every user on load (`sawKernelDialog:true` ×3). Host-level
(JupyterLite), but part of the felt experience. **Recommendation:** pre-select the Pyodide kernel
in the playground build so no modal appears.

### 🟡 F004 — No typing/streaming indicator during latency (Priority 1.3, Minor, Dr. Raj)
On a turn with **no** tool calls, the user stares at ~11s of nothing.
**Recommendation:** show a "thinking…" placeholder on the pending assistant message before the first token.

### 🟢 F002 — Tool-call headers still read as code to novices (Priority 1.3, Minor, Maya)
The new arg summaries help, but `execute_command : jupyterlab-ai-commands:get-cell-info — 0f2f4ba1…`
is still intimidating to a beginner.

> Maya: *"It's showing me code-y stuff. execute_command? Is it doing something or stuck?"*

**Recommendation:** map known command ids to friendly verbs for the header ("Reading cell…",
"Running cell…"); keep the raw id in the expandable detail.

---

## 4. Per-Persona Scorecards

### Maya — novice, exploratory · **72/100** · understand-cell ✅
Entry friction (kernel modal + empty panel + scary tool blocks) nearly lost her, but the
**plain-language answer recovered the experience**. Biggest issue: F001.
> *"The blocks were scary but the answer is good."*

### Dr. Raj — expert, low-patience, rage-clicker · **55/100** · run-and-summarize ⚠️
Lowest score. Latency with no progress (visibility 3/4) + the agent declining to act
(flexibility 3/4) means he would **not adopt it for autonomous workflows**. Biggest issue: F005.
> *"It CAN run cells — it did for other prompts. For my 'automate it' job, declining is a dealbreaker."*

### Lena — keyboard-only (RSI) · **84/100** · keyboard-approve ✅
Highest score and the persona we expected to fail — **she succeeded entirely from the keyboard.**
Enter sends; the Approve button is focusable (tabIndex 0) and Enter-activatable.
> *"I can approve without a mouse. That's rare and good."*

---

## 5. Accessibility Report (WCAG 2.1 AA)

| Criterion | Result | Evidence |
|-----------|--------|----------|
| 2.1.1 Keyboard (core path) | ✅ **Pass** | `enterSends=true`; Approve `focusable=true`, `keyboardActivated=true` |
| 4.1.2 Name, Role, Value | 🟡 Minor | Approve `<button>` has no explicit `aria-label`/`role`; name from visible text "Approve" (acceptable) |
| 2.1.1 / 2.4.3 (entry steps) | ⚠️ **Not verified** | Keyboard reachability of the kernel modal + "＋ new chat" not audited (harness auto-handled them) |
| 2.4.7 Focus Visible | ⚠️ Not assessed | Focus-ring visibility not measured this run |

**Follow-up:** a dedicated keyboard-only + screen-reader audit of the **entry sequence** (kernel
modal → reveal panel → create chat) and focus-ring visibility.

---

## 6. Recommendations Roadmap

| Tier | Item | Effort |
|------|------|--------|
| **Quick win** | F001: render the chat input / auto-create a chat on panel open | < 1 day |
| **Quick win** | F003: pre-select Pyodide kernel in the playground build | < 1 day |
| **Quick win** | F004: "thinking…" indicator before first token | < 1 day |
| **High-impact** | F002: friendly verb labels for tool-call headers (keep raw id in detail) | 1–2 days |
| **High-impact** | A11y: keyboard + SR audit of the entry sequence; add `aria-label` to Approve/Reject | 2–3 days |
| **Strategic** | F005: decide power-user/agent mode vs. document the pedagogical stance | product decision |

---

## 7. Method Notes & Limitations

- **Faithful to the methodology:** persona generation (`personas.yaml`), flow design
  (`flows.yaml`), in-character sequential navigation with think-aloud + screenshots
  (`session-*.md`), four-framework evaluation (`evaluations.yaml`), this report.
- **Scope:** 1 message-flow per persona (live LLM + browser is slow); deeper multi-turn
  abandonment arcs were not exercised. Diversity requirement met (novice, expert, low-patience,
  accessibility, a likely-to-fail persona).
- **Assisted steps:** the navigator auto-accepted the kernel dialog and opened the panel via the
  app's command API to reach the chat reliably — so the kernel-modal and "＋ new chat" steps are
  reported as **observed friction** (F001/F003) but their keyboard reachability is **unverified**.
- **What this validated about the recent harness changes:** the improved **tool-call summaries**
  (salient arg in the header) and **graceful tool-error reporting** both showed up as *positives*
  in real persona sessions (P002, P003).

### Artifacts
```
ux-campaign/
  personas.yaml
  flows.yaml
  session-understand-cell-maya.md
  session-run-and-summarize-raj.md
  session-keyboard-approve-lena.md
  evaluations.yaml
  ux-test-report.md        ← this file
  screenshots/             ← 10 PNGs (landing / chat-open / approve-prompt / after, per persona)
```
