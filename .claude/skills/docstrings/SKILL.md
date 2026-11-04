---
name: docstrings
description: Adds or fixes Google-style docblocks (JSDoc with @return, TSDoc without types, Python Google docstrings with Args/Returns/Raises) on public functions, classes, hooks and components. Use when the user asks to document code, add or fix docstrings, JSDoc or comments, when reviewing code for documentation, and on every exported symbol you write or edit.
argument-hint: "[path | glob | staged]"
---

# Docstrings

Applies the docblock rules of the repository's `docs/code-style.md`. When the repo has none,
use `${CLAUDE_SKILL_DIR}/../setup-project/templates/docs/code-style.md`. The rules there win
over anything below; this file only says how to apply them.

## Scope

- A path or glob in `$ARGUMENTS`: those files.
- `staged` or nothing: the files in `git diff HEAD --name-only` plus untracked source files.
- Never sweep the whole repository unasked; for a large folder, list the count of missing
  docblocks first and let the user choose.

## Steps

1. **Find the targets:** every exported or public function, method, class, hook, component and
   module-level constant in scope. Python: everything not prefixed with `_`. JS/TS: everything
   exported, plus default exports.
2. **Read each body** before writing. The docblock describes what the code really does,
   including edge cases it handles (empty input, null, errors thrown).
3. **Write or fix** the docblock:
   - Summary: one sentence, third person, starts with a verb, ends with a period.
   - A second paragraph only for the WHY: constraints, invariants, traps, the reason for a
     non-obvious choice.
   - JS: `@param {type} name - Description.`, `@return {type} Description.`, never
     `@returns`.
   - TS: the same without `{type}`.
   - Python: `Args:`, `Returns:` or `Yields:`, `Raises:`; types only in annotations.
   - Every parameter, in signature order; descriptions start with a capital, end with a period.
   - No `@return` / `Returns:` for functions that return nothing and for UI components.
4. **Leave inline comments alone** unless they describe the WHAT or the change history; then
   remove them or rewrite them as a WHY.
5. **Do not change code** while documenting. If the code looks wrong, report it instead.
6. **Check:** `node scripts/check-docs.mjs` (catches `@returns` and em dashes), plus the linter
   when the repo has it (`eslint` with `eslint-plugin-jsdoc`, `ruff check --select D`).

## Examples

Before:

```js
// get user total
export const total = (u, opts) => { ... }
```

After:

```js
/**
 * Returns the user's total spend in the account currency.
 *
 * @param {Object} u - The user, with their orders loaded.
 * @param {Object} [opts] - The options.
 * @param {boolean} [opts.includeRefunds=false] - Whether refunded orders count.
 * @return {number} The total, rounded to two decimals.
 */
export const total = (u, opts) => { ... }
```

Python before / after:

```python
def parse(raw, strict=True):
    # parses the payload
    ...
```

```python
def parse(raw: bytes, strict: bool = True) -> Payload:
    """Parses a webhook payload into a typed event.

    Args:
        raw: The request body as received.
        strict: Whether unknown fields raise instead of being dropped.

    Returns:
        The parsed event.

    Raises:
        ValueError: If the payload is not valid JSON or misses a required field.
    """
```

## Report

The files touched and the count of docblocks added and fixed, in one or two lines.
