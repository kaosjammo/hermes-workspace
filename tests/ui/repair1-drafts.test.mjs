import {frontendRuntime} from './runtime-path.mjs';
import { DraftRepository } from "../../frontend/drafts.mjs";
import { test, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../../.local/toolchain/package.json", import.meta.url),
);
const { JSDOM } = require("jsdom");
const dom = new JSDOM('<div id="app"></div>', {
  url: "https://workspace.test",
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "Node",
  "FileReader",
  "Blob",
  "File",
  "Event",
  "MouseEvent",
  "InputEvent",
])
  globalThis[key] = dom.window[key];
globalThis.getSelection = () => dom.window.getSelection();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const {
  Workspace,
  createElement: h,
  createRoot,
  act,
  host,
  switchProfile,
  switchConnection,
  advanceEpoch,
} = await import(frontendRuntime('ui-runtime.mjs'));
const root = createRoot(document.querySelector("#app"));
const tick = (ms) => act(() => new Promise((r) => setTimeout(r, ms ?? 0)));
const button = (text) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === text);
const click = async (text) => {
  assert.ok(button(text), text);
  await act(async () => button(text).click());
  await tick();
};
beforeEach(async () => {
  await act(async () => root.render(null));
});
afterEach(async () => {
  await act(async () => root.render(null));
});
const storage = () => {
  const data = new Map();
  return {
    get: (key, fallback) =>
      data.has(key) ? structuredClone(data.get(key)) : fallback,
    set: (key, value) => data.set(key, structuredClone(value)),
    remove: (key) => data.delete(key),
  };
};
function withWebLocks() {
  const previous = Object.getOwnPropertyDescriptor(window.navigator, "locks");
  const pending = new Map(), requests = [];
  const locks = {
    request(key, options, action = options) {
      requests.push(key);
      if (options.ifAvailable && pending.has(key)) return Promise.resolve().then(() => action(null));
      const request = (pending.get(key) ?? Promise.resolve()).then(() => action({ name: key }));
      const tail = request.catch(() => {}).finally(() => {
        if (pending.get(key) === tail) pending.delete(key);
      });
      pending.set(key, tail);
      return request;
    },
  };
  Object.defineProperty(window.navigator, "locks", { configurable: true, value: locks });
  return { locks, requests, restore() {
    if (previous) Object.defineProperty(window.navigator, "locks", previous);
    else delete window.navigator.locks;
  } };
}
function fixture({ pending = false, rejectTitle = false, guardContent = false, loseSave = false } = {}) {
  const snapshots = new Map(),
    calls = [];
  let release;
  const key = () => `${host.activeConnectionId()}/${host.state.profile.get()}`;
  const snapshot = () => {
    if (!snapshots.has(key()))
      snapshots.set(key(), {
        scope_id: "scope-" + key(),
        revision: 1,
        items: [
          {
            id: "same-item",
            kind: "page",
            title: "Draft page",
            content: "<p>Saved text</p>",
            parent_id: null,
            properties: {},
            columns: [],
          },
        ],
        comments: [],
        runs: [],
        versions: [],
        attachments: [],
        templates: [],
        recents: [],
      });
    return snapshots.get(key());
  };
  const ctx = {
    storage: storage(),
    onDispose: () => {},
    rest: async (path, opts) => {
      const state = snapshot();
      if (path === "/state") return structuredClone(state);
      calls.push({ key: key(), ...opts.body });
      const canonical = html => html?.replaceAll("<b>", "<strong>").replaceAll("</b>", "</strong>");
      if (opts.body.op === "check_page_content") {
        const content = state.items[0].content;
        return { result: { matches: content === canonical(opts.body.payload.content), content },
          state: structuredClone(state) };
      }
      if (opts.body.op === "update_item") {
        if (rejectTitle && opts.body.payload.patch.title !== undefined) throw new Error("Synthetic rejected rename");
        const content = canonical(opts.body.payload.patch.content);
        if (guardContent && content !== undefined) {
          if (state.items[0].content === content)
            return { result: structuredClone(state.items[0]), state: structuredClone(state) };
          if (opts.body.payload.expected_content !== state.items[0].content)
            throw new Error("The saved page changed while you were editing.");
        }
        if (pending) await new Promise((r) => (release = r));
        Object.assign(state.items[0], opts.body.payload.patch);
        if (content !== undefined) state.items[0].content = content;
        state.revision++;
        if (loseSave) {
          loseSave = false;
          throw new Error("Synthetic committed save with lost reply");
        }
      }
      return { result: state.items[0], state: structuredClone(state) };
    },
  };
  return { ctx, calls, release: () => release(), snapshot, allowTitle: () => { rejectTitle = false; } };
}
const type = async (text) => {
  const editor = document.querySelector("[contenteditable]");
  await act(async () => {
    editor.innerHTML = `<p>${text}</p>`;
    editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
};
async function mount(ctx) {
  await act(async () => root.render(h(Workspace, { ctx })));
  await tick();
  await click("Draft page");
}
for (const boundary of ["profile", "connection", "epoch", "disable"])
  test(`draft survives ${boundary} before timer, recovery is visible and never auto-writes a new source`, async () => {
    await act(async () => {
      switchConnection("local");
      switchProfile("draft-a");
    });
    const f = fixture();
    await mount(f.ctx);
    await type(`Unsent ${boundary}`);
    if (boundary === "profile") {
      await act(async () => switchProfile("draft-b"));
      await tick(750);
      await act(async () => switchProfile("draft-a"));
    }
    if (boundary === "connection") {
      await act(async () => switchConnection("remote"));
      await tick(750);
      await act(async () => switchConnection("local"));
    }
    if (boundary === "epoch") {
      await act(async () => advanceEpoch());
      await tick(750);
    }
    if (boundary === "disable") {
      await act(async () => root.render(null));
      await tick(750);
      await act(async () => root.render(h(Workspace, { ctx: { ...f.ctx } })));
    }
    await tick();
    assert.equal(f.calls.filter((c) => c.op === "update_item").length, 0);
    assert.match(document.body.textContent, /Recoverable draft/);
    await click("Draft page");
    assert.equal(
      document.querySelector("[contenteditable]").textContent,
      "Saved text",
    );
    await click("Recover draft");
    assert.equal(
      document.querySelector("[contenteditable]").textContent,
      `Unsent ${boundary}`,
    );
    await tick(750);
    const write = f.calls.find((c) => c.op === "update_item");
    assert.equal(write.key, "local/draft-a");
    assert.equal(write.expected_scope, "scope-local/draft-a");
    await act(async () => root.render(null));
  });
test("in-flight source save stays recoverable after unmount and late response cannot remove a newer local draft", async () => {
  await act(async () => {
    switchConnection("local");
    switchProfile("inflight-a");
  });
  const f = fixture({ pending: true });
  await mount(f.ctx);
  await type("In-flight original");
  await tick(700);
  assert.equal(f.calls.filter((c) => c.op === "update_item").length, 1);
  await act(async () => switchProfile("inflight-b"));
  await tick();
  await act(async () => f.release());
  await tick();
  await act(async () => switchProfile("inflight-a"));
  await tick();
  assert.match(document.body.textContent, /Recoverable draft/);
  await click("Draft page");
  assert.ok(button("Recover draft"));
  assert.equal(f.calls.filter((c) => c.op === "update_item").length, 1);
  await act(async () => root.render(null));
});
test("saved-scope identity isolates recovery from a replaced dataset with colliding item ID", async () => {
  await act(async () => {
    switchConnection("local");
    switchProfile("scope-a");
  });
  const f = fixture();
  await mount(f.ctx);
  await type("Original dataset draft");
  await act(async () => root.render(null));
  f.snapshot().scope_id = "replacement-scope";
  await act(async () => root.render(h(Workspace, { ctx: { ...f.ctx } })));
  await tick();
  assert.doesNotMatch(document.body.textContent, /Recoverable draft/);
  await click("Draft page");
  assert.equal(button("Recover draft"), undefined);
  await act(async () => root.render(null));
  f.snapshot().scope_id = "scope-local/scope-a";
  await act(async () => root.render(h(Workspace, { ctx: { ...f.ctx } })));
  await tick();
  assert.match(document.body.textContent, /Recoverable draft/);
  await act(async () => root.render(null));
});
after(async () => {
  await act(async () => root.unmount());
  dom.window.close();
});
test("disable while save is in-flight retains bytes; old acknowledgement cannot discard a newer recovered edit", async () => {
  await act(async () => {
    switchConnection("local");
    switchProfile("disable-inflight");
  });
  const f = fixture({ pending: true });
  await mount(f.ctx);
  await type("Older in-flight");
  await tick(700);
  await act(async () => root.render(null));
  await act(async () => root.render(h(Workspace, { ctx: { ...f.ctx } })));
  await tick();
  assert.match(document.body.textContent, /Recoverable draft/);
  await click("Draft page");
  await click("Recover draft");
  await type("Newer recovered local edit");
  await act(async () => f.release());
  await tick();
  await act(async () => root.render(null));
  await act(async () => root.render(h(Workspace, { ctx: { ...f.ctx } })));
  await tick();
  await click("Draft page");
  assert.equal(document.querySelector("[contenteditable]").textContent, "Older in-flight");
  assert.equal(document.querySelector('[aria-label="Unsaved draft"]').textContent, "Newer recovered local edit");
  await click("Replace saved content");
  assert.equal(
    document.querySelector("[contenteditable]").textContent,
    "Newer recovered local edit",
  );
  await act(async () => root.render(null));
});

test("conflicting autosave preserves the original preimage and rejected draft across reload, then guards recovery itself", async () => {
  await act(async () => { switchConnection("local"); switchProfile("autosave-conflict"); });
  const f = fixture({ guardContent: true });
  const saved = f.snapshot().items[0];
  await mount(f.ctx);
  await type("Older draft");
  saved.content = "<p>First competing save</p>";
  f.snapshot().revision++;
  await tick(750);
  const writes = () => f.calls.filter(c => c.op === "update_item");
  assert.equal(writes()[0].payload.expected_content, "<p>Saved text</p>");
  assert.equal(saved.content, "<p>First competing save</p>");
  assert.equal(document.querySelector(".ws-editor").textContent, "First competing save");
  assert.equal(document.querySelector('[aria-label="Unsaved draft"]').textContent, "Older draft");
  assert.equal(button("Retry save"), undefined);

  await act(async () => root.render(null));
  await mount({ ...f.ctx });
  assert.equal(document.querySelector(".ws-editor").textContent, "First competing save");
  assert.equal(document.querySelector('[aria-label="Unsaved draft"]').textContent, "Older draft");
  assert.equal(writes().length, 1);

  await click("Replace saved content");
  saved.content = "<p>Second competing save</p>";
  f.snapshot().revision++;
  await tick(750);
  assert.equal(writes()[1].payload.expected_content, "<p>First competing save</p>");
  assert.equal(document.querySelector(".ws-editor").textContent, "Second competing save");
  assert.equal(document.querySelector('[aria-label="Unsaved draft"]').textContent, "Older draft");

  await click("Replace saved content");
  await tick(750);
  assert.equal(writes()[2].payload.expected_content, "<p>Second competing save</p>");
  assert.equal(saved.content, "<p>Older draft</p>");
  await click("Home");
  assert.equal(button("Recover draft: Draft page"), undefined);
});

test("two editors retain separate drafts and a save acknowledgement clears only its own draft", async () => {
  const shared = storage();
  const first = new DraftRepository(shared, "local", "profile").bind("scope", "page");
  const second = new DraftRepository(shared, "local", "profile").bind("scope", "page");
  const firstDraft = first.put("First draft", "Original");
  assert.equal(second.read(), null, "Opening the second editor cannot recover a live first draft");
  await assert.rejects(second.discard(firstDraft.token), /open in another editor/);
  const secondDraft = second.put("Second draft", "Original");
  const newerFirst = first.put("Newer first draft", "Original");
  second.acknowledge(secondDraft.token);
  first.acknowledge(firstDraft.token);
  assert.equal(second.read(), null);
  first.release();
  assert.deepEqual(second.read(), newerFirst);
});

test("a failed Web Lock registration leaves a foreign draft copy-only", async () => {
  const shared = storage();
  const first = new DraftRepository(shared, "local", "failed-lock").bind("scope", "page");
  const second = new DraftRepository(shared, "local", "failed-lock").bind("scope", "page");
  const previous = Object.getOwnPropertyDescriptor(window.navigator, "locks");
  Object.defineProperty(window.navigator, "locks", { configurable: true,
    value: { request: async () => { throw new Error("Synthetic lock rejection"); } } });
  try {
    const retained = first.put("First draft", "Original");
    assert.equal(retained.lock_verified, false);
    first.release();
    const prefix = new DraftRepository(shared, "local", "failed-lock").contentPrefix("scope");
    window.localStorage.removeItem(`${prefix}${retained.owner}:active`);
    await assert.rejects(second.discard(retained.token), /original editor/);
    await second.recover(retained.token, "Copied draft", "Original");
    assert.deepEqual(first.read(), retained);
  } finally {
    first.release();
    second.release();
    if (previous) Object.defineProperty(window.navigator, "locks", previous);
    else delete window.navigator.locks;
  }
});

test("legacy SDK drafts can be recovered and discarded when browser storage is denied", async () => {
  const sdk = storage();
  const repository = new DraftRepository(sdk, "local", "legacy");
  const key = repository.key("scope");
  const entry = { version: 1, connection_id: "local", profile: "legacy", scope_id: "scope",
    item_id: "page", html: "<p>Draft</p>", base_html: "<p>Original</p>", token: "legacy-token" };
  sdk.set(key, [entry]);
  const editor = repository.bind("scope", "page");
  const peer = repository.bind("scope", "page");
  const previous = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true,
    get() { throw new window.DOMException("Storage denied", "SecurityError"); } });
  try {
    assert.deepEqual(editor.read(), entry);
    const recovered = await editor.recover(entry.token, entry.html, entry.base_html);
    assert.equal(recovered.html, entry.html);
    assert.equal(recovered.storage_kind, "sdk");
    assert.equal(peer.read(), null);
    await assert.rejects(peer.discard(recovered.token), /open in another editor/);
    editor.acknowledge(recovered.token);
    assert.equal(editor.read(), null);
    sdk.set(key, [entry]);
    await editor.discard(entry.token);
    assert.equal(editor.read(), null);
  } finally {
    editor.release();
    peer.release();
    Object.defineProperty(window, "localStorage", previous);
  }
});

