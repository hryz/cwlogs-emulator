import { test, expect, describe } from "bun:test";
import { parseQuery, toSQL } from "./parser";

describe("parseQuery", () => {
  test("parses fields command with @-prefixed fields", () => {
    const result = parseQuery("fields @message, @timestamp");
    expect(result.selectFields).toEqual(["@message", "@timestamp"]);
  });

  test("parses filter with like operator", () => {
    const result = parseQuery('fields @message | filter @message like "error"');
    expect(result.selectFields).toEqual(["@message"]);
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
    expect(result.selectFields).toEqual(["userId", "action"]);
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
    expect(result.selectFields).toEqual(["user.profile.name"]);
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
    // This test documents the expected behavior:
    // - JSON logs with matching field: included
    // - JSON logs without field: excluded (NULL check fails)
    // - Plain text logs: excluded (json_extract returns NULL)

    const ctx = { logGroup: "test-group", startTime: 1000, endTime: 2000 };
    const sql = toSQL('fields userId | filter userId = "123"', ctx);

    // The NULL check ensures non-JSON logs are excluded
    expect(sql).toContain("IS NOT NULL");

    // The json_extract handles both JSON parsing and field extraction
    expect(sql).toContain("json_extract(message, '$.userId')");
  });
});
