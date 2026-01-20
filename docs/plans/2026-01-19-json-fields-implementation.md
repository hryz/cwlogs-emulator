# Structured JSON Logs Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enable querying JSON fields in log messages using bare field names, matching CloudWatch Insights behavior.

**Architecture:** Extend the existing parser to treat IDENTIFIER tokens as JSON field references. Use SQLite's `json_extract` function to extract values from JSON log messages. Handle NULL results to silently exclude non-matching rows.

**Tech Stack:** TypeScript, Bun, SQLite (json_extract), bun:test

---

## Task 1: Create Unit Test File with Baseline Tests

**Files:**
- Create: `parser.test.ts`

**Step 1: Create test file with baseline tests for existing functionality**

```typescript
import { test, expect, describe } from "bun:test";
import { parseQuery, toSQL } from "./parser";

describe("parseQuery", () => {
  test("parses fields command with @-prefixed fields", () => {
    const result = parseQuery("fields @message, @timestamp");
    expect(result.selectFields).toEqual(["@message", "@timestamp"]);
  });

  test("parses filter with like operator", () => {
    const result = parseQuery('fields @message | filter @message like "error"');
    expect(result.selectFields).toEqual(["@message"]);
    expect(result.whereClause).toContain("LIKE");
  });

  test("parses sort command", () => {
    const result = parseQuery("fields @message | sort @timestamp desc");
    expect(result.orderBy).toBe("timestamp");
    expect(result.orderDirection).toBe("DESC");
  });

  test("parses limit command", () => {
    const result = parseQuery("fields @message | limit 10");
    expect(result.limit).toBe(10);
  });
});

describe("toSQL", () => {
  const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };

  test("generates SQL for simple fields query", () => {
    const sql = toSQL("fields @message", ctx);
    expect(sql).toContain("SELECT");
    expect(sql).toContain('message AS "@message"');
    expect(sql).toContain("FROM logs");
    expect(sql).toContain("log_group = 'test-group'");
  });
});
```

**Step 2: Run tests to verify baseline passes**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: All tests PASS

**Step 3: Commit baseline tests**

```bash
git add parser.test.ts
git commit -m "test: add baseline unit tests for parser"
```

---

## Task 2: Add Failing Test for JSON Field in Fields Command

**Files:**
- Modify: `parser.test.ts`

**Step 1: Add test for JSON field extraction**

Add to `parser.test.ts`:

```typescript
describe("JSON fields", () => {
  test("parses bare field name as JSON field", () => {
    const result = parseQuery("fields userId, action");
    expect(result.selectFields).toEqual(["userId", "action"]);
  });

  test("generates SQL with json_extract for JSON fields", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields userId", ctx);
    expect(sql).toContain("json_extract(message, '$.userId')");
    expect(sql).toContain('AS "userId"');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: FAIL - the SQL generation may not handle bare fields correctly yet

**Step 3: Commit failing test**

```bash
git add parser.test.ts
git commit -m "test: add failing test for JSON field in fields command"
```

---

## Task 3: Implement JSON Field Support in mapField

**Files:**
- Modify: `parser.ts:529-552`

**Step 1: Update mapField function**

Replace the `mapField` function in `parser.ts`:

```typescript
function mapField(field: string, validate = false): string {
    // Map CW built-in fields to SQLite columns
    switch (field) {
        case '@message':
            return 'message'
        case '@timestamp':
            return 'timestamp'
        case '@log':
            return 'log_group'
        case '@logStream':
            return 'log_stream'
        case '@ptr':
            return 'id'
        default:
            // Handle @-prefixed fields (built-in)
            if (field.startsWith('@')) {
                if (validate && !KNOWN_FIELDS.has(field)) {
                    throw new InvalidFieldError(field)
                }
                return field.slice(1)
            }
            // Bare field names are JSON fields - use json_extract
            return `json_extract(message, '$.${field}')`
    }
}
```

**Step 2: Run tests to verify they pass**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: All tests PASS

**Step 3: Commit implementation**

```bash
git add parser.ts
git commit -m "feat: support JSON fields in fields command via json_extract"
```

---

## Task 4: Add Failing Test for JSON Field in Filter Command

**Files:**
- Modify: `parser.test.ts`

**Step 1: Add test for JSON field filtering with NULL handling**

Add to the "JSON fields" describe block in `parser.test.ts`:

```typescript
  test("generates SQL with NULL handling for JSON field filter", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields @message | filter userId = "123"', ctx);
    expect(sql).toContain("json_extract(message, '$.userId') = '123'");
    expect(sql).toContain("json_extract(message, '$.userId') IS NOT NULL");
  });

  test("generates SQL for JSON field comparison operators", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields @message | filter count > 10", ctx);
    expect(sql).toContain("json_extract(message, '$.count') > 10");
    expect(sql).toContain("IS NOT NULL");
  });