test("new SDK fallback drafts survive reload and remain independent of another editor", async () => {
  const sdk = storage();
  const repository = new DraftRepository(sdk, "local", "sdk-fallback");
  const previous = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true,
    get() { throw new window.DOMException("Storage denied", "SecurityError"); } });
  const first = repository.bind("scope", "page"), second = repository.bind("scope", "page");
  try {
    await first.prepare();
    await second.prepare();
    const firstDraft = first.put("First draft", "Original");
    const secondDraft = second.put("Second draft", "Original");
    assert.deepEqual(second.read(), secondDraft);
    second.acknowledge(secondDraft.token);
    first.release();
    assert.deepEqual(second.read(), firstDraft);
  } finally {
    first.release();
    second.release();
    Object.defineProperty(window, "localStorage", previous);
  }
});

test("late fallback writes register each SDK owner under the same directory lock", async () => {
  const sdk = storage();
  const repository = new DraftRepository(sdk, "local", "late-fallback");
  const first = repository.bind("scope", "page"), second = repository.bind("scope", "page");
  const queue = new Map(), requests = [];
  const previous = Object.getOwnPropertyDescriptor(window.navigator, "locks");
  Object.defineProperty(window.navigator, "locks", { configurable: true, value: {
    request(key, callback) {
      requests.push(key);
      const pending = (queue.get(key) ?? Promise.resolve()).then(() => callback({ name: key }));
      queue.set(key, pending.catch(() => {}));
      return pending;
    },
  } });
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = () => { throw new window.DOMException("Storage full", "QuotaExceededError"); };
  try {
    const retained = await Promise.all([first.put("One", "Original"), second.put("Two", "Original")]);
    const directoryLocks = requests.filter(key => key.endsWith(":sdk-directory"));
    assert.equal(directoryLocks.length, 2);
    assert.equal(directoryLocks[0], directoryLocks[1]);
    first.release();
    second.release();
    assert.deepEqual(repository.recoverable("scope", "content").map(entry => entry.token).sort(),
      retained.map(entry => entry.token).sort());
  } finally {
    first.release();
    second.release();
    window.Storage.prototype.setItem = setItem;
    if (previous) Object.defineProperty(window.navigator, "locks", previous);
    else delete window.navigator.locks;
  }
});

