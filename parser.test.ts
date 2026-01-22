import { test, expect, describe } from "bun:test";
import { parseQuery, toSQL } from "./parser";

describe("parseQuery", () => {
  test("parses fields command with @-prefixed fields", () => {
    const result = parseQuery("fields @message, @timestamp");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@message' }, alias: null },
      { expression: { type: 'field', name: '@timestamp' }, alias: null }
    ]);
  });

  test("parses filter with like operator", () => {
    const result = parseQuery('fields @message | filter @message like "error"');
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@message' }, alias: null }
    ]);
    expect(result.whereClause).toContain("LIKE");
  });

  test("parses sort command", () => {
    const result = parseQuery("fields @message | sort @timestamp desc");
    expect(result.orderBy).toBe("timestamp");
    expect(result.orderDirection).toBe("DESC");
  });

  test("parses limit command", () => {
    const result = parseQuery("fields @message | limit 10");
    expect(result.limit).toBe(10);
  });
});

describe("toSQL", () => {
  const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };

  test("generates SQL for simple fields query", () => {
    const sql = toSQL("fields @message", ctx);
    expect(sql).toContain("SELECT");
    expect(sql).toContain('message AS "@message"');
    expect(sql).toContain("FROM logs");
    expect(sql).toContain("log_group = 'test-group'");
  });
});

describe("JSON fields", () => {
  test("parses bare field name as JSON field", () => {
    const result = parseQuery("fields userId, action");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: 'userId' }, alias: null },
      { expression: { type: 'field', name: 'action' }, alias: null }
    ]);
  });

  test("generates SQL with json_extract for JSON fields", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields userId", ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.userId') END");
    expect(sql).toContain('AS "userId"');
  });

  test("generates SQL with NULL handling for JSON field filter", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields @message | filter userId = "123"', ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.userId') END = '123'");
    expect(sql).toContain("IS NOT NULL");
  });

  test("generates SQL for JSON field comparison operators", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields @message | filter count > 10", ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.count') END > 10");
    expect(sql).toContain("IS NOT NULL");
  });

  test("parses nested JSON field with dot notation", () => {
    const result = parseQuery("fields user.profile.name");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: 'user.profile.name' }, alias: null }
    ]);
  });

  test("generates SQL with nested json_extract path", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields user.profile.name", ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.user.profile.name') END");
    expect(sql).toContain('AS "user.profile.name"');
  });

  test("filters on nested JSON field", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields @message | filter user.id = "123"', ctx);
    expect(sql).toContain("CASE WHEN json_valid(message) THEN json_extract(message, '$.user.id') END = '123'");
  });
});

describe("executeQuery with mixed logs", () => {
  test("documents expected SQL behavior for mixed log types", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields userId | filter userId = "123"', ctx);
    expect(sql).toContain("IS NOT NULL");
    expect(sql).toContain("json_extract(message, '$.userId')");
  });
});

describe("Field aliases", () => {
  test("parses field with alias", () => {
    const result = parseQuery("fields @timestamp as ts");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@timestamp' }, alias: 'ts' }
    ]);
  });

  test("parses multiple fields with mixed aliases", () => {
    const result = parseQuery("fields @timestamp as ts, @message, userId as uid");
    expect(result.selectFields).toEqual([
      { expression: { type: 'field', name: '@timestamp' }, alias: 'ts' },
      { expression: { type: 'field', name: '@message' }, alias: null },
      { expression: { type: 'field', name: 'userId' }, alias: 'uid' }
    ]);
  });

  test("generates SQL with alias", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields @timestamp as ts", ctx);
    expect(sql).toContain('timestamp AS "ts"');
  });
});

describe("Function calls", () => {
  test("parses ltrim function", () => {
    const result = parseQuery("fields ltrim(@log)");
    expect(result.selectFields).toEqual([
      {
        expression: {
          type: 'function',
          name: 'ltrim',
          args: [{ type: 'field', name: '@log' }]
        },
        alias: null
      }
    ]);
  });

  test("parses ltrim with alias", () => {
    const result = parseQuery("fields ltrim(@log) as log_name");
    expect(result.selectFields).toEqual([
      {
        expression: {
          type: 'function',
          name: 'ltrim',
          args: [{ type: 'field', name: '@log' }]
        },
        alias: 'log_name'
      }
    ]);
  });

  test("generates SQL for ltrim", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields ltrim(@log)", ctx);
    expect(sql).toContain('ltrim(log_group) AS "expr1"');
  });

  test("generates SQL for ltrim with alias", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields ltrim(@log) as log_name", ctx);
    expect(sql).toContain('ltrim(log_group) AS "log_name"');
  });

  test("generates expr1, expr2 for multiple unaliased functions", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL("fields ltrim(@log), ltrim(@logStream)", ctx);
    expect(sql).toContain('ltrim(log_group) AS "expr1"');
    expect(sql).toContain('ltrim(log_stream) AS "expr2"');
  });
});

describe("Grafana query pattern", () => {
  test("parses full Grafana query", () => {
    const query = `fields @timestamp, ltrim(@log) as __log__grafana_internal__, ltrim(@logStream) as __logstream__grafana_internal__`;
    const result = parseQuery(query);

    expect(result.selectFields.length).toBe(3);
    expect(result.selectFields[0]).toEqual({
      expression: { type: 'field', name: '@timestamp' },
      alias: null
    });
    expect(result.selectFields[1]).toEqual({
      expression: { type: 'function', name: 'ltrim', args: [{ type: 'field', name: '@log' }] },
      alias: '__log__grafana_internal__'
    });
    expect(result.selectFields[2]).toEqual({
      expression: { type: 'function', name: 'ltrim', args: [{ type: 'field', name: '@logStream' }] },
      alias: '__logstream__grafana_internal__'
    });
  });

  test("generates correct SQL for Grafana query", () => {
    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const query = `fields @timestamp, ltrim(@log) as __log__grafana_internal__, ltrim(@logStream) as __logstream__grafana_internal__ | sort @timestamp desc | limit 20`;
    const sql = toSQL(query, ctx);

    expect(sql).toContain('timestamp AS "@timestamp"');
    expect(sql).toContain('ltrim(log_group) AS "__log__grafana_internal__"');
    expect(sql).toContain('ltrim(log_stream) AS "__logstream__grafana_internal__"');
    expect(sql).toContain('ORDER BY timestamp DESC');
    expect(sql).toContain('LIMIT 20');
  });
});
