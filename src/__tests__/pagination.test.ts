import assert from "node:assert/strict";
import { test } from "node:test";
import { paginate, toPagination } from "../lib/pagination.js";

test("toPagination converts a page number to an offset", () => {
  assert.deepEqual(toPagination(1, 10), { page: 1, limit: 10, offset: 0 });
  assert.deepEqual(toPagination(3, 10), { page: 3, limit: 10, offset: 20 });
});

test("paginate reports totals and whether another page exists", () => {
  const first = paginate(["a", "b"], 25, toPagination(1, 10));
  assert.deepEqual(first.items, ["a", "b"]);
  assert.equal(first.total, 25);
  assert.equal(first.totalPages, 3);
  assert.equal(first.hasMore, true);

  const last = paginate([], 25, toPagination(3, 10));
  assert.equal(last.hasMore, false);
});

test("an empty result still reports one page", () => {
  const page = paginate([], 0, toPagination(1, 10));
  assert.equal(page.total, 0);
  assert.equal(page.totalPages, 1);
  assert.equal(page.hasMore, false);
});
