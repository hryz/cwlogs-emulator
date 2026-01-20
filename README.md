# CloudWatch Logs Emulator

A lightweight local emulator for AWS CloudWatch Logs, useful for development and testing without incurring AWS costs or requiring network connectivity.

## Features

### Supported APIs

| Operation | Description |
|-----------|-------------|
| `CreateLogGroup` | Creates a log group (no-op, always succeeds) |
| `CreateLogStream` | Creates a log stream (no-op, always succeeds) |
| `PutLogEvents` | Stores log events in SQLite |
| `StartQuery` | Initiates a CloudWatch Logs Insights query |
| `GetQueryResults` | Retrieves query status and results |
| `StopQuery` | Cancels a running query |

### Query Language Support

The emulator supports a subset of CloudWatch Logs Insights syntax:

**Commands:**
- `fields` - Select fields to return (`fields @message, @timestamp`)
- `filter` - Filter logs (`filter @message like "error"`)
- `sort` - Order results (`sort @timestamp desc`)
- `limit` - Limit result count (`limit 100`)

**Built-in Fields:**
- `@message` - Log message content
- `@timestamp` - Log timestamp (milliseconds)
- `@log` - Log group name
- `@logStream` - Log stream name
- `@ptr` - Unique pointer to log record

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

**Filter Operators:**
- Comparison: `=`, `!=`, `<`, `>`, `<=`, `>=`
- String matching: `like`, `not like`
- Regex (limited): `=~` with `/pattern/` syntax
- Logical: `and`, `or`, `not`
- Set membership: `in [val1, val2]`

**Example Queries:**
```
fields @message, @timestamp
fields @message | filter @message like "error"
fields @message | filter @timestamp > 1587488533000 | sort @timestamp desc | limit 10
fields @message | filter @message =~ /hello.*/
fields @message | filter @message like "ERROR" or @message like "WARNING"
```

## Installation

```bash
bun install
```

## Usage

### Start the Server

```bash
bun run index.ts
```

The server runs on `http://localhost:3000` by default.

### Configure Query Latency

The emulator simulates async query execution. Control timing via environment variables:

```bash
QUERY_SCHEDULED_MS=100 QUERY_RUNNING_MS=200 bun run index.ts
```

### Using with AWS CLI

```bash
ENDPOINT="http://localhost:3000"

# Create log group and stream
aws logs create-log-group --log-group-name my-logs --endpoint-url $ENDPOINT
aws logs create-log-stream --log-group-name my-logs --log-stream-name stream1 --endpoint-url $ENDPOINT

# Write logs
aws logs put-log-events \
  --log-group-name my-logs \
  --log-stream-name stream1 \
  --log-events timestamp=1587488531000,message="hello world" \
  --endpoint-url $ENDPOINT

# Start a query
QUERY_ID=$(aws logs start-query \
  --start-time 1587488530000 \
  --end-time 1587488540000 \
  --log-group-name my-logs \
  --query-string "fields @message | filter @message like 'hello'" \
  --endpoint-url $ENDPOINT \
  --output text --query queryId)

# Get results (may need to poll until status is "Complete")
aws logs get-query-results --query-id $QUERY_ID --endpoint-url $ENDPOINT

# Stop a query
aws logs stop-query --query-id $QUERY_ID --endpoint-url $ENDPOINT
```

## Storage

Logs are persisted in SQLite (`mydb.sqlite`) with the following schema:

- `logs` table: stores log events with `log_group`, `log_stream`, `timestamp`, and `message`
- `queries` table: tracks query lifecycle and metadata

## Error Handling

The emulator returns AWS-compatible error responses:

| Error Type | HTTP Status | Description |
|------------|-------------|-------------|
| `ResourceNotFoundException` | 400 | Query ID does not exist |
| `MalformedQueryException` | 400 | Invalid query syntax |
| `UnknownOperationException` | 404 | Unsupported API operation |

## Limitations

**Not Supported:**
- Aggregation functions (`stats count()`, `sum()`, `avg()`, etc.)
- `parse` command for field extraction
- Multi-log-group queries (only single group per query)
- JSON array querying (e.g., `"error" in tags`)
- Authentication/authorization

**Behavioral Differences:**
- `CreateLogGroup` and `CreateLogStream` are no-ops (always succeed)
- Query lifecycle timing is configurable but simplified

## Running Tests

```bash
bash test.sh
```

## Tech Stack

- **Runtime:** Bun
- **Database:** SQLite (via `bun:sqlite`)
- **Language:** TypeScript

## License

MIT