```

**Step 2: Run test to verify it fails**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: FAIL - NULL handling not implemented yet

**Step 3: Commit failing test**

```bash
git add parser.test.ts
git commit -m "test: add failing tests for JSON field NULL handling in filters"
```

---

## Task 5: Implement NULL Handling for JSON Field Comparisons

**Files:**
- Modify: `parser.ts:555-640`

**Step 1: Create helper to check if expression contains JSON fields**

Add before `expressionToSQL` function in `parser.ts`:

```typescript
function containsJsonField(expr: Expression): boolean {
    switch (expr.type) {
        case 'field':
            return !expr.name.startsWith('@')
        case 'binary':
            return containsJsonField(expr.left) || containsJsonField(expr.right)
        case 'unary':
            return containsJsonField(expr.operand)
        default:
            return false
    }
}

function getJsonFields(expr: Expression): string[] {
    const fields: string[] = []
    function collect(e: Expression) {
        switch (e.type) {
            case 'field':
                if (!e.name.startsWith('@')) fields.push(e.name)
                break
            case 'binary':
                collect(e.left)
                collect(e.right)
                break
            case 'unary':
                collect(e.operand)
                break
        }
    }
    collect(expr)
    return fields
}
```

**Step 2: Update expressionToSQL to wrap with NULL check for comparisons**

Modify the binary expression handling in `expressionToSQL`. After generating the comparison SQL, wrap it with NULL checks for JSON fields. Update the comparison operators section:

```typescript
            case '=':
            case '!=':
            case '<':
            case '>':
            case '<=':
            case '>=': {
                const baseExpr = `${left} ${expr.operator === '=' ? '=' : expr.operator} ${right}`
                // Add NULL checks for JSON fields
                const jsonFields = getJsonFields(expr)
                if (jsonFields.length > 0) {
                    const nullChecks = jsonFields
                        .map(f => `json_extract(message, '$.${f}') IS NOT NULL`)
                        .join(' AND ')
                    return `(${baseExpr} AND ${nullChecks})`
                }
                return baseExpr
            }
```

**Step 3: Run tests to verify they pass**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: All tests PASS

**Step 4: Commit implementation**

```bash
git add parser.ts
git commit -m "feat: add NULL handling for JSON field comparisons"
```

---

## Task 6: Add Failing Test for Nested JSON Fields

**Files:**
- Modify: `parser.test.ts`

**Step 1: Add test for nested JSON fields**

Add to the "JSON fields" describe block in `parser.test.ts`:

```typescript
  test("parses nested JSON field with dot notation", () => {
    const result = parseQuery("fields user.profile.name");
    expect(result.selectFields).toEqual(["user.profile.name"]);
  });

  test("generates SQL with nested json_extract path", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields user.profile.name", ctx);
    expect(sql).toContain("json_extract(message, '$.user.profile.name')");
    expect(sql).toContain('AS "user.profile.name"');
  });

  test("filters on nested JSON field", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields @message | filter user.id = "123"', ctx);
    expect(sql).toContain("json_extract(message, '$.user.id') = '123'");
  });
```

**Step 2: Run tests - should already pass**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: PASS - dot notation should already work since the tokenizer allows dots in identifiers and mapField handles the full path

**Step 3: Commit test**

```bash
git add parser.test.ts
git commit -m "test: add tests for nested JSON field support"
```

---

## Task 7: Add Integration Tests for JSON Fields

**Files:**
- Modify: `test.sh`

**Step 1: Add JSON log test cases to test.sh**

Add before the "=== ERROR HANDLING ===" section in `test.sh`:

```bash
echo ""
echo "=== JSON FIELD QUERIES ==="

