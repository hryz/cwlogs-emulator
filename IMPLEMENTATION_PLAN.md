# CloudWatch Logs Insights Emulator - Implementation Plan

**Status: COMPLETED**

## Overview

This plan covers the implementation of two major features:
1. **Query Parser** - Translate CloudWatch Logs Insights syntax to SQLite SQL
2. **Query Lifecycle Emulation** - Simulate query status progression (Scheduled → Running → Complete)

## Current State

- Basic API structure in place with handlers for all CW Logs Insights endpoints
- SQLite storage for logs and queries
- Query execution ignores `queryString` - returns all logs matching time range

---

## 1. Query Parser Implementation

### Supported CW Insights Syntax

The parser will support the following subset of CloudWatch Logs Insights syntax:

```
fields @message, @timestamp, field1, field2
| filter @message like "error"
| filter field1 = "value" and field2 > 100
| filter @message =~ /regex.*/
| sort @timestamp desc
| limit 100
```

### 1.1 Pipeline Structure

CW Insights queries use a pipe (`|`) separated structure. Each command modifies the query:

| CW Command | SQLite Equivalent |
|------------|-------------------|
| `fields @message, @timestamp` | `SELECT` clause with field mapping |
| `filter <condition>` | `WHERE` clause conditions |
| `sort @timestamp desc` | `ORDER BY` clause |
| `limit 100` | `LIMIT` clause |

### 1.2 Field Mapping

Map CW built-in fields to SQLite columns:

| CW Field | SQLite Column | Notes |
|----------|---------------|-------|
| `@message` | `message` | Log message content |
| `@timestamp` | `timestamp` | Unix timestamp in milliseconds |
| `@logStream` | (not stored) | Not implemented in this version |
| `@log` | `log_group` | Log group name |

Custom fields will be extracted from JSON-formatted messages using SQLite's `json_extract()` function.

### 1.3 Filter Operators

| CW Operator | SQLite Equivalent |
|-------------|-------------------|
| `=` | `=` |
| `!=` | `!=` |
| `<`, `>`, `<=`, `>=` | Same |
| `like "pattern"` | `LIKE '%pattern%'` |
| `not like "pattern"` | `NOT LIKE '%pattern%'` |
| `=~ /regex/` | Custom regex via `REGEXP` (needs extension) or `LIKE` fallback |
| `in [a, b, c]` | `IN ('a', 'b', 'c')` |
| `and` | `AND` |
| `or` | `OR` |
| `not` | `NOT` |

### 1.4 Parser Architecture

```
QueryString → Tokenizer → AST → SQL Generator → SQLite Query
```

**Tokenizer**: Split query into tokens (keywords, operators, literals, field names)

**AST Nodes**:
- `FieldsCommand { fields: string[] }`
- `FilterCommand { expression: Expression }`
- `SortCommand { field: string, direction: 'asc' | 'desc' }`
- `LimitCommand { count: number }`

**Expression Nodes**:
- `BinaryExpr { left, operator, right }`
- `UnaryExpr { operator, operand }`
- `FieldRef { name: string }`
- `Literal { value: string | number }`
- `RegexLiteral { pattern: string }`

### 1.5 Implementation Steps

1. Create `parser.ts` module with:
   - `tokenize(query: string): Token[]` - Lexer
   - `parse(tokens: Token[]): Command[]` - Parser
   - `toSQL(commands: Command[], logGroup: string, startTime: number, endTime: number): string` - SQL Generator

2. Integrate parser into `getQueryResults` handler

---

## 2. Query Lifecycle Emulation

### 2.1 Query Status Flow

```
StartQuery → Scheduled → Running → Complete/Failed/Timeout
                ↓
            StopQuery → Cancelled
```

### 2.2 Latency Configuration

Add configuration for simulated latency:

```typescript
interface LatencyConfig {
  scheduledDurationMs: number;  // Time spent in "Scheduled" status (default: 100ms)
  runningDurationMs: number;    // Time spent in "Running" status (default: 200ms)
}
```

### 2.3 Status Determination Logic

When `GetQueryResults` is called:

```typescript
const elapsed = Date.now() - query.created_at;

if (elapsed < config.scheduledDurationMs) {
  return { status: "Scheduled", results: [] };
}

if (elapsed < config.scheduledDurationMs + config.runningDurationMs) {
  return { status: "Running", results: [] };
}

// Execute query and return results
return { status: "Complete", results: [...] };
```

### 2.4 Implementation Steps

1. Add `created_at` column to `queries` table
2. Add latency configuration (environment variables or hardcoded defaults)
3. Modify `GetQueryResults` handler to check elapsed time

---

