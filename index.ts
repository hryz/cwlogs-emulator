import {Database} from "bun:sqlite";
import {
    createLogGroupHeader,
    type CreateLogGroupRequest,
    createLogStreamHeader,
    type CreateLogStreamRequest,
    type EmptyResponse,
    getQueryResultsHeader,
    type GetQueryResultsRequest,
    type GetQueryResultsResponse,
    putLogEventsHeader,
    type PutLogEventsRequest,
    type PutLogEventsResponse,
    startQueryHeader,
    type StartQueryRequest,
    type StartQueryResponse,
    stopQueryHeader,
    type StopQueryRequest,
    type StopQueryResponse
} from "./models.ts";
import {executeQuery} from "./parser.ts";


function uuid() {
    return Bun.randomUUIDv7().toString();
}

const db = new Database("mydb.sqlite", {strict: true, create: true});

// language=SQL format=false
db.run(`CREATE TABLE IF NOT EXISTS logs
(
    id        INTEGER PRIMARY KEY,
    log_group TEXT    NOT NULL,
    timestamp INTEGER NOT NULL,
    message   TEXT    NOT NULL
);`);

db.run(`CREATE INDEX IF NOT EXISTS idx ON logs (log_group, timestamp)`)

// language=SQL format=false
db.run(`CREATE TABLE IF NOT EXISTS queries
(
    id           TEXT PRIMARY KEY,
    log_group    TEXT    NOT NULL,
    start_time   INTEGER NOT NULL,
    end_time     INTEGER NOT NULL,
    query_string TEXT    NOT NULL,
    sql_query    TEXT,
    status       TEXT    NOT NULL,
    created_at   INTEGER NOT NULL
);`)

interface Log {
    log_group: string,
    timestamp: number,
    message: string
}

interface Query {
    id: string,
    log_group: string,
    start_time: number,
    end_time: number,
    query_string: string,
    sql_query: string | null,
    status: string,
    created_at: number
}

// Latency configuration for query lifecycle emulation (in milliseconds)
const QUERY_LATENCY = {
    scheduledDurationMs: parseInt(process.env.QUERY_SCHEDULED_MS ?? "100"),
    runningDurationMs: parseInt(process.env.QUERY_RUNNING_MS ?? "200"),
}


const handlers = {
    //write
    [createLogGroupHeader]: (req: CreateLogGroupRequest): EmptyResponse => ({}),
    [createLogStreamHeader]: (req: CreateLogStreamRequest): EmptyResponse => ({}),
    [putLogEventsHeader]: (req: PutLogEventsRequest): PutLogEventsResponse => {
        const insert = db.prepare(`INSERT INTO logs (log_group, timestamp, message)
                                   VALUES (?, ?, ?)`)
        const insertMany = db.transaction((logs: Log[]) => {
            for (const log of logs) {
                insert.run(log.log_group, log.timestamp, log.message);
            }
        })
        insertMany(req.logEvents.map(e => ({
            log_group: req.logGroupName,
            timestamp: e.timestamp,
            message: e.message
        })))

        return {
            nextSequenceToken: uuid()
        }
    },

    // read
    [startQueryHeader]: (req: StartQueryRequest): StartQueryResponse => {
        const id = uuid()
        const group = req.logGroupName ?? req.logGroupNames?.[0] ?? req.logGroupIdentifiers?.[0] ?? "unknown";
        const createdAt = Date.now()
        db.run(`INSERT INTO queries (id, log_group, start_time, end_time, query_string, sql_query, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, group, req.startTime, req.endTime, req.queryString, null, "Scheduled", createdAt])
        return {queryId: id}
    },
    [stopQueryHeader]: (req: StopQueryRequest): StopQueryResponse => {
        db.run(`DELETE
                FROM queries
                WHERE id = ?`, [req.queryId])
        return {
            success: true
        }
    },
    [getQueryResultsHeader]: (req: GetQueryResultsRequest): GetQueryResultsResponse => {
        const query = db.prepare(`SELECT *
                                  FROM queries
                                  WHERE id = ?`).get(req.queryId) as Query | undefined
        if (!query) {
            throw new Error("Query not found")
        }

        // Query lifecycle emulation: check elapsed time to determine status
        const elapsed = Date.now() - query.created_at

        if (elapsed < QUERY_LATENCY.scheduledDurationMs) {
            return {
                status: "Scheduled",
                results: [],
                statistics: { bytesScanned: 0, recordsMatched: 0, recordsScanned: 0 },
            }
        }

        if (elapsed < QUERY_LATENCY.scheduledDurationMs + QUERY_LATENCY.runningDurationMs) {
            return {
                status: "Running",
                results: [],
                statistics: { bytesScanned: 0, recordsMatched: 0, recordsScanned: 0 },
            }
        }

        // Query is complete - execute and return results using the query parser
        const results = executeQuery(
            query.query_string,
            {
                logGroup: query.log_group,
                startTime: query.start_time,
                endTime: query.end_time,
            },
            db
        )

        return {
            status: "Complete",
            results,
            statistics: {
                bytesScanned: results.reduce((acc, row) =>
                    acc + row.reduce((s, f) => s + f.value.length, 0), 0),
                recordsMatched: results.length,
                recordsScanned: results.length,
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