test("a legacy draft remains owned when storage is too full to allocate a new record", async () => {
  const sdk = storage();
  const repository = new DraftRepository(sdk, "local", "full-storage");
  const key = repository.key("scope");
  const entry = { version: 1, connection_id: "local", profile: "full-storage", scope_id: "scope",
    item_id: "page", html: "<p>Draft</p>", base_html: "<p>Original</p>", token: "legacy" };
  sdk.set(key, [entry]);
  sdk.set = () => { throw new Error("Storage full"); };
  const editor = repository.bind("scope", "page"), peer = repository.bind("scope", "page");
  const lockHarness = withWebLocks();
  const previous = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true,
    get() { throw new window.DOMException("Storage full", "QuotaExceededError"); } });
  try {
    assert.deepEqual(await editor.recover(entry.token, entry.html, entry.base_html), entry);
    assert.equal(peer.read(), null);
    await assert.rejects(peer.discard(entry.token), /open in another editor/);
    editor.release();
    lockHarness.restore();
    assert.deepEqual(peer.read(), entry);
  } finally {
    editor.release();
    Object.defineProperty(window, "localStorage", previous);
  }
});

test("a reopened browser draft can be acknowledged without allocating a second copy", async () => {
  const sdk = storage();
  const repository = new DraftRepository(sdk, "local", "quota-recovery");
  const first = repository.bind("scope", "page"), recovering = repository.bind("scope", "page");
  const peer = repository.bind("scope", "page");
  const lockHarness = withWebLocks();
  first.put("Existing draft", "Original");
  await tick();
  const draft = first.read();
  first.release();
  await tick();
  sdk.set = () => { throw new Error("Storage full"); };
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = function (key, value) {
    if (this.getItem(key) === null) throw new window.DOMException("Storage full", "QuotaExceededError");
    return setItem.call(this, key, value);
  };
  try {
    assert.deepEqual(await recovering.recover(draft.token, draft.html, draft.base_html), draft);
    assert.equal(peer.read(), null);
    await assert.rejects(peer.discard(draft.token), /open in another editor/);
    const modified = recovering.put("Newer", "Original");
    assert.notEqual(modified.token, draft.token);
    recovering.release();
    await assert.rejects(peer.discard(draft.token), /draft changed/);
    await assert.rejects(peer.recover(draft.token, draft.html, draft.base_html), /draft changed/);
    assert.deepEqual(peer.read(), modified);
    await peer.recover(modified.token, modified.html, modified.base_html);
    peer.acknowledge(modified.token);
    assert.equal(peer.read(), null);
  } finally {
    recovering.release();
    peer.release();
    lockHarness.restore();
    window.Storage.prototype.setItem = setItem;
  }
});

