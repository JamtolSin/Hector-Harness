# Model criteria

## Starting defaults

- Orchestrator: Claude Opus
- Implementation: gpt-6.2-astra (always this model)
- Difficult implementation: after 2 failures, if I approve in decisions.md, spawn a new worker on Claude Opus
- Review: Claude Opus, fresh session

## When to change

- The same mistake recurs in retrospectives → move up one model tier
- Easy tasks consistently pass on the first attempt → move down one model tier
- A bug missed by review is found → try a different family (Codex · Gemini) for review

## Recording

- Record the model used in each task.md result
