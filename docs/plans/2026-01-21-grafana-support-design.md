# Grafana Support Design

Complete Grafana integration by adding `ltrim` function, field aliases, and prefix filtering.

## Background

Grafana appends internal fields to CloudWatch Logs Insights queries:

```
fields
    @timestamp,
    ltrim(@log) as __log__grafana_internal__,
    ltrim(@logStream) as __logstream__grafana_internal__
| fields @timestamp, @message
| sort @timestamp desc
| limit 20
```

The emulator currently fails on this query because it lacks function call and alias support.

## Scope

Minimal implementation to unblock Grafana:

- `ltrim` function only (no other functions)
- `as` alias syntax in `fields` command only
- Prefix filtering in DescribeLogGroups API

## Design

### Parser Changes

**New keyword:** `as`

**New AST node for function calls:**

```typescript
interface FunctionCall {
    type: 'function'
    name: string
    args: Expression[]
}
```

**New type for aliased fields:**

```typescript
interface AliasedField {
    expression: Expression  // FieldRef or FunctionCall
    alias: string | null
}
```

**Modified FieldsCommand:**

```typescript
interface FieldsCommand {
    type: 'fields'
    fields: AliasedField[]  // was: string[]
}
```

### Parsing Logic

**Function calls:** When parsing fields, if an identifier is followed by `(`, parse as function call. Consume arguments until `)`.

**Aliases:** After parsing expression, if next token is `as`, consume it and the following identifier as the alias.

### SQL Generation

**ltrim mapping:** SQLite has built-in `ltrim()`, so map directly:

```typescript
case 'function':
    if (expr.name === 'ltrim') {
        return `ltrim(${expressionToSQL(expr.args[0])})`
    }
```

**Default alias rules:**

| Expression | Default Alias |
|------------|---------------|
| `@timestamp` | `@timestamp` |
| `userId` | `userId` |
| `ltrim(@log)` | `expr1` |
| `ltrim(@logStream)` | `expr2` |

Unaliased function calls generate `expr1`, `expr2`, etc. to match CloudWatch behavior.

**JSON fields in functions:** The existing JSON extraction logic returns NULL for non-JSON messages. `ltrim(NULL)` returns NULL in SQLite, so no special handling needed.

### DescribeLogGroups Prefix Filtering

Add WHERE clause when `logGroupNamePrefix` is provided:

```typescript
if (req.logGroupNamePrefix) {
    sql += " WHERE log_group LIKE ?"
    params.push(`${req.logGroupNamePrefix}%`)
}
```

## Files Changed

| File | Change |
|------|--------|
| `parser.ts` | Add FunctionCall node, AliasedField type, parsing logic, SQL generation |
| `index.ts` | Add prefix filtering to DescribeLogGroups |
| `parser.test.ts` | Add tests for functions, aliases, SQL generation |

## Test Cases

**Parser tests:**
- `ltrim(@log)` parses to FunctionCall
- `@timestamp as ts` parses to AliasedField with alias
- `ltrim(@log) as foo` parses correctly
- Mixed fields: `@timestamp, ltrim(@log) as x, userId`

**SQL generation tests:**
- `ltrim(@log)` generates `ltrim(log_group) AS "expr1"`
- `ltrim(@log) as foo` generates `ltrim(log_group) AS "foo"`
- JSON field: `ltrim(userId)` wraps the CASE expression

**Integration test:**
- Full Grafana query pattern executes without error

**DescribeLogGroups tests:**
- No prefix returns all groups
- With prefix returns only matching groups

## Not Included

- Other CloudWatch functions (concat, strlen, toupper, etc.)
- Aliases in filter expressions
- Nested function calls