test("an adopted browser draft can move to SDK storage when its existing record cannot grow", async () => {
  const sdk = storage();
  const repository = new DraftRepository(sdk, "local", "adopted-fallback");
  const first = repository.bind("scope", "page"), recovering = repository.bind("scope", "page");
  const lockHarness = withWebLocks();
  first.put("Original draft", "Saved");
  await tick();
  const retained = first.read();
  first.release();
  await tick();
  const sdkSet = sdk.set, browserSet = window.Storage.prototype.setItem;
  sdk.set = () => { throw new Error("SDK full"); };
  window.Storage.prototype.setItem = () => { throw new window.DOMException("Storage full", "QuotaExceededError"); };
  try {
    assert.deepEqual(await recovering.recover(retained.token, retained.html, retained.base_html), retained);
    sdk.set = sdkSet;
    const newer = await recovering.put("A longer revised draft", "Saved");
    assert.equal(newer.storage_kind, "sdk");
    recovering.release();
    lockHarness.restore();
    assert.deepEqual(repository.recoverable("scope", "content"), [newer]);
  } finally {
    recovering.release();
    window.Storage.prototype.setItem = browserSet;
  }
});

test("an SDK write queued before release can be recovered and discarded immediately after reload", async () => {
  const sdk = storage(), lockHarness = withWebLocks();
  const repository = new DraftRepository(sdk, "local", "closed-fallback");
  const owner = repository.bind("scope", "page"), reader = repository.bind("scope", "page");
  let unblock;
  const blocked = new Promise(resolve => { unblock = resolve; });
  const directoryKey = repository.contentPrefix("scope") + "sdk-directory";
  const directory = lockHarness.locks.request(directoryKey, () => blocked);
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = () => { throw new window.DOMException("Storage full", "QuotaExceededError"); };
  try {
    const pending = owner.put("Draft waiting to persist", "Original");
    owner.release();
    unblock();
    await directory;
    const draft = await pending;
    assert.equal(reader.read().token, draft.token);
    await reader.discard(draft.token);
    assert.equal(reader.read(), null);
  } finally {
    unblock();
    window.Storage.prototype.setItem = setItem;
    lockHarness.restore();
  }
});

