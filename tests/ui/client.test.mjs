import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WorkspaceClient,
  StaleWorkspaceError,
} from "../../frontend/client.mjs";
import { locateAnchor, visibleComments } from "../../frontend/editor.mjs";
import { tableRows, boardGroups, formulaError } from "../../frontend/database.mjs";
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const state = (revision = 1) => ({
  scope_id: "synthetic-a",
  revision,
  items: [],
  comments: [],
  runs: [],
  versions: [],
  attachments: [],
  recents: [],
  templates: [],
});
test("production command queue uses current revision and never emits a queued write after profile activation changes", async () => {
  let owner = "a";
  let epoch = 1;
  const wait = deferred();
  const calls = [];
  const client = new WorkspaceClient(
    {
      rest: async (path, options) => {
        calls.push([path, options]);
        if (calls.length === 1) return wait.promise;
        return { result: {}, state: state(3) };
      },
    },
    () => [owner, epoch],
  );
  client.accept(state());
  const one = client.command("create_item", { kind: "page", title: "One" });
  const two = client.command("create_item", { kind: "page", title: "Two" });
  await Promise.resolve();
  owner = "b";
  epoch = 2;
  wait.resolve({ result: { id: "a" }, state: state(2) });
  await assert.rejects(one, StaleWorkspaceError);
  await assert.rejects(two, StaleWorkspaceError);
  assert.equal(calls.length, 1);
  assert.equal(client.snapshot().revision, 1);
});
test("production queue serializes revision and ignores stale GET snapshot", async () => {
  const revisions = [];
  let rev = 4;
  const client = new WorkspaceClient(
    {
      rest: async (_, options) => {
        revisions.push(options.body.payload.expected_revision);
        return { result: { id: "p" }, state: state(++rev) };
      },
    },
    () => ["a", 1],
  );
  client.accept(state(4));
  await Promise.all([
    client.command("update_item", { id: "p", patch: { title: "First" } }),
    client.command("update_item", { id: "p", patch: { title: "Second" } }),
  ]);
  assert.deepEqual(revisions, [4, 5]);
  client.accept(state(3));
  assert.equal(client.snapshot().revision, 6);
});
test("failed authoritative save stays failed and subsequent commands still work", async () => {
  let fail = true;
  const client = new WorkspaceClient(
    {
      rest: async () => {
        if (fail) throw new Error("409 conflict");
        return { result: 1, state: state(2) };
      },
    },
    () => ["a", 1],
  );
  client.accept(state());
  await assert.rejects(
    client.command("update_item", { id: "p", patch: { content: "draft" } }),
    /409/,
  );
  assert.equal(client.snapshot().revision, 1);
  fail = false;
  assert.equal(await client.command("open_item", { id: "p" }), 1);
});
test("anchors detach when missing or ambiguous; contextual duplicates locate precisely", () => {
  assert.equal(
    locateAnchor("one quote two quote", { quote: "quote" }).status,
    "detached",
  );
  assert.equal(locateAnchor("changed", { quote: "quote" }).status, "detached");
  assert.deepEqual(
    locateAnchor("one quote two quote", {
      quote: "quote",
      prefix: "two ",
      suffix: "",
    }),
    { status: "attached", start: 14, end: 19 },
  );
  assert.deepEqual(
    visibleComments(
      [
        { id: "a", resolved: false, replies: [{ author: "agent" }] },
        { id: "b", resolved: true },
      ],
      false,
    ).map((c) => c.id),
    ["a"],
  );
});
test("typed sorting filters and board groups operate on actual records without mutating source", () => {
  const rows = [
    { id: "a", title: "A", properties: { n: 10, status: "Done" } },
    { id: "b", title: "B", properties: { n: 2, status: "Todo" } },
  ];
  assert.deepEqual(
    tableRows(rows, [{ id: "n", type: "number" }], {
      sort: "n",
      direction: "asc",
      filter: "",
    }).map((r) => r.id),
    ["b", "a"],
  );
  assert.deepEqual(
    tableRows(rows, [], { filter: "todo" }).map((r) => r.id),
    ["b"],
  );
  assert.equal(
    boardGroups(rows, { id: "status", options: ["Todo", "Done", "Later"] }).get(
      "Later",
    ).length,
    0,
  );
  assert.equal(rows[0].id, "a");
});
test("numeric formula results sort like number properties and keep stable ties", () => {
  const rows = [-1, -2, -10, 0, 0.2, 1.2, 1.11, 2, 10, 1.2].map((value, i) => ({
    id: `row-${i}`, title: "Matching row", properties: { number: value, formula: value },
  }));
  const columns = [{ id: "number", type: "number" }, { id: "formula", type: "formula" }];
  const values = [-10, -2, -1, 0, 0.2, 1.11, 1.2, 1.2, 2, 10];
  for (const direction of ["asc", "desc"]) {
    const options = { direction, filter: "matching" };
    const numeric = tableRows(rows, columns, { ...options, sort: "number" });
    const computed = tableRows(rows, columns, { ...options, sort: "formula" });
    assert.deepEqual(computed, numeric);
    assert.deepEqual(computed.map((row) => row.properties.formula),
      direction === "asc" ? values : [...values].reverse());
    assert.equal(computed.filter((row) => row.properties.formula === 1.2)[0], rows[5]);
  }
  assert.equal(rows[0].properties.formula, -1);
});

