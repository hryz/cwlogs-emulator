# write side
aws logs put-log-events \
--log-group-name log-group-1 \
--log-stream-name log-stream1 \
--endpoint-url http://localhost:3000 \
--log-events \
timestamp=1587488531000,message=hello1 \
timestamp=1587488532000,message=hello2 \
timestamp=1587488533000,message=hello3

aws logs create-log-group \
--log-group-name logs-123 \
--endpoint-url http://localhost:3000

aws logs create-log-stream \
--log-group-name logs123 \
--log-stream-name stream-1 \
--endpoint-url http://localhost:3000

# read side
aws logs start-query \
--start-time 1587488531000 \
--end-time 1587488533000 \
--log-group-name log-group-1 \
--query-string "fields @message, @timestamp | sort @timestamp asc | limit 100" \
--endpoint-url http://localhost:3000

aws logs get-query-results \
--query-id 019b8cb8-b08e-7000-bc35-21bafec611c5 \
--endpoint-url http://localhost:3000

aws logs stop-query \
--query-id 019b8cac-88a0-7000-9165-fbcb9dd6b56f \
--endpoint-url http://localhost:3000