test("closing during failed quota recovery cannot leave the original record locked", async () => {
  const sdk = storage(), lockHarness = withWebLocks();
  const repository = new DraftRepository(sdk, "local", "closed-quota-recovery");
  const original = repository.bind("scope", "page"), recovering = repository.bind("scope", "page");
  const later = repository.bind("scope", "page");
  original.put("Retained draft", "Original");
  await tick();
  const draft = original.read();
  original.release();
  await tick();
  const directoryKey = repository.contentPrefix("scope") + "sdk-directory";
  let unblock;
  const directory = lockHarness.locks.request(directoryKey, () => new Promise(resolve => { unblock = resolve; }));
  sdk.set = () => { throw new Error("Storage full"); };
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = () => { throw new window.DOMException("Storage full", "QuotaExceededError"); };
  try {
    const recovery = recovering.recover(draft.token, draft.html, draft.base_html);
    await tick();
    recovering.release();
    unblock();
    await directory;
    assert.equal((await recovery).token, undefined);
    await tick();
    assert.equal(later.read().token, draft.token);
    await later.discard(draft.token);
    assert.equal(later.read(), null);
  } finally {
    unblock?.();
    recovering.release();
    window.Storage.prototype.setItem = setItem;
    lockHarness.restore();
  }
});

test("an earlier save acknowledgement cannot replace a newer draft queued for SDK storage", async () => {
  await act(async () => { switchConnection("local"); switchProfile("pending-fallback-rebase"); });
  const f = fixture({ pending: true, guardContent: true });
  const repository = new DraftRepository(f.ctx.storage, "local", "pending-fallback-rebase");
  const lockHarness = withWebLocks();
  const setItem = window.Storage.prototype.setItem;
  let unblock = () => {};
  try {
    await mount(f.ctx);
    await type("First edit");
    await tick(750);
    const scope = f.snapshot().scope_id;
    const prefix = repository.contentPrefix(scope);
    f.ctx.storage.remove(prefix + "sdk-directory");
    const directory = lockHarness.locks.request(prefix + "sdk-directory",
      () => new Promise(resolve => { unblock = resolve; }));
    window.Storage.prototype.setItem = function (key, value) {
      if (key.startsWith(prefix)) throw new window.DOMException("Storage full", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
    await type("Second edit");
    await act(async () => f.release());
    unblock();
    await directory;
    await tick();
    await act(async () => root.render(null));
    const retained = repository.recoverable(scope, "content");
    assert.deepEqual(retained.map(entry => [entry.html, entry.base_html]),
      [["<p>Second edit</p>", "<p>First edit</p>"]]);
  } finally {
    unblock();
    window.Storage.prototype.setItem = setItem;
    lockHarness.restore();
  }
});

test("acknowledgement waits for temporary storage access without exposing the saved draft again", () => {
  const repository = new DraftRepository(storage(), "local", "ack-retry");
  const first = repository.bind("scope", "page"), second = repository.bind("scope", "page");
  const token = first.put("Saved draft", "Original").token;
  const previous = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true,
    get() { throw new window.DOMException("Storage denied", "SecurityError"); } });
  try {
    assert.doesNotThrow(() => first.acknowledge(token));
    first.release();
  } finally {
    Object.defineProperty(window, "localStorage", previous);
  }
  assert.equal(second.read(), null);
  assert.equal(Object.keys(window.localStorage)
    .some(key => window.localStorage.getItem(key)?.includes(token)), false);
});

