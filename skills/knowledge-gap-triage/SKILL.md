---
name: knowledge-gap-triage
description: Decide what a service desk should write, fix or publish in its knowledge base next, using the gaps Unanswered found in resolved requests. Use when someone asks which help articles are missing, why customers keep asking the same thing, or whether a published article is working.
---

# Knowledge-gap triage

Unanswered groups a service desk's resolved requests into repeat questions and
classifies each one:

- **missing**: asked repeatedly and no page answers it.
- **hidden**: the answer exists on an internal Confluence page that customers cannot search.
- **failing**: a knowledge-base article exists, but requests keep arriving after it was published.
- **covered**: an article exists and the question has stopped (or nearly stopped) arriving.

## How to answer

1. Call `list-knowledge-gaps` for the desk. If the user did not name a desk and
   the tool asks which one, ask the user rather than guessing.
2. Recommend at most three gaps, highest first in the order the tool returns.
   For each, say what to do:
   - missing: write a new article; Unanswered can draft one from the answers agents already gave.
   - hidden: turn the internal page into a customer-facing article, leaving out internal-only steps.
   - failing: the article exists but is not doing its job; check whether agents link it
     (the reason says how often) and whether its title matches how customers ask.
3. Back every recommendation with the numbers from the tool: requests, customers, and when it was last asked.
4. If the user wants detail on one gap, call `get-gap-evidence` and quote how agents answered.
5. If the user asks whether the knowledge base is improving, call `get-knowledge-coverage`
   and report coverage and the verdict for articles published through Unanswered.

## Rules

- Never invent request counts, article titles or links; use only tool output.
- Unanswered infers gaps from requests people answered. It cannot see questions
  customers gave up on or questions Rovo answered on its own; say so if asked how complete the picture is.
- Drafting and publishing happen in the Unanswered app and in Confluence, by a person.
  Point the user there instead of claiming to have changed anything.