test("mixed formula results retain text and booleans and place missing and errors last", () => {
  const columns = [{ id: "f", type: "formula" }, { id: "text", type: "text" }];
  const rows = [
    { id: "empty", title: "Row", properties: { f: null, text: "Item 2" } },
    { id: "ten-string", title: "Row", properties: { f: "10", text: "Item 10" } },
    { id: "two", title: "Row", properties: { f: 2 } },
    { id: "error", title: "Row", properties: { f: null }, formula_errors: { f: "division by zero" } },
    { id: "minus", title: "Row", properties: { f: -2 } },
    { id: "boolean", title: "Row", properties: { f: true } },
    { id: "two-string", title: "Row", properties: { f: "2" } },
    { id: "missing", title: "Row", properties: {} },
  ];
  const ids = (direction, sort = "f") => tableRows(rows, columns, { sort, direction }).map((r) => r.id);
  assert.deepEqual(ids("asc"), ["minus", "two", "two-string", "ten-string", "boolean", "empty", "error", "missing"]);
  assert.deepEqual(ids("desc"), ["two", "minus", "boolean", "ten-string", "two-string", "empty", "error", "missing"]);
  assert.deepEqual(ids("desc", "text").slice(0, 2), ["ten-string", "empty"]);
});

test("formula sort distinguishes record title and ignores inherited error entries", () => {
  const columns = [
    { id: "constructor", type: "formula" },
    { id: "title", type: "formula" },
  ];
  const rows = [
    { id: "ten", title: "Item 2", properties: { constructor: 10, title: null }, formula_errors: { title: "Error" } },
    { id: "two", title: "Item 10", properties: { constructor: 2, title: 2 }, formula_errors: { other: "Error" } },
  ];
  assert.equal(formulaError(rows[1], "constructor"), undefined);
  assert.equal(formulaError(rows[0], "title"), "Error");
  assert.deepEqual(tableRows(rows, columns, { sort: "constructor" }), [rows[1], rows[0]]);
  assert.deepEqual(tableRows(rows, columns, { sort: "title", sortByTitle: false }), [rows[1], rows[0]]);
  assert.deepEqual(tableRows(rows, columns, { sortByTitle: true }), rows);
  assert.deepEqual(tableRows(rows, columns, { sort: "title" }), rows);
});

test("production writes require a loaded scope and forward exactly the captured scope", async () => {
  const calls = [];
  const client = new WorkspaceClient(
    {
      rest: async (path, opts) => {
        calls.push({ path, opts });
        return { result: 1, state: state(2) };
      },
    },
    () => ["a", 1],
  );
  await assert.rejects(
    client.command("create_item", { kind: "page", title: "No scope" }),
    /Load Workspace/,
  );
  assert.equal(calls.length, 0);
  assert.throws(
    () => client.accept({ ...state(), scope_id: undefined }),
    /invalid state/,
  );
  client.accept(state());
  await client.command("create_item", { kind: "page", title: "Scoped" });
  await client.transfer("/import", { name: "page.md", data_base64: "YWJj" });
  assert.equal(calls[0].opts.body.expected_scope, "synthetic-a");
  assert.equal(calls[1].opts.body.expected_scope, "synthetic-a");
});