test("an SDK backed by the same browser storage cannot clear its editor's browser record", () => {
  const sdk = {
    get: (key, fallback) => JSON.parse(window.localStorage.getItem(key)) ?? fallback,
    set: (key, value) => window.localStorage.setItem(key, JSON.stringify(value)),
    remove: key => window.localStorage.removeItem(key),
  };
  const repository = new DraftRepository(sdk, "local", "shared-physical-storage");
  const first = repository.bind("scope", "page");
  const second = repository.bind("scope", "page");
  const retained = first.put("Draft", "Original");
  first.release();
  assert.deepEqual(second.read(), retained);
});

test("a clean release allows another renderer without Web Locks to discard the draft", async () => {
  const sdk = storage();
  const first = new DraftRepository(sdk, "local", "clean-release").bind("scope", "page");
  const retained = first.put("Draft", "Original");
  first.release();
  const { DraftRepository: ReloadedRepository } = await import("../../frontend/drafts.mjs?clean-release");
  const reloaded = new ReloadedRepository(sdk, "local", "clean-release").bind("scope", "page");
  assert.deepEqual(reloaded.read(), retained);
  await reloaded.discard(retained.token);
  assert.equal(reloaded.read(), null);
});

test("acknowledging a fallback save retires the older browser draft when access returns", () => {
  const repository = new DraftRepository(storage(), "local", "storage-failover");
  const first = repository.bind("scope", "page"), second = repository.bind("scope", "page");
  const previous = Object.getOwnPropertyDescriptor(window, "localStorage");
  first.put("Older browser draft", "Original");
  Object.defineProperty(window, "localStorage", { configurable: true,
    get() { throw new window.DOMException("Storage denied", "SecurityError"); } });
  try {
    const saved = first.put("Latest SDK draft", "Original");
    first.acknowledge(saved.token);
  } finally {
    Object.defineProperty(window, "localStorage", previous);
    first.release();
  }
  assert.equal(second.read(), null);
});

