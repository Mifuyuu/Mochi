import { expect, test } from "vitest";

import { names, shortDate } from "./format";

test("names are taken from addresses", () => {
  expect(names("Mali <mali@example.com>")).toBe("Mali");
  expect(names('"Suwan, Mali" <mali@example.com>, <b@example.com>, c@example.com')).toBe(
    "Suwan, Mali, b@example.com, c@example.com",
  );
  expect(names("")).toBe("");
});

test("dates are as short as they can be", () => {
  const at = (...date: [number, number, number, number, number]) => new Date(...date).getTime() / 1000;
  const now = new Date(2026, 11, 24, 15, 0);
  expect(shortDate(at(2026, 11, 24, 0, 5), now)).toBe("00:05");
  expect(shortDate(at(2026, 11, 23, 23, 59), now)).toBe("Dec 23");
  expect(shortDate(at(2025, 11, 24, 15, 0), now)).toBe("Dec 24, 2025");
});
