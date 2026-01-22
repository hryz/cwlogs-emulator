# Grafana Support Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enable Grafana to query the CloudWatch Logs emulator by supporting `ltrim()` function, `as` aliases, and DescribeLogGroups prefix filtering.

**Architecture:** Extend the parser with new AST nodes (FunctionCall, AliasedField), update FieldsCommand to use AliasedField[], add SQL generation for ltrim(), and add WHERE clause to DescribeLogGroups handler.

**Tech Stack:** TypeScript, Bun, SQLite

---

## Task 0: Fix Integration Tests (Prerequisite)

**Files:**
- Modify: `test.sh`

**Background:**
The Bun server was updated to run on port 3001 (to avoid clash with Grafana's port 3000), but the integration tests still use port 3000. Additionally, Grafana passes epoch timestamps in seconds, not milliseconds, so tests should align with this convention.

**Step 1: Update endpoint port**

In `test.sh:5`, change:

```bash
ENDPOINT="http://localhost:3000"
```

to:

```bash
ENDPOINT="http://localhost:3001"
```

**Step 2: Convert all timestamps from milliseconds to seconds**

Replace all timestamp values throughout the file. The conversions are:

| Milliseconds | Seconds |
|--------------|---------|
| 1587488530000 | 1587488530 |
| 1587488531000 | 1587488531 |
| 1587488532000 | 1587488532 |
| 1587488533000 | 1587488533 |
| 1587488534000 | 1587488534 |
| 1587488535000 | 1587488535 |
| 1587488536000 | 1587488536 |
| 1587488537000 | 1587488537 |
| 1587488538000 | 1587488538 |
| 1587488540000 | 1587488540 |

Lines to update:
- Lines 31-33: `put-log-events` timestamps for stream-1
- Lines 41-42: `put-log-events` timestamps for stream-2
- Lines 54-55: `start-query` time range
- Lines 73: filter equality check
- Lines 74: filter greater than check
- Lines 76: filter IN array
- Lines 79: filter AND condition
- Lines 94-95: `start-query` time range (second helper function)
- Lines 118-120: JSON log event timestamps
- Lines 137-138: malformed query test time range
- Lines 158-159: stop query test time range

**Step 3: Verify the integration tests work**

Start server: `bun run index.ts`
Run tests: `bash test.sh`
Expected: All tests pass with new port and timestamp format

**Step 4: Commit the fix**

```bash
git add test.sh
git commit -m "fix: update integration tests for port 3001 and epoch seconds"
```

---

## Task 1: Add `as` Keyword to Tokenizer

**Files:**
- Modify: `parser.ts:107` (KEYWORDS set)
- Test: `parser.test.ts`

**Step 1: Write the failing test**

Add to `parser.test.ts`:

```typescript
describe("Field aliases", () => {
  test("parses field with alias", () => {
    const result = parseQuery("fields @timestamp as ts");
    expect(result.selectFields).toEqual([{ expression: "@timestamp", alias: "ts" }]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `bun test --filter "parses field with alias"`
Expected: FAIL - selectFields structure doesn't match

**Step 3: Add 'as' to KEYWORDS**

In `parser.ts:107`, change:

```typescript
const KEYWORDS = new Set(['fields', 'filter', 'sort', 'limit', 'asc', 'desc', 'and', 'or', 'not', 'like', 'in'])
```

to:

```typescript
const KEYWORDS = new Set(['fields', 'filter', 'sort', 'limit', 'asc', 'desc', 'and', 'or', 'not', 'like', 'in', 'as'])
```

**Step 4: Run test - still fails**

Run: `bun test --filter "parses field with alias"`
Expected: Still FAIL - we haven't changed the AST yet

**Step 5: Commit keyword change**

```bash
git add parser.ts
git commit -m "feat: add 'as' keyword to tokenizer"
```

---

## Task 2: Add FunctionCall and AliasedField AST Types

**Files:**
- Modify: `parser.ts:33-54` (AST types section)

**Step 1: Add FunctionCall interface**

After `ArrayLiteral` interface (~line 101), add:

```typescript
interface FunctionCall {
    type: 'function'
    name: string
    args: Expression[]
}
```

**Step 2: Update Expression union type**

Change line 56-63:

```typescript
type Expression =
    | BinaryExpression
    | UnaryExpression
    | FieldRef
    | StringLiteral
    | NumberLiteral
    | RegexLiteral
    | ArrayLiteral
```

to:

```typescript
type Expression =
    | BinaryExpression
    | UnaryExpression
    | FieldRef
    | StringLiteral
    | NumberLiteral
    | RegexLiteral
    | ArrayLiteral
    | FunctionCall
```

**Step 3: Add AliasedField interface**

After FunctionCall interface, add:

```typescript
interface AliasedField {
    expression: Expression
    alias: string | null
}
```

**Step 4: Update FieldsCommand**

Change:

```typescript
interface FieldsCommand {
    type: 'fields'
    fields: string[]
}
```

to:

```typescript
interface FieldsCommand {
    type: 'fields'
    fields: AliasedField[]
}
```

**Step 5: Update ParsedQuery interface**

Change `selectFields: string[]` to `selectFields: AliasedField[]` in ParsedQuery interface (~line 681-687):

```typescript
export interface ParsedQuery {
    selectFields: AliasedField[]
    whereClause: string
    orderBy: string | null
    orderDirection: 'ASC' | 'DESC'
    limit: number | null
}
```

**Step 6: Run tests - expect compilation/runtime errors**

Run: `bun test`
Expected: Errors due to type mismatches (this is expected)

**Step 7: Commit AST changes**

```bash
git add parser.ts
git commit -m "feat: add FunctionCall and AliasedField AST types"
```

---

## Task 3: Update parseFields() to Return AliasedField[]

**Files:**
- Modify: `parser.ts:336-351` (parseFields method)
- Test: `parser.test.ts`

**Step 1: Rewrite parseFields method**

Replace the parseFields method:

```typescript
private parseFields(): FieldsCommand {
    this.consume('KEYWORD') // 'fields'
    const fields: AliasedField[] = []

    while (this.peek() && this.peek()!.type !== 'PIPE') {
        const token = this.peek()

        if (token?.type === 'COMMA') {
            this.consume('COMMA')
            continue
        }

        if (token?.type === 'FIELD' || token?.type === 'IDENTIFIER') {
            let expression: Expression
            const name = this.consume().value

            // Check if this is a function call
            if (this.peek()?.type === 'LPAREN') {
                this.consume('LPAREN')
                const args: Expression[] = []

                // Parse arguments
                while (this.peek() && this.peek()!.type !== 'RPAREN') {
                    const argToken = this.peek()
                    if (argToken?.type === 'FIELD' || argToken?.type === 'IDENTIFIER') {
                        args.push({ type: 'field', name: this.consume().value })
                    } else if (argToken?.type === 'COMMA') {
                        this.consume('COMMA')
                    } else {
                        break
                    }
                }

                this.consume('RPAREN')
                expression = { type: 'function', name, args }
            } else {
                expression = { type: 'field', name }
            }

            // Check for alias
            let alias: string | null = null
            if (this.peek()?.type === 'KEYWORD' && this.peek()!.value === 'as') {
                this.consume('KEYWORD') // 'as'
                const aliasToken = this.peek()
                if (aliasToken?.type === 'IDENTIFIER' || aliasToken?.type === 'FIELD') {
                    alias = this.consume().value
                }
            }

            fields.push({ expression, alias })
        } else {
            break
        }
    }

    return { type: 'fields', fields }
}
```

**Step 2: Run tests - expect failures**

Run: `bun test`
Expected: Failures due to parseQuery still expecting string[]

**Step 3: Commit parseFields changes**

```bash
git add parser.ts
git commit -m "feat: update parseFields to return AliasedField[]"
```

---

## Task 4: Update parseQuery() and toSQL() for New Structure

**Files:**
- Modify: `parser.ts:689-750` (parseQuery and toSQL functions)

**Step 1: Update parseQuery function**

Change the selectFields handling in parseQuery (~line 694):

```typescript
export function parseQuery(queryString: string): ParsedQuery {
    const tokens = tokenize(queryString)
    const parser = new Parser(tokens)
    const commands = parser.parse()

    // Default fields with new structure
    let selectFields: AliasedField[] = [
        { expression: { type: 'field', name: '@message' }, alias: null },
        { expression: { type: 'field', name: '@timestamp' }, alias: null }
    ]
    let whereConditions: string[] = []
    let orderBy: string | null = null
    let orderDirection: 'ASC' | 'DESC' = 'ASC'
    let limit: number | null = null

    for (const cmd of commands) {
        switch (cmd.type) {
            case 'fields':
                selectFields = cmd.fields
                break
            case 'filter':
                whereConditions.push(expressionToSQL(cmd.expression))
                break
            case 'sort':
                orderBy = mapField(cmd.field)
                orderDirection = cmd.direction.toUpperCase() as 'ASC' | 'DESC'
                break
            case 'limit':
                limit = cmd.count
                break
        }
    }

    return {
        selectFields,
        whereClause: whereConditions.length > 0 ? whereConditions.join(' AND ') : '',
        orderBy,
        orderDirection,
        limit,
    }
}
```

**Step 2: Add helper function for default alias**

Add before toSQL function:

```typescript
function getDefaultAlias(expr: Expression, exprIndex: number): string {
    if (expr.type === 'field') {
        return expr.name
    }
    // Function calls get expr1, expr2, etc.
    return `expr${exprIndex + 1}`
}

function expressionToSelectSQL(expr: Expression): string {
    if (expr.type === 'field') {
        return mapField(expr.name)
    }
    if (expr.type === 'function') {
        if (expr.name === 'ltrim') {
            const arg = expr.args[0]
            if (arg?.type === 'field') {
                return `ltrim(${mapField(arg.name)})`
            }
        }
        throw new Error(`Unknown function: ${expr.name}`)
    }
    throw new Error(`Cannot use ${expr.type} in SELECT`)
}
```

**Step 3: Update toSQL function**

Replace the toSQL function:

```typescript
export function toSQL(queryString: string, ctx: QueryContext): string {
    const parsed = parseQuery(queryString)

    // Build SELECT clause - track function expression index for default aliases
    let funcExprIndex = 0
    const selectCols = parsed.selectFields.map(f => {
        const col = expressionToSelectSQL(f.expression)
        let alias: string
        if (f.alias) {
            alias = f.alias
        } else if (f.expression.type === 'function') {
            alias = `expr${++funcExprIndex}`
        } else if (f.expression.type === 'field') {
            alias = f.expression.name
        } else {
            alias = `expr${++funcExprIndex}`
        }
        return `${col} AS "${alias}"`
    }).join(', ')

    // Build WHERE clause
    let where = `log_group = '${ctx.logGroup}' AND timestamp BETWEEN ${ctx.startTime} AND ${ctx.endTime}`
    if (parsed.whereClause) {
        where += ` AND (${parsed.whereClause})`
    }

    // Build ORDER BY clause
    let orderBy = parsed.orderBy
        ? `ORDER BY ${parsed.orderBy} ${parsed.orderDirection}`
        : 'ORDER BY timestamp ASC'

    // Build LIMIT clause
    let limitClause = parsed.limit ? `LIMIT ${parsed.limit}` : ''

    return `SELECT ${selectCols} FROM logs WHERE ${where} ${orderBy} ${limitClause}`.trim()
}
```

**Step 4: Run tests - some should pass now**

Run: `bun test`
Expected: Some tests fail due to changed structure

**Step 5: Commit toSQL changes**

```bash
git add parser.ts
git commit -m "feat: update parseQuery and toSQL for AliasedField structure"
```

---

## Task 5: Update executeQuery() for New Structure

**Files:**
- Modify: `parser.ts:753-778` (executeQuery function)

**Step 1: Update executeQuery function**

Replace the executeQuery function:

```typescript
export function executeQuery(
    queryString: string,
    ctx: QueryContext,
    db: { query: (sql: string) => { all: (...args: any[]) => any[] } }
): { field: string; value: string }[][] {
    const parsed = parseQuery(queryString)
    const sql = toSQL(queryString, ctx)

    const rows = db.query(sql).all() as Record<string, any>[]

    // Build alias list matching SELECT order
    let funcExprIndex = 0
    const aliases = parsed.selectFields.map(f => {
        if (f.alias) return f.alias
        if (f.expression.type === 'function') return `expr${++funcExprIndex}`
        if (f.expression.type === 'field') return f.expression.name
        return `expr${++funcExprIndex}`
    })

    return rows.map(row => {
        const result: { field: string; value: string }[] = []

        for (const alias of aliases) {
            const value = row[alias]
            if (value !== undefined && value !== null) {
                result.push({ field: alias, value: String(value) })
            }
        }

        // Always include @ptr
        result.push({ field: '@ptr', value: Bun.randomUUIDv7() })

        return result
    })
}
```

**Step 2: Run tests**

Run: `bun test`
Expected: Tests still failing due to test assertions

**Step 3: Commit executeQuery changes**

```bash
git add parser.ts
git commit -m "feat: update executeQuery for AliasedField structure"
```

---

## Task 6: Update Existing Tests for New Structure

**Files:**
- Modify: `parser.test.ts`

**Step 1: Update test assertions**

Replace all tests in `parser.test.ts`:

```typescript
import { test, expect, describe } from "bun:test";
import { parseQuery, toSQL } from "./parser";

describe("parseQuery", () => {
  test("parses fields command with @-prefixed fields", () => {
    const result = parseQuery("fields @message, @timestamp");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@message' }, alias: null },
      { expression: { type: 'field', name: '@timestamp' }, alias: null }
    ]);
  });

  test("parses filter with like operator", () => {
    const result = parseQuery('fields @message | filter @message like "error"');
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@message' }, alias: null }
    ]);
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

describe("JSON fields", () => {
  test("parses bare field name as JSON field", () => {
    const result = parseQuery("fields userId, action");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: 'userId' }, alias: null },
      { expression: { type: 'field', name: 'action' }, alias: null }
    ]);
  });

  test("generates SQL with json_extract for JSON fields", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields userId", ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.userId') END");
    expect(sql).toContain('AS "userId"');
  });

  test("generates SQL with NULL handling for JSON field filter", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields @message | filter userId = "123"', ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.userId') END = '123'");
    expect(sql).toContain("IS NOT NULL");
  });

  test("generates SQL for JSON field comparison operators", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields @message | filter count > 10", ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.count') END > 10");
    expect(sql).toContain("IS NOT NULL");
  });

  test("parses nested JSON field with dot notation", () => {
    const result = parseQuery("fields user.profile.name");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: 'user.profile.name' }, alias: null }
    ]);
  });

  test("generates SQL with nested json_extract path", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields user.profile.name", ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.user.profile.name') END");
    expect(sql).toContain('AS "user.profile.name"');
  });

  test("filters on nested JSON field", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields @message | filter user.id = "123"', ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.user.id') END = '123'");
  });
});

