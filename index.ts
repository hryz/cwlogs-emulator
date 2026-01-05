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
    status       TEXT    NOT NULL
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
    status: string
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
        db.run(`INSERT INTO queries (id, log_group, start_time, end_time, query_string, status)
                VALUES (?, ?, ?, ?, ?, ?)`,
            [id, group, req.startTime, req.endTime, req.queryString, "Scheduled"])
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
        // todo: insert latency into status changes: return `scheduled/running` if timestamp - now is < desired latency
        const query = db.prepare(`SELECT *
                                  FROM queries
                                  WHERE id = ?`).get(req.queryId) as Query | undefined
        if (!query) {
            throw new Error("Query not found")
        }
        // todo query parser, for now return all by time range and log group
        const logs = db.query(`SELECT *
                               FROM logs
                               WHERE log_group = ? AND timestamp BETWEEN ? AND ?
                               ORDER BY timestamp ASC`)
            .all(query.log_group, query.start_time, query.end_time) as Log[]

        return {
            status: "Complete",
            results: logs.map(log => [
                {field: "@timestamp", value: log.timestamp.toString()},
                {field: "@message", value: log.message},
                {field: "@ptr", value: uuid()}
            ]),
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
