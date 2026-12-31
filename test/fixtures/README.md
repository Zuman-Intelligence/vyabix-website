# Description examples

Real-looking description lines and what should happen to each, agreed with Karthik on 31 Dec 2026.

- `agent`: what Botminds' D2 agent should decide, judging the line by what it means to a customer (D8 checks it). These lines are a test only: they are never put into an agent's instructions as words to match.
- `score`: what `descriptionProblem` in `netlify/lib/score.mjs` returns. The score only checks what needs no judgement (a link, an email or a phone number), so every other line is `''`.

Run the agents on these lines before any change to D2 or D8 goes live, and add a line here whenever a real shop shows a new case.