describe("executeQuery with mixed logs", () => {
  test("documents expected SQL behavior for mixed log types", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields userId | filter userId = "123"', ctx);
    expect(sql).toContain("IS NOT NULL");
    expect(sql).toContain("json_extract(message, '$.userId')");
  });
});

describe("Field aliases", () => {
  test("parses field with alias", () => {
    const result = parseQuery("fields @timestamp as ts");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@timestamp' }, alias: 'ts' }
    ]);
  });

  test("parses multiple fields with mixed aliases", () => {
    const result = parseQuery("fields @timestamp as ts, @message, userId as uid");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@timestamp' }, alias: 'ts' },
      { expression: { type: 'field', name: '@message' }, alias: null },
      { expression: { type: 'field', name: 'userId' }, alias: 'uid' }
    ]);
  });

  test("generates SQL with alias", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields @timestamp as ts", ctx);
    expect(sql).toContain('timestamp AS "ts"');
  });
});

describe("Function calls", () => {
  test("parses ltrim function", () => {
    const result = parseQuery("fields ltrim(@log)");
    expect(result.selectFields).toEqual([
      {
        expression: {
          type: 'function',
          name: 'ltrim',
          args: [{ type: 'field', name: '@log' }]
        },
        alias: null
      }
    ]);
  });

  test("parses ltrim with alias", () => {
    const result = parseQuery("fields ltrim(@log) as log_name");
    expect(result.selectFields).toEqual([
      {
        expression: {
          type: 'function',
          name: 'ltrim',
          args: [{ type: 'field', name: '@log' }]
        },
        alias: 'log_name'
      }
    ]);
  });

  test("generates SQL for ltrim", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields ltrim(@log)", ctx);
    expect(sql).toContain('ltrim(log_group) AS "expr1"');
  });

  test("generates SQL for ltrim with alias", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields ltrim(@log) as log_name", ctx);
    expect(sql).toContain('ltrim(log_group) AS "log_name"');
  });

  test("generates expr1, expr2 for multiple unaliased functions", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields ltrim(@log), ltrim(@logStream)", ctx);
    expect(sql).toContain('ltrim(log_group) AS "expr1"');
    expect(sql).toContain('ltrim(log_stream) AS "expr2"');
  });
});