## 3. Database Schema Changes

### Current Schema

```sql
CREATE TABLE logs (
  id        INTEGER PRIMARY KEY,
  log_group TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  message   TEXT NOT NULL
);

CREATE TABLE queries (
  id           TEXT PRIMARY KEY,
  log_group    TEXT NOT NULL,
  start_time   INTEGER NOT NULL,
  end_time     INTEGER NOT NULL,
  query_string TEXT NOT NULL,
  status       TEXT NOT NULL
);
```

### New Schema

```sql
CREATE TABLE logs (
  id        INTEGER PRIMARY KEY,
  log_group TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  message   TEXT NOT NULL
);

CREATE INDEX idx_logs ON logs (log_group, timestamp);

CREATE TABLE queries (
  id           TEXT PRIMARY KEY,
  log_group    TEXT NOT NULL,
  start_time   INTEGER NOT NULL,
  end_time     INTEGER NOT NULL,
  query_string TEXT NOT NULL,
  sql_query    TEXT,           -- NEW: Translated SQLite query
  status       TEXT NOT NULL,
  created_at   INTEGER NOT NULL -- NEW: Timestamp for lifecycle emulation
);
```

---

## 4. File Structure

After implementation:

```
echo/
├── index.ts          # Main server (modified)
├── parser.ts         # NEW: Query parser module
├── models.ts         # API types (unchanged)
├── test.sh           # Test script (extended)
├── mydb.sqlite       # Database (recreated with new schema)
└── CLAUDE.md         # Project config
```

---

## 5. Testing Strategy

Use integration tests via `test.sh` with AWS CLI:

### Test Cases

1. **Basic fields selection**
   ```bash
   --query-string "fields @message, @timestamp"
   ```

2. **Filter with equality**
   ```bash
   --query-string "fields @message | filter @message like 'error'"
   ```

3. **Filter with regex**
   ```bash
   --query-string "filter @message =~ /hello.*/"
   ```

4. **Combined filter with AND/OR**
   ```bash
   --query-string "filter @message like 'hello' and @timestamp > 1587488531000"
   ```

5. **Sort and limit**
   ```bash
   --query-string "fields @message | sort @timestamp desc | limit 2"
   ```

6. **Query lifecycle**
   - Start query
   - Immediately poll → expect "Scheduled"
   - Wait 100ms, poll → expect "Running"
   - Wait 300ms, poll → expect "Complete" with results

---

## 6. Implementation Order

1. **Database schema migration** - Add new columns
2. **Query lifecycle emulation** - Simpler, validates test harness
3. **Query parser: Tokenizer** - Foundation for parsing
4. **Query parser: AST** - Parse tokens into commands
5. **Query parser: SQL Generator** - Convert AST to SQLite
6. **Integration and testing** - End-to-end validation

---

## 7. Out of Scope

- `stats` and aggregation functions (count, avg, sum, etc.)
- `parse` command for field extraction
- `pattern` command for pattern detection
- Multi-log-group queries
- SQL injection protection
- Authentication/authorization

---

## Implementation Summary

All planned features have been implemented:

### Files Modified/Created

1. **index.ts** - Updated with:
   - New database schema (added `created_at`, `sql_query` columns)
   - Query lifecycle emulation (configurable via `QUERY_SCHEDULED_MS`, `QUERY_RUNNING_MS` env vars)
   - Integration with query parser

2. **parser.ts** - New file with:
   - Tokenizer for CW Insights syntax
   - Recursive descent parser producing AST
   - SQL generator converting AST to SQLite queries
   - Support for: `fields`, `filter`, `sort`, `limit` commands
   - Support for operators: `=`, `!=`, `<`, `>`, `<=`, `>=`, `like`, `not like`, `=~`, `in`, `and`, `or`, `not`

3. **test.sh** - Updated with comprehensive integration tests

### Usage

```bash
# Start the server
bun run index.ts

# With custom latency (for testing lifecycle)
QUERY_SCHEDULED_MS=500 QUERY_RUNNING_MS=500 bun run index.ts

# Run tests
bash test.sh
```

### Verified Working Features

- `fields @message, @timestamp` - Field selection
- `filter @message like "error"` - Substring matching
- `filter @message not like "error"` - Negative matching
- `filter @timestamp > 123456` - Comparison operators
- `filter @message =~ /pattern.*/` - Regex matching (via LIKE)
- `filter @timestamp in [1, 2, 3]` - Set membership
- `filter cond1 and cond2` - Logical AND
- `filter cond1 or cond2` - Logical OR
- `sort @timestamp desc` - Ordering
- `limit 10` - Result limiting
- Query lifecycle: Scheduled → Running → Complete
