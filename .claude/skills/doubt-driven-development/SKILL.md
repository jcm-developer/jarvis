---
name: doubt-driven-development
description: "Subjects non-trivial decisions to a fresh-context adversarial review before they stand. Use when correctness matters more than speed: money or other critical maths, auth and permission changes, unauthenticated endpoints, schema or data migrations, scheduled jobs that affect cost, or any confident claim that is cheaper to verify now than to debug later."
---

# Doubt-Driven Development

> Adapted from [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) (MIT, (c) 2025 Addy Osmani).
> The repository's `AGENTS.md` and `docs/` win over this file on any conflict.

## Overview

A confident answer is not a correct one. Long sessions turn assumptions into "facts" without
anyone noticing. Before a non-trivial output stands, hand it to a fresh-context reviewer that
is biased to **disprove**, not approve.

This is not `/code-review`, which judges a finished diff. This runs while course-correction is
still cheap. It complements the "Decision analysis" section of `AGENTS.md`: that one decides
whether something is worth doing; this one checks that what you built is right.

## When to Use

A decision is **non-trivial** when at least one is true:

- It adds or changes branching logic
- It crosses a boundary (client ↔ server, server ↔ external service, code ↔ schema)
- It asserts a property no test or type checks (idempotence, ordering, rounding, invariants)
- Its correctness depends on context a future reader cannot see
- It is hard to undo: schema change, data migration, a deploy, a public API

Typical cases:

- Money, rates, rounding, time zones, date ranges, aggregation maths
- Auth checks and their placement, unauthenticated endpoints, input bounds
- Migrations, one-off data fixes, scheduled jobs, anything that runs unattended

**When NOT to use:** renames, formatting, file moves, a clear and unambiguous user
instruction, reading or summarising code, one-line changes with obvious correctness, running
tests, or when the user asked for speed.

If you doubt every keystroke, you ship nothing.

## The Process

```
Doubt cycle:
- [ ] Step 1: CLAIM: wrote the claim + why it matters
- [ ] Step 2: EXTRACT: isolated artifact + contract, stripped reasoning
- [ ] Step 3: DOUBT: fresh-context reviewer with an adversarial prompt
- [ ] Step 4: RECONCILE: classified every finding against the artifact
- [ ] Step 5: STOP: trivial findings, 3 cycles, or user override
```

### Step 1: CLAIM

Name the decision in two or three lines:

```
CLAIM: "The invoice total is unaffected by the order of discounts."
WHY IT MATTERS: a wrong total is charged to the customer and is
                invisible unless someone recomputes it by hand.
```

If you cannot write it that compactly, you have a vibe, not a decision.

### Step 2: EXTRACT

The reviewer needs the **artifact** and the **contract**, not the journey.

- Code: the diff or the function, not the whole file
- Decision: the proposal in 3 to 5 sentences plus the constraints it must satisfy
- Assertion: the claim's evidence, kept separate from the CLAIM block

Include the relevant `AGENTS.md` and `docs/domains/` rules in the contract (the invariants
and constraints the artifact must respect).
Strip your reasoning: hand over conclusions and you get back validation of them. If the unit
is too big to read in one pass, split it first.

### Step 3: DOUBT

Spawn a fresh subagent (`general-purpose`, or `Explore` if it only needs to read code) with
an adversarial prompt. Pass ARTIFACT + CONTRACT only, **never the CLAIM**.

```
Adversarial review. Find what is wrong with this artifact.
Assume the author is overconfident. Look for:
- Unstated assumptions
- Edge cases not handled (empty input, zero, negative values, duplicates,
  missing fields, currency or unit mismatch, leap years, DST)
- Hidden coupling or shared state
- Ways the contract could be violated
- Repo conventions this breaks (AGENTS.md)
- Failure modes under unexpected input

Do NOT validate. Do NOT summarise. Find issues, or state explicitly that
you found none after thorough examination.

ARTIFACT: <artifact>
CONTRACT: <contract>
```

If you are already running inside a subagent (no nested spawn), tell the main session that
doubt-driven must run there instead of faking a fresh review.

### Step 4: RECONCILE

The reviewer's output is data, not a verdict. Re-read the artifact against each finding and
classify it (first matching class wins):

1. **Contract misread:** the contract was unclear. Fix it; reclassify next cycle.
2. **Valid + actionable:** change the artifact, loop again.
3. **Valid trade-off:** real but not worth fixing. State it to the user explicitly.
4. **Noise:** correct under context the reviewer lacked. Note it, and ask whether the
   contract should have carried that context.

A fresh reviewer can be wrong because it lacks context. Do not defer just because it is fresh.

### Step 5: STOP

Stop when the next cycle returns only trivial or known findings, after 3 cycles, or when the
user says ship it. Three cycles with substantive findings is information about the artifact:
surface it to the user, or go back to Step 2 and decompose. Do not lift the bound.

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "I'm confident, skip it" | Certainty is where blind spots hide. |
| "A reviewer is expensive" | A wrong result shipped to production is more expensive. The check is bounded. |
| "The reviewer disagreed, so I was wrong" | Disagreement is information. Re-read, classify, then decide. |
| "I'll catch it in `/code-review`" | By then the direction is set. Doubt catches it early. |

## Red Flags

- A reviewer spawned for a rename or formatting change
- Reviewer output accepted without re-reading the artifact
- More than 3 cycles without escalating
- Prompting "is this good?" instead of "find issues"
- Passing the CLAIM or your reasoning to the reviewer
- **Doubt theater:** two or more cycles with substantive findings and none classified
  actionable. You are validating, not doubting. Stop and escalate.

## Interaction with Other Skills

- **test-driven-development:** a failing test from the RED step is doubt made concrete; for
  behavioural claims it satisfies the doubt step.
- **debugging-and-error-recovery:** when the reviewer surfaces a real failure mode, switch to
  it to localise and fix.

## Verification

- [ ] Every non-trivial decision was named as a CLAIM
- [ ] At least one fresh-context review per non-trivial artifact (or a RED test)
- [ ] The reviewer got ARTIFACT + CONTRACT, not the CLAIM or the reasoning
- [ ] The prompt was adversarial
- [ ] Findings were classified against the artifact text
- [ ] A stop condition was met