describe("Grafana query pattern", () => {
  test("parses full Grafana query", () => {
    const query = `fields @timestamp, ltrim(@log) as __log__grafana_internal__, ltrim(@logStream) as __logstream__grafana_internal__`;
    const result = parseQuery(query);

    expect(result.selectFields.length).toBe(3);
    expect(result.selectFields[0]).toEqual({
      expression: { type: 'field', name: '@timestamp' },
      alias: null
    });
    expect(result.selectFields[1]).toEqual({
      expression: { type: 'function', name: 'ltrim', args: [{ type: 'field', name: '@log' }] },
      alias: '__log__grafana_internal__'
    });
    expect(result.selectFields[2]).toEqual({
      expression: { type: 'function', name: 'ltrim', args: [{ type: 'field', name: '@logStream' }] },
      alias: '__logstream__grafana_internal__'
    });
  });

  test("generates correct SQL for Grafana query", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const query = `fields @timestamp, ltrim(@log) as __log__grafana_internal__, ltrim(@logStream) as __logstream__grafana_internal__ | sort @timestamp desc | limit 20`;
    const sql = toSQL(query, ctx);

    expect(sql).toContain('timestamp AS "@timestamp"');
    expect(sql).toContain('ltrim(log_group) AS "__log__grafana_internal__"');
    expect(sql).toContain('ltrim(log_stream) AS "__logstream__grafana_internal__"');
    expect(sql).toContain('ORDER BY timestamp DESC');
    expect(sql).toContain('LIMIT 20');
  });
});
```

**Step 2: Run tests**

Run: `bun test`
Expected: All tests pass

**Step 3: Commit test updates**

```bash
git add parser.test.ts
git commit -m "test: update tests for AliasedField structure and add function/alias tests"
```

---

## Task 7: Add DescribeLogGroups Prefix Filtering

**Files:**
- Modify: `index.ts:149-159` (describeLogGroupsHeader handler)
- Test: Manual test with curl

**Step 1: Update the handler**

Replace the describeLogGroupsHeader handler:

```typescript
[describeLogGroupsHeader]: (req: DescribeLogGroupsRequest): DescribeLogGroupsResponse => {
    let sql = "SELECT log_group FROM logs"
    const params: any[] = []

    if (req.logGroupNamePrefix) {
        sql += " WHERE log_group LIKE ?"
        params.push(`${req.logGroupNamePrefix}%`)
    }

    sql += " GROUP BY log_group ORDER BY log_group ASC"

    const stmt = db.prepare(sql)
    const groups = stmt.all(...params) as LogGroup[]

    return {
        logGroups: groups?.map(g => ({
            logGroupName: g.log_group,
            logGroupArn: `arn:aws:logs:us-east-1:123456789012:log-group:${g.log_group}`,
            arn: `arn:aws:logs:us-east-1:123456789012:log-group:${g.log_group}`,
        })) ?? [],
    }
},
```

**Step 2: Run existing tests**

Run: `bun test`
Expected: All tests still pass

**Step 3: Commit the change**

```bash
git add index.ts
git commit -m "feat: add prefix filtering to DescribeLogGroups API"
```

---

## Task 8: Final Integration Test

**Step 1: Start the server**

Run: `bun run index.ts`

**Step 2: Test with Grafana-style query (in another terminal)**

```bash
# First, add some test logs (using seconds-based timestamps)
curl -X POST http://localhost:3001/ \
  -H "Content-Type: application/json" \
  -H "x-amz-target: Logs_20140328.PutLogEvents" \
  -d '{"logGroupName":"test-logs","logStreamName":"stream1","logEvents":[{"timestamp":1700000000,"message":"test message"}]}'