test("opening another editor during a live save leaves its draft with the original editor", async () => {
  await act(async () => { switchConnection("local"); switchProfile("autosave-live-owner"); });
  const f = fixture({ pending: true });
  await mount(f.ctx);
  await type("First view in-flight");
  await tick(750);
  const container = document.createElement("div");
  document.body.append(container);
  const second = createRoot(container);
  try {
    await act(async () => second.render(h(Workspace, { ctx: { ...f.ctx } })));
    await tick();
    const page = [...container.querySelectorAll("button")].find(node => node.textContent === "Draft page");
    await act(async () => page.click());
    await tick();
    assert.equal(container.querySelector("[contenteditable=true]").textContent, "Saved text");
    assert.doesNotMatch(container.textContent, /Recoverable draft retained/);
    assert.equal(document.querySelector("#app .ws-editor").textContent, "First view in-flight");

    await act(async () => root.render(null));
    await act(async () => f.release());
    await tick();
    await mount(f.ctx);
    assert.ok([...document.querySelectorAll("#app button")].find(node => node.textContent === "Recover draft"));
  } finally {
    await act(async () => second.unmount());
    container.remove();
  }
});

test("a newer local edit uses the preceding acknowledged save as its preimage", async () => {
  await act(async () => { switchConnection("local"); switchProfile("autosave-queue"); });
  const f = fixture({ pending: true, guardContent: true });
  await mount(f.ctx);
  await type("First edit");
  await tick(750);
  await type("Second edit");
  await tick(750);
  await act(async () => f.release());
  await tick();
  const writes = f.calls.filter(c => c.op === "update_item");
  assert.equal(writes.length, 2);
  assert.equal(writes[1].payload.expected_content, "<p>First edit</p>");
  await act(async () => f.release());
  await tick();
  assert.equal(f.snapshot().items[0].content, "<p>Second edit</p>");
  await click("Home");
  assert.equal(button("Recover draft: Draft page"), undefined);
});

