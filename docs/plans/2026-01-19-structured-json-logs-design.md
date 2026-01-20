# Structured JSON Logs Support

## Overview

Enable querying JSON fields in log messages using bare field names, matching CloudWatch Insights behavior.

## Scope

**Included:**
- Bare field names reference JSON properties: `filter userId = "123"`
- Nested fields via dot notation: `filter user.profile.name = "John"`
- JSON fields work in both `fields` and `filter` commands
- Non-JSON messages or missing fields are silently excluded from matches

**Deferred:**
- Array querying (e.g., `"error" in tags`)
- Aggregations on JSON fields (e.g., `stats avg(duration)`)

## Query Syntax

### Field References

| Syntax | Meaning |
|--------|---------|
| `@message` | Built-in field (raw log message) |
| `@timestamp` | Built-in field (log timestamp) |
| `userId` | JSON field at `$.userId` |
| `user.profile.name` | Nested JSON field at `$.user.profile.name` |

### Examples

```
fields userId, action, @timestamp
filter userId = "123"
filter user.profile.name = "John" and action = "login"
fields userId, action | filter userId != "guest" | sort @timestamp desc
```

## Parser Changes

### Token Handling

The parser already distinguishes:
- `@message`, `@timestamp` → FIELD token
- `userId`, `user.profile.name` → IDENTIFIER token

IDENTIFIER tokens in field position become JSON field references.

### AST Changes

Update `FieldRef` to distinguish field types:

```typescript
interface FieldRef {
    type: 'field'
    name: string
    isJsonField: boolean  // true for bare names, false for @-prefixed
}
```

## SQL Generation

### Field Mapping

Update `mapField` function:

| Input | Output |
|-------|--------|
| `@message` | `message` |
| `@timestamp` | `timestamp` |
| `userId` | `json_extract(message, '$.userId')` |
| `user.profile.name` | `json_extract(message, '$.user.profile.name')` |

### NULL Handling

SQLite's `json_extract` returns NULL when:
- The message is not valid JSON
- The field path does not exist

For filter expressions, wrap comparisons to exclude NULL results:

```sql
-- filter userId = "123" becomes:
json_extract(message, '$.userId') = '123'
AND json_extract(message, '$.userId') IS NOT NULL
```

### SELECT Clause

JSON fields use full path as alias (matches CloudWatch behavior):

```sql
SELECT json_extract(message, '$.user.profile.name') AS "user.profile.name"
FROM logs
WHERE ...
```

## Edge Cases

### Non-JSON Messages

Plain text logs are silently excluded when filtering on JSON fields. `json_extract` returns NULL for invalid JSON, and NULL comparisons fail.

### Mixed Log Types

Queries return only logs that match. A query like `filter userId = "123"` returns:
- JSON logs with `userId: "123"` ✓
- JSON logs without `userId` field ✗ (excluded)
- Plain text logs ✗ (excluded)

### Field Name Conflicts

The `@` prefix disambiguates built-in fields from JSON fields:
- `filter message = "foo"` → JSON field `$.message`
- `filter @message = "foo"` → raw log message column

### Type Handling

SQLite's `json_extract` preserves JSON types:
- `{"count": 42}` → numeric comparisons work: `filter count > 10`
- `{"count": "42"}` → string comparison rules apply

## Files to Modify

1. **parser.ts**
   - Update `FieldRef` interface
   - Modify `mapField` for JSON field handling
   - Update `expressionToSQL` for NULL handling in comparisons

2. **test.sh** or new test file
   - Add JSON field query test cases

## Test Cases

| Query | Log Message | Expected |
|-------|-------------|----------|
| `fields userId` | `{"userId": "123"}` | Returns `userId: "123"` |
| `filter userId = "123"` | `{"userId": "123"}` | Matches |
| `filter userId = "123"` | `{"userId": "456"}` | No match |
| `filter userId = "123"` | `plain text` | No match (excluded) |
| `filter userId = "123"` | `{"action": "login"}` | No match (field missing) |
| `filter user.name = "John"` | `{"user": {"name": "John"}}` | Matches |
| `fields user.name` | `{"user": {"name": "John"}}` | Returns `user.name: "John"` |

## Implementation Order

1. Add test cases for JSON field queries
2. Update `mapField` function to handle JSON fields
3. Update `expressionToSQL` for NULL handling
4. Update SELECT clause generation for JSON field aliases
5. Verify all tests pass
