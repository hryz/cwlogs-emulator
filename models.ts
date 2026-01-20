export const startQueryHeader = "Logs_20140328.StartQuery"

export interface StartQueryRequest {
    startTime: number
    endTime: number,
    queryString: string,
    limit?: number,
    logGroupIdentifiers?: [string],
    logGroupName?: string,
    logGroupNames?: [string],
    queryLanguage?: string,
}

export interface StartQueryResponse {
    queryId: string
}

export const stopQueryHeader = "Logs_20140328.StopQuery"

export interface StopQueryRequest {
    queryId: string
}

export interface StopQueryResponse {
    success: boolean
}

export const getQueryResultsHeader = "Logs_20140328.GetQueryResults"

export interface GetQueryResultsRequest {
    queryId: string
}

export type QueryStatus = "Scheduled" | "Running" | "Complete" | "Failed" | "Cancelled" | "Timeout" | "Unknown"

export interface GetQueryResultsResponse {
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

export const createLogGroupHeader = "Logs_20140328.CreateLogGroup"

export interface CreateLogGroupRequest {
    logGroupName: string,
    deletionProtectionEnabled?: boolean,
    kmsKeyId?: string,
    logGroupClass?: string,
    tags?: { string: string }
}

export interface EmptyResponse {
}

export const createLogStreamHeader = "Logs_20140328.CreateLogStream"

export interface CreateLogStreamRequest {
    logGroupName: string,
    logStreamName: string
}

export const putLogEventsHeader = "Logs_20140328.PutLogEvents"

export interface PutLogEventsRequest {
    entity?: {
        attributes: {
            string: string
        },
        keyAttributes: {
            string: string
        }
    },
    logEvents: [{ timestamp: number, message: string, }],
    logGroupName: string,
    logStreamName: string,
    sequenceToken: string
}

export interface PutLogEventsResponse {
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

export const describeLogGroupsHeader = "Logs_20140328.DescribeLogGroups"
export type LogGroupClass = 'STANDARD' | 'INFREQUENT_ACCESS' | 'DELIVERY'
export interface DescribeLogGroupsRequest {
    accountIdentifiers?: [string],
    includeLinkedAccounts?: boolean,
    limit?: number,
    logGroupClass?: LogGroupClass,
    logGroupIdentifiers?: [string],
    logGroupNamePattern?: string,
    logGroupNamePrefix?: string,
    nextToken?: string
}

export interface DescribeLogGroupsResponse {
    logGroups:
        {
            arn: string,
            creationTime?: number,
            dataProtectionStatus?: string,
            deletionProtectionEnabled?: boolean,
            inheritedProperties?: [string],
            kmsKeyId?: string,
            logGroupArn?: string,
            logGroupClass?: LogGroupClass,
            logGroupName: string,
            metricFilterCount?: number,
            retentionInDays?: number,
            storedBytes?: number
        }[],
    nextToken?: string
}