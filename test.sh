#!/bin/bash
# CloudWatch Logs Insights Emulator - Integration Tests
# Run: bash test.sh

ENDPOINT="http://localhost:3000"

echo "=== WRITE OPERATIONS ==="

echo "--- Creating log group ---"
aws logs create-log-group \
  --log-group-name log-group-1 \
  --endpoint-url $ENDPOINT

echo "--- Creating log streams ---"
aws logs create-log-stream \
  --log-group-name log-group-1 \
  --log-stream-name stream-1 \
  --endpoint-url $ENDPOINT

aws logs create-log-stream \
  --log-group-name log-group-1 \
  --log-stream-name stream-2 \
  --endpoint-url $ENDPOINT

echo "--- Putting log events to stream-1 ---"
aws logs put-log-events \
  --log-group-name log-group-1 \
  --log-stream-name stream-1 \
  --endpoint-url $ENDPOINT \
  --log-events \
  timestamp=1587488531000,message=hello1 \
  timestamp=1587488532000,message="hello2 with error" \
  timestamp=1587488533000,message=hello3

echo "--- Putting log events to stream-2 ---"
aws logs put-log-events \
  --log-group-name log-group-1 \
  --log-stream-name stream-2 \
  --endpoint-url $ENDPOINT \
  --log-events \
  timestamp=1587488534000,message="ERROR: connection failed" \
  timestamp=1587488535000,message="WARNING: slow query"

echo ""
echo "=== READ OPERATIONS ==="

# Helper function to run query and wait for results
run_query() {
  local name="$1"
  local query_string="$2"
  echo ""
  echo "--- $name ---"
  QUERY_ID=$(aws logs start-query \
    --start-time 1587488530000 \
    --end-time 1587488540000 \
    --log-group-name log-group-1 \
    --query-string "$query_string" \
    --endpoint-url $ENDPOINT \
    --output text --query queryId)
  sleep 0.5
  aws logs get-query-results --query-id $QUERY_ID --endpoint-url $ENDPOINT | jq -c '{status, count: (.results | length), messages: [.results[] | .[0].value]}'
}

# Basic queries
run_query "All logs" "fields @message"
run_query "Selected fields" "fields @message, @timestamp"
run_query "Sort descending" "fields @message | sort @timestamp desc"
run_query "Limit results" "fields @message | limit 2"

# Filter operators
run_query "Filter with like" 'fields @message | filter @message like "error"'
run_query "Filter with not like" 'fields @message | filter @message not like "error"'
run_query "Filter with equality" "fields @message | filter @timestamp = 1587488531000"
run_query "Filter with greater than" "fields @message | filter @timestamp > 1587488533000"
run_query "Filter with regex" 'fields @message | filter @message =~ /hello.*/'
run_query "Filter with IN" "fields @message | filter @timestamp in [1587488531000, 1587488533000]"

# Logical operators
run_query "Filter with AND" 'fields @message | filter @message like "hello" and @timestamp >= 1587488532000'
run_query "Filter with OR" 'fields @message | filter @message like "ERROR" or @message like "WARNING"'

# Combined clauses
run_query "Filter + Sort + Limit" 'fields @message, @timestamp | filter @message like "hello" | sort @timestamp desc | limit 2'

echo ""
echo "=== LOG STREAM QUERIES ==="

# Helper function to run query and show logStream field
run_query_with_stream() {
  local name="$1"
  local query_string="$2"
  echo ""
  echo "--- $name ---"
  QUERY_ID=$(aws logs start-query \
    --start-time 1587488530000 \
    --end-time 1587488540000 \
    --log-group-name log-group-1 \
    --query-string "$query_string" \
    --endpoint-url $ENDPOINT \
    --output text --query queryId)
  sleep 0.5
  aws logs get-query-results --query-id $QUERY_ID --endpoint-url $ENDPOINT | jq -c '{status, count: (.results | length), data: [.results[] | {message: .[0].value, stream: .[1].value}]}'
}

run_query_with_stream "Query @logStream field" "fields @message, @logStream"
run_query_with_stream "Filter by @logStream (stream-1)" 'fields @message, @logStream | filter @logStream = "stream-1"'
run_query_with_stream "Filter by @logStream (stream-2)" 'fields @message, @logStream | filter @logStream = "stream-2"'

echo ""
echo "=== JSON FIELD QUERIES ==="

echo "--- Putting JSON log events ---"
aws logs put-log-events \
  --log-group-name log-group-1 \
  --log-stream-name stream-1 \
  --endpoint-url $ENDPOINT \
  --log-events \
  'timestamp=1587488536000,message="{\"userId\": \"user1\", \"action\": \"login\", \"duration\": 150}"' \
  'timestamp=1587488537000,message="{\"userId\": \"user2\", \"action\": \"logout\", \"duration\": 50}"' \
  'timestamp=1587488538000,message="{\"userId\": \"user1\", \"action\": \"purchase\", \"user\": {\"profile\": {\"name\": \"John\"}}}"'

run_query "JSON field in fields" "fields userId, action"
run_query "Filter by JSON field" 'fields userId, action | filter userId = "user1"'
run_query "Filter by nested JSON field" 'fields @message | filter user.profile.name = "John"'
run_query "Mixed @ and JSON fields" "fields @message, userId, @timestamp | filter action = \"login\""
run_query "JSON field with comparison" "fields userId, duration | filter duration > 100"

echo ""
echo "=== ERROR HANDLING ==="

echo ""
echo "--- ResourceNotFoundException (non-existent query) ---"
aws logs get-query-results --query-id "non-existent-query-id" --endpoint-url $ENDPOINT 2>&1 | grep -o "ResourceNotFoundException" && echo "PASS: Got expected error" || echo "FAIL: Did not get expected error"

echo ""
echo "--- MalformedQueryException (invalid syntax) ---"
QUERY_ID=$(aws logs start-query \
  --start-time 1587488530000 \
  --end-time 1587488540000 \
  --log-group-name log-group-1 \
  --query-string "fields @message ^^^" \
  --endpoint-url $ENDPOINT \
  --output text --query queryId 2>&1)
sleep 0.5
aws logs get-query-results --query-id $QUERY_ID --endpoint-url $ENDPOINT 2>&1 | grep -o "MalformedQueryException" && echo "PASS: Got expected error" || echo "FAIL: Did not get expected error"

echo ""
echo "=== LIFECYCLE EMULATION ==="
echo "Start the server with: QUERY_SCHEDULED_MS=500 QUERY_RUNNING_MS=500 bun run index.ts"
echo "Then run this to see lifecycle transitions:"
echo '  QUERY_ID=$(aws logs start-query --start-time 1587488530000 --end-time 1587488540000 --log-group-name log-group-1 --query-string "fields @message" --endpoint-url '$ENDPOINT' --output text --query queryId)'
echo '  aws logs get-query-results --query-id $QUERY_ID --endpoint-url '$ENDPOINT' | jq .status  # Should show Scheduled/Running'
echo '  sleep 1.2'
echo '  aws logs get-query-results --query-id $QUERY_ID --endpoint-url '$ENDPOINT' | jq .status  # Should show Complete'

echo ""
echo "=== STOP QUERY ==="
QUERY_ID=$(aws logs start-query \
  --start-time 1587488530000 \
  --end-time 1587488540000 \
  --log-group-name log-group-1 \
  --query-string "fields @message" \
  --endpoint-url $ENDPOINT \
  --output text --query queryId)
echo "Started query: $QUERY_ID"
aws logs stop-query --query-id $QUERY_ID --endpoint-url $ENDPOINT
echo "Query stopped successfully"