test("a lost reply is reconciled against canonical HTML before saving the queued edit", async () => {
  await act(async () => { switchConnection("local"); switchProfile("autosave-lost-reply"); });
  const f = fixture({ pending: true, guardContent: true, loseSave: true });
  await mount(f.ctx);
  const editor = document.querySelector("[contenteditable]");
  await act(async () => {
    editor.innerHTML = "<p><b>First edit</b></p>";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  await tick(750);
  await type("Second edit");
  await tick(750);
  await act(async () => f.release());
  await tick();
  const writes = f.calls.filter(c => c.op === "update_item");
  assert.equal(writes.length, 2);
  const check = f.calls.find(c => c.op === "check_page_content");
  assert.equal(check.payload.content, writes[0].payload.patch.content);
  assert.equal(writes[1].payload.expected_content, "<p><strong>First edit</strong></p>");
  await act(async () => f.release());
  await tick();
  assert.equal(f.snapshot().items[0].content, "<p>Second edit</p>");
  assert.equal(button("Replace saved content"), undefined);
});


test("failed rename survives a source switch without writing the new profile", async () => {
  await act(async () => { switchConnection("local"); switchProfile("title-source-a"); });
  const f = fixture({ rejectTitle: true });
  await mount(f.ctx);
  await act(async () => {
    const title = document.querySelector('[aria-label="Page title"]');
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(title, "Retained rename");
    title.dispatchEvent(new Event("input", { bubbles: true }));
    title.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Home");
  assert.match(document.body.textContent, /Title not saved/);
  assert.equal(document.querySelector('[aria-label="Page title"]').value, "Retained rename");
  await act(async () => switchProfile("title-source-b")); await tick();
  assert.doesNotMatch(document.body.textContent, /Recover title: Draft page/);
  assert.equal(f.calls.filter(c => c.key === "local/title-source-b" && c.op === "update_item").length, 0);
  await act(async () => switchProfile("title-source-a")); await tick();
  await click("Recover title: Draft page");
  assert.ok(button("Recover title"));
  assert.equal(document.querySelector('[aria-label="Page title"]').value, "Draft page");
  f.allowTitle(); await click("Recover title"); await tick();
  assert.equal(f.snapshot().items[0].title, "Retained rename");
  assert.equal(document.querySelector('[aria-label="Page title"]').value, "Retained rename");
  await click("Home");
  assert.doesNotMatch(document.body.textContent, /Recover title:/);
});
