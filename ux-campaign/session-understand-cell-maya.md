```yaml
session_summary:
  persona: "Maya"
  flow: "understand-cell"
  task: "As a beginner, I want to ask the assistant what the first cell does so I can follow along."
  outcome: "completed"
  action_count: 4   # accept kernel dialog, open panel, click '+ new chat', type+send
  minimum_viable_actions: 2   # type, send
  time_estimate: "~45s (13.3s model latency + UI fumbling)"
  emotional_arc: "neutral → confused (kernel modal) → confused (empty panel) → curious (tool blocks) → relieved (clear answer)"
  frustration_peak: 3
  critical_moments:
    - step: 1
      description: "A modal 'Select Kernel' dialog appears before anything else."
      emotion: "uncertain — 'what is a kernel? do I have to pick one?'"
      ux_signal: friction
    - step: 2
      description: "Chat panel opens but shows NO text box — must find/click '+' (Create a new chat) first."
      emotion: "confused — 'where do I type? ChatGPT just has a box.'"
      ux_signal: friction
    - step: 3
      description: "After sending, three grey tool-call blocks appear (discover_commands, execute_command: jupyterlab-ai-commands:get-cell-info …) before the answer."
      emotion: "curious but unsure — 'is it broken? what are these codes?'"
      ux_signal: friction
    - step: 4
      description: "Assistant returns a clear two-part plain-language explanation of import pandas + read_csv."
      emotion: "relieved — 'oh, that actually makes sense.'"
      ux_signal: positive
  missing_affordances:
    - "An obvious, always-present message box on first open (no 'new chat' step)."
    - "Plain-language labels on tool-call blocks instead of raw command ids."
  accessibility_issues: []
  screenshots:
    - "screenshots/maya-01-landing.png"
    - "screenshots/maya-02-chat-open.png"
    - "screenshots/maya-03-after.png"
  think_aloud_log: |
    [THINK-ALOUD] Maya: "Okay it's loading... oh, a pop-up asking me to 'Select Kernel'.
    I don't know what that is. I'll just hit the blue button and hope."
    [ACTION] Accept kernel dialog.
    [THINK-ALOUD] Maya: "There's a little chat thing on the left but... there's no box to
    type in? Just a 'Probabl' label and a plus icon. On ChatGPT there's always a box."
    [ACTION] Click '+' (Create a new chat) → a text box appears.
    [EMOTION] mild relief — "There it is."
    [ACTION] Type: "hi! im new to this. what does the first code cell ... explain it simply please" → Enter.
    [RESULT] Three grey blocks appear: 'discover_commands', 'execute_command : …:get-cell-info — 0f2f4ba1…'.
    [THINK-ALOUD] Maya: "Uh... it's showing me code-y stuff. execute_command? Is it doing
    something or stuck?" [latency 13.3s]
    [RESULT] Answer: "import pandas as pd — This loads the pandas library and gives it the
    short nickname pd ... Pandas is the standard Python tool for working with tabular data
    (think: spreadsheets in Python)."
    [EMOTION] relieved — "Okay THAT I understand. The blocks were scary but the answer is good."
    [VERDICT] Completed. The answer quality saved an otherwise confusing entry.
```