# Start a query with Grafana pattern
QUERY_ID=$(curl -s -X POST http://localhost:3001/ \
  -H "Content-Type: application/json" \
  -H "x-amz-target: Logs_20140328.StartQuery" \
  -d '{"logGroupName":"test-logs","startTime":1600000000,"endTime":1800000000,"queryString":"fields @timestamp, ltrim(@log) as __log__grafana_internal__, ltrim(@logStream) as __logstream__grafana_internal__ | sort @timestamp desc | limit 20"}' | grep -o '"queryId":"[^"]*"' | cut -d'"' -f4)

# Wait and get results
sleep 1
curl -s -X POST http://localhost:3001/ \
  -H "Content-Type: application/json" \
  -H "x-amz-target: Logs_20140328.GetQueryResults" \
  -d "{\"queryId\":\"$QUERY_ID\"}"
```

Expected: Results with `@timestamp`, `__log__grafana_internal__`, and `__logstream__grafana_internal__` fields

**Step 3: Test DescribeLogGroups with prefix**

```bash
curl -s -X POST http://localhost:3001/ \
  -H "Content-Type: application/json" \
  -H "x-amz-target: Logs_20140328.DescribeLogGroups" \
  -d '{"logGroupNamePrefix":"test"}'
```

Expected: Only log groups starting with "test"

**Step 4: Run full integration test suite**

```bash
bash test.sh
```

Expected: All tests pass

**Step 5: Stop server and commit**

```bash
git add -A
git commit -m "chore: integration tested Grafana support"
```

---

## Summary

After completing all tasks:

0. Integration tests fixed for port 3001 and epoch seconds
1. Parser supports `ltrim()` function calls
2. Parser supports `as` aliases for fields and functions
3. Unaliased functions generate `expr1`, `expr2`, etc.
4. DescribeLogGroups filters by prefix
5. All tests pass
6. Grafana query pattern works end-to-end