test("queued and in-flight writes retain captured storage scope even if same-source item IDs collide", async () => {
  const wait = deferred(),
    calls = [];
  const client = new WorkspaceClient(
    {
      rest: async (path, opts) => {
        calls.push(opts);
        return wait.promise;
      },
    },
    () => ["same-route", 1],
  );
  client.accept(state());
  const first = client.command("update_item", {
    id: "same-id",
    patch: { content: "original" },
  });
  const queued = client.command("update_item", {
    id: "same-id",
    patch: { content: "queued" },
  });
  await Promise.resolve();
  client.accept({ ...state(100), scope_id: "replacement" });
  wait.resolve({ result: {}, state: state(2) });
  await assert.rejects(first, StaleWorkspaceError);
  await assert.rejects(queued, StaleWorkspaceError);
  assert.equal(calls.length, 1);
  assert.equal(client.snapshot().scope_id, "replacement");
});

test("a delayed autosave cannot capture a replacement dataset with the same item and preimage", async () => {
  const wait = deferred(), calls = [];
  const client = new WorkspaceClient({ rest: async (_path, opts) => {
    calls.push(opts.body);
    if (calls.length === 1) return wait.promise;
    return { result: {}, state: replacement };
  } }, () => ["same-route", 1]);
  const item = { id: "same-id", content: "<p>Original</p>" };
  const original = { ...state(), items: [item], dataset_epoch: "before-restore" };
  const replacement = { ...original, dataset_epoch: "after-restore", revision: 2 };
  client.accept(original);
  const source = { scope: original.scope_id, generation: client.scopeVersion };
  const first = client.savePageContent(item.id, "<p>First</p>", item.content, source);
  const queued = first.catch(() => client.savePageContent(item.id, "<p>Queued</p>", item.content, source));
  await Promise.resolve();
  client.accept(replacement);
  wait.resolve({ result: item, state: original });
  await assert.rejects(first, StaleWorkspaceError);
  await assert.rejects(queued, StaleWorkspaceError);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.expected_dataset_epoch, "before-restore");
  assert.deepEqual(client.snapshot().items, [item]);
});

test("a failed content check never acknowledges a stale cached copy", async () => {
  const item = { id: "page", content: "<p>Draft</p>" };
  const client = new WorkspaceClient({
    rest: async (_path, opts) => {
      if (opts.body.op === "check_page_content") throw new Error("Transport unavailable");
      throw new Error("Workspace revision changed");
    },
  }, () => ["same-route", 1]);
  client.accept({ ...state(), items: [item] });
  const source = { scope: "synthetic-a", generation: client.scopeVersion };
  await assert.rejects(client.savePageContent(item.id, item.content, "<p>Original</p>", source),
    /Workspace revision changed/);
});
test("late GET cannot rebind a newer same-route storage scope", async () => {
  const wait = deferred();
  const client = new WorkspaceClient({ rest: async () => wait.promise }, () => [
    "same-route",
    1,
  ]);
  client.accept(state());
  const pending = client.load();
  client.accept({ ...state(0), scope_id: "replacement" });
  wait.resolve(state(10));
  await assert.rejects(pending, StaleWorkspaceError);
  assert.equal(client.snapshot().scope_id, "replacement");
});
test("a retired same-owner client's late GET remains fenced from a fresh client", async () => {
  const wait = deferred();
  const owner = () => ["same-route", "synthetic-profile", 1];
  const retired = new WorkspaceClient({ rest: () => wait.promise }, owner);
  const pending = retired.load();
  retired.dispose();
  const current = new WorkspaceClient({ rest: async () => state(7) }, owner);
  await current.load();
  wait.resolve(state(20));
  await assert.rejects(pending, StaleWorkspaceError);
  assert.equal(retired.current(), false);
  assert.equal(retired.snapshot(), null);
  assert.equal(current.current(), true);
  assert.equal(current.snapshot().revision, 7);
});
