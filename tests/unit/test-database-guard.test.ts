import { describe, expect, it } from "vitest";
import { assertSafeTestDatabaseUrl } from "../helpers/test-database";

describe("assertSafeTestDatabaseUrl", () => {
  it("accepts a URL that targets the test schema", () => {
    const url = "postgresql://u:p@db.example.com:5432/postgres?schema=test";
    expect(assertSafeTestDatabaseUrl(url)).toBe(url);
  });

  it.each([
    [undefined, /not set/],
    ["not a url", /valid connection URL/],
    ["mysql://u:p@h:3306/db?schema=test", /postgres/],
    ["postgresql://u:p@h:5432/postgres", /no schema/],
    ["postgresql://u:p@h:5432/postgres?schema=public", /"public"/],
    ["postgresql://u:p@h:5432/postgres?schema=testing", /"testing"/],
  ])("refuses %s", (url, message) => {
    expect(() => assertSafeTestDatabaseUrl(url)).toThrow(message);
  });
});
