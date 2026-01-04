import {Database} from "bun:sqlite";

const startQueryHeader = "Logs_20140328.StartQuery"

interface StartQueryRequest {
    startTime: number
    endTime: number,
    queryString: string,
    limit?: number,
    logGroupIdentifiers?: [string],
    logGroupName?: string,
    logGroupNames?: [string],
    queryLanguage?: string,
}

interface StartQueryResponse {
    queryId: string
}

const stopQueryHeader = "Logs_20140328.StopQuery"

interface StopQueryRequest {
    queryId: string
}

interface StopQueryResponse {
    success: boolean
}

const getQueryResultsHeader = "Logs_20140328.GetQueryResults"

interface GetQueryResultsRequest {
    queryId: string
}

type QueryStatus = "Scheduled" | "Running" | "Complete" | "Failed" | "Cancelled" | "Timeout" | "Unknown"

interface GetQueryResultsResponse {
    encryptionKey?: string,
    queryLanguage?: string,
    results: { field: string, value: string }[][],
    statistics: {
        bytesScanned: number,
        estimatedBytesSkipped?: number,
        estimatedRecordsSkipped?: number,
        logGroupsScanned?: number,
        recordsMatched: number,
        recordsScanned: number
    },
    status: QueryStatus
}

const createLogGroupHeader = "Logs_20140328.CreateLogGroup"

interface CreateLogGroupRequest {
    logGroupName: string,
    deletionProtectionEnabled?: boolean,
    kmsKeyId?: string,
    logGroupClass?: string,
    tags?: { string: string }
}

interface EmptyResponse {
}

const createLogStreamHeader = "Logs_20140328.CreateLogStream"

interface CreateLogStreamRequest {
    logGroupName: string,
    logStreamName: string
}

const putLogEventsHeader = "Logs_20140328.PutLogEvents"

interface PutLogEventsRequest {
    entity?: {
        attributes: {
            string: string
        },
        keyAttributes: {
            string: string
        }
    },
    logEvents: [
        {
            message: string,
            timestamp: number
        }
    ],
    logGroupName: string,
    logStreamName: string,
    sequenceToken: string
}

interface PutLogEventsResponse {
    nextSequenceToken: string,
    rejectedEntityInfo?: {
        errorType: string
    },
    rejectedLogEventsInfo?: {
        expiredLogEventEndIndex: number,
        tooNewLogEventStartIndex: number,
        tooOldLogEventEndIndex: number
    }
}

function uuid() {
    return Bun.randomUUIDv7().toString();
}

const handlers = {
    //write
    [createLogGroupHeader]: (req: CreateLogGroupRequest): EmptyResponse => {
        console.log(req.logGroupName)
        return {}
    },
    [createLogStreamHeader]: (req: CreateLogStreamRequest): EmptyResponse => {
        console.log(req.logGroupName, req.logStreamName)
        return {}
    },
    [putLogEventsHeader]: (req: PutLogEventsRequest): PutLogEventsResponse => {
        console.log(req.logGroupName, req.logStreamName, req.logEvents)
        return {
            nextSequenceToken: uuid()
        }
    },

    // read
    [startQueryHeader]: (req: StartQueryRequest): StartQueryResponse => {
        return {
            queryId: uuid()
        }
    },
    [stopQueryHeader]: (req: StopQueryRequest): StopQueryResponse => {
        return {
            success: true
        }
    },
    [getQueryResultsHeader]: (req: GetQueryResultsRequest): GetQueryResultsResponse => {
        return {
            status: "Complete",
            results: [
                [
                    {field: "@timestamp", value: new Date().toISOString()},
                    {field: "@message", value: "message 1"},
                    {field: "@ptr", value: uuid()},
                ],
                [
                    {field: "@timestamp", value: new Date().toISOString()},
                    {field: "@message", value: "message 2"},
                    {field: "@ptr", value: uuid()},
                ]
            ],
            statistics: {
                bytesScanned: 0,
                recordsMatched: 0,
                recordsScanned: 0,
            },
        }
    },
}

const server = Bun.serve({
    routes: {
        "/": {
            POST: async req => {
                const header = req.headers.get("x-amz-target")
                if (!header || !(header in handlers)) {
                    return Response.json({message: "Not found"}, {status: 404})
                }
                const handler = handlers[header as keyof typeof handlers]
                const response = handler(await req.json() as any)
                return Response.json(response, {
                    headers: {
                        "x-amzn-RequestId": uuid(),
                        "Content-Type": "application/x-amz-json-1.1",
                        "Date": new Date().toUTCString()
                    }
                });
            },
        },
    },
});

console.log(`Server running at ${server.url}`);


// todo add support for sqlite (store logs in tables per log group/stream, query them with sql, maybe index by timestamp)
// https://bun.com/docs/runtime/sqlite#sqlite
const db = new Database(":memory:", {strict: true});
// parameters, either `?` for positional or `:name`/`@name`/`$name` for named ones
const queryResults = db.query("SELECT $message;").all({message: "Hello world"});
console.log(queryResults);
