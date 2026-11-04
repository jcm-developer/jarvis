---
name: test-driven-development
description: Drives development with tests using the red-green-refactor loop. Use when implementing logic, fixing a bug or changing behaviour, especially pure logic and data-layer functions. Use even when the request does not mention tests.
---

# Test-Driven Development

> Adapted from [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) (MIT, (c) 2025 Addy Osmani).
> The repository's `AGENTS.md` and `docs/` win over this file on any conflict.

## Overview

Write a failing test before the code that makes it pass. For bug fixes, reproduce the bug with
a test before fixing it. "Seems right" is not done.

Test placement, naming and layout follow the Tests section of `docs/code-style.md`. The gate
that must pass before a task is done is in `AGENTS.md`.

**When NOT to use:** config, docs, copy or purely visual changes with no behavioural impact.

## The TDD Cycle

```
    RED                GREEN              REFACTOR
 Write a test    Write minimal code    Clean up the
 that fails  ──→  to make it pass  ──→  implementation  ──→  (repeat)
```

### Step 1: RED

Write the test first. It must fail. A test that passes immediately proves nothing.

```js
import { describe, it, expect } from 'vitest';
import { cartTotal } from './cart';

describe('cartTotal', () => {
  it('returns 0 for an empty cart', () => {
    expect(cartTotal([])).toBe(0);
  });
});
```

```python
def test_cart_total_returns_zero_for_an_empty_cart():
    assert cart_total([]) == 0
```

### Step 2: GREEN

Write the minimum code that makes it pass. Do not over-engineer.

### Step 3: REFACTOR

With tests green, improve naming, remove duplication, extract shared logic. Re-run the focused
test after each step.

## The Prove-It Pattern (bug fixes)

Do not start by fixing. Start with a test that reproduces the bug.

```
Bug report → test that demonstrates it → test FAILS (bug confirmed)
          → fix → test PASSES → full suite (no regressions)
```

For complex bugs, a subagent can write the reproduction test without seeing the fix, so the
test does not inherit your assumptions.

## What to Test Where

```
Pure logic (no UI, no I/O)?
  → Unit test. This should be most of the suite.

Crosses a boundary (database, auth, queues)?
  → Integration test against a real or in-memory implementation.

Parses an external response?
  → Extract the parse into a pure function and test it with a captured payload.
    Never hit the real service in tests.

Purely visual?
  → No unit test; verify in the running app (themes, screen sizes).
```

## Writing Good Tests

- **Test state, not interactions.** Assert on returned values or stored data, not on which
  helper was called.
- **DAMP over DRY.** Each test should read on its own; repeat the input shape if that keeps it
  clear.
- **Prefer real implementations.** Real code > fakes > stubs > mocks. Mock only external I/O.
- **Deterministic.** Fixed seeds, explicit dates, no reliance on the current time or test
  order.
- **Arrange, Act, Assert**, one concept per test, descriptive names.
- **Floating point:** compare with a tolerance, not exact equality.

## Anti-Patterns

| Anti-pattern | Fix |
|---|---|
| Testing implementation details | Test inputs and outputs |
| Flaky tests (time, randomness, order) | Fixed seeds, explicit dates, isolated state |
| Testing the framework itself | Test only project code |
| Mocking everything | Real code > fakes > stubs > mocks |
| Calling a real external service | Captured payload + pure parser |

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "I'll write tests after it works" | Tests written after test the implementation, not the behaviour. |
| "Too simple to test" | Simple logic gets edge cases (zero, negative, empty). The test documents them. |
| "I checked it manually" | Manual checks do not persist. The next change may break it silently. |

## Red Flags

- New logic without a test
- A bug fix without a reproduction test
- A test that passed on its first run
- "All tests pass" with no command actually run
- Skipped or focused tests left in the suite

## Verification

- [ ] Every new behaviour has a test
- [ ] Bug fixes include a reproduction test that failed before the fix
- [ ] Test names describe the behaviour
- [ ] No skipped or focused tests
- [ ] The gate in `AGENTS.md` passes
