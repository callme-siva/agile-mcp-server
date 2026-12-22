# ADR 0002: Rule-based INVEST checks

## Status
Accepted

## Context
Teams often ask a language model whether a user story meets INVEST (Independent, Negotiable, Valuable, Estimable, Small, Testable). The answer can change from one run to the next, so it cannot be tested or used in a repeatable refinement routine.

## Decision
`story_readiness` uses fixed text rules:

- **Independent:** counts dependency links and phrases such as "depends on" or "waiting for".
- **Negotiable:** counts early design details such as pixels, fonts and buttons.
- **Valuable:** looks for a benefit ("so that", "in order to") and flags purely technical benefits.
- **Estimable:** counts signs of uncertainty such as "TBD" or "figure out".
- **Small:** looks at the number of acceptance criteria, compound titles and length.
- **Testable:** requires acceptance criteria and checks for measurable wording.

Split ideas are suggested by pattern: workflow steps, business rules, data variations or a spike. The rules are tested against 25 example stories in `tests/acceptance/vectors/story-vectors.json`.

## Consequences
- The same story always gets the same result, with a reason for each letter.
- The rules only understand English wording and cannot judge whether the benefit is real. The assistant and the team do that.