echo "--- Putting JSON log events ---"
aws logs put-log-events \
  --log-group-name log-group-1 \
  --log-stream-name stream-1 \
  --endpoint-url $ENDPOINT \
  --log-events \
  'timestamp=1587488536000,message={"userId": "user1", "action": "login", "duration": 150}' \
  'timestamp=1587488537000,message={"userId": "user2", "action": "logout", "duration": 50}' \
  'timestamp=1587488538000,message={"userId": "user1", "action": "purchase", "user": {"profile": {"name": "John"}}}'

run_query "JSON field in fields" "fields userId, action"
run_query "Filter by JSON field" 'fields userId, action | filter userId = "user1"'
run_query "Filter by nested JSON field" 'fields @message | filter user.profile.name = "John"'
run_query "Mixed @ and JSON fields" "fields @message, userId, @timestamp | filter action = \"login\""
run_query "JSON field with comparison" "fields userId, duration | filter duration > 100"
```

**Step 2: Commit integration test updates**

```bash
git add test.sh
git commit -m "test: add integration tests for JSON field queries"
```

---

## Task 8: Add Test for Mixed JSON and Plain Text Logs

**Files:**
- Modify: `parser.test.ts`

**Step 1: Add test to verify mixed log behavior**

Add a new describe block to `parser.test.ts`:

```typescript
describe("executeQuery with mixed logs", () => {
  test("documents expected SQL behavior for mixed log types", () => {
    // This test documents the expected behavior:
    // - JSON logs with matching field: included
    // - JSON logs without field: excluded (NULL check fails)
    // - Plain text logs: excluded (json_extract returns NULL)

    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields userId | filter userId = "123"', ctx);

    // The NULL check ensures non-JSON logs are excluded
    expect(sql).toContain("IS NOT NULL");

    // The json_extract handles both JSON parsing and field extraction
    expect(sql).toContain("json_extract(message, '$.userId')");
  });
});
```

**Step 2: Run tests**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: PASS

**Step 3: Commit test**

```bash
git add parser.test.ts
git commit -m "test: document mixed log type behavior"
```

---

## Task 9: Update README Documentation

**Files:**
- Modify: `README.md`

**Step 1: Add JSON fields documentation**

Add a new section after "Built-in Fields:" in `README.md`:

```markdown
**JSON Fields:**
- Bare field names query JSON properties: `userId`, `action`
- Nested fields use dot notation: `user.profile.name`
- Non-JSON logs are silently excluded when filtering on JSON fields

**Example JSON Queries:**
```
fields userId, action, @timestamp
filter userId = "123"
filter user.profile.name = "John" and action = "login"
fields duration | filter duration > 100
```
```

**Step 2: Update limitations section**

Remove or update the "Multi-log-group queries" limitation if still applicable, and add note about arrays:

```markdown
**Not Supported:**
- Aggregation functions (`stats count()`, `sum()`, `avg()`, etc.)
- `parse` command for field extraction
- Multi-log-group queries (only single group per query)
- JSON array querying (e.g., `"error" in tags`)
- Authentication/authorization
```

**Step 3: Commit documentation**

```bash
git add README.md
git commit -m "docs: add JSON field query documentation"
```

---

## Task 10: Final Verification

**Step 1: Run all unit tests**

Run: `cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun test`

Expected: All tests PASS

**Step 2: Start server and run integration tests**

Terminal 1:
```bash
cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bun run index.ts
```

Terminal 2:
```bash
cd /Users/anton/Desktop/cwlogs/echo/.worktrees/json-fields && bash test.sh
```

Expected: All integration tests pass, JSON field queries return expected results

**Step 3: Final commit if any fixes needed**

```bash
git status
# If clean, proceed to merge preparation
```

---

## Summary

| Task | Description | Files |
|------|-------------|-------|
| 1 | Baseline unit tests | parser.test.ts (create) |
| 2 | Test: JSON field in fields | parser.test.ts |
| 3 | Impl: mapField for JSON | parser.ts |
| 4 | Test: JSON filter NULL handling | parser.test.ts |
| 5 | Impl: NULL handling | parser.ts |
| 6 | Test: nested JSON fields | parser.test.ts |
| 7 | Integration tests | test.sh |
| 8 | Test: mixed log behavior | parser.test.ts |
| 9 | Documentation | README.md |
| 10 | Final verification | - |
