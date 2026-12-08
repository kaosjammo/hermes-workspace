const draftLeaseMs = 120_000;
const liveEditors = new Set();
const pendingAcknowledgements = new Map();

function retryAcknowledgements(prefix) {
  for (const [key, clean] of pendingAcknowledgements) {
    if (!key.startsWith(prefix)) continue;
    try {
      clean();
      pendingAcknowledgements.delete(key);
    } catch {}
  }
}

/** Recovery buffers only. The server remains authoritative; opening never writes a draft. */
export class DraftRepository {
  constructor(storage, connectionId, profile) {
    this.storage = storage;
    this.connectionId = connectionId;
    this.profile = profile;
  }
  key(scopeId, field = "content") {
    if (!scopeId || !this.connectionId || !this.profile)
      throw new Error("Draft source is unavailable.");
    const prefix = { content: "recovery-drafts", title: "recovery-titles", property: "recovery-properties", discussion: "recovery-discussions" }[field];
    if (!prefix) throw new Error("Unknown recovery field.");
    return `${prefix}:v1:${JSON.stringify([this.connectionId, this.profile, scopeId])}`;
  }
  listLegacy(scopeId, field) {
    const entries = this.storage.get(this.key(scopeId, field), []);
    return Array.isArray(entries) ? entries.filter(entry =>
      entry?.version === 1 && entry.connection_id === this.connectionId &&
      entry.profile === this.profile && entry.scope_id === scopeId &&
      typeof entry.item_id === "string" && typeof entry.token === "string" &&
      (field === "property" ? typeof entry.property_id === "string" && Object.hasOwn(entry, "value") :
        field === "discussion" ? entry.draft && typeof entry.draft === "object" && !Array.isArray(entry.draft) :
          typeof entry[field === "title" ? "title" : "html"] === "string")) : [];
  }
  contentPrefix(scopeId) {
    // The SDK store exposes no key enumeration or cross-window transaction.
    // Keep each browser editor's record in its own namespaced storage slot.
    return `hermes.workspace.document-draft.v2:${JSON.stringify([this.connectionId, this.profile, scopeId])}:`;
  }
  sdkOwners(prefix) {
    const owners = this.storage.get(`${prefix}sdk-directory`, []);
    return Array.isArray(owners) ? owners.filter(owner => typeof owner === "string") : [];
  }
  listContent(scopeId) {
    const prefix = this.contentPrefix(scopeId);
    const sdk = new Map(this.sdkOwners(prefix).flatMap(owner => {
      const entry = this.storage.get(`${prefix}${owner}:sdk-record`, null);
      return entry?.version === 2 && entry.owner === owner ? [[owner, entry]] : [];
    }));
    const records = [...sdk.values()].filter(entry => !entry.retired);
    let local;
    try { local = window.localStorage; } catch { return records; }
    return [...records, ...Object.keys(local).filter(key => key.startsWith(prefix)).flatMap(key => {
      try {
        const entry = JSON.parse(local.getItem(key));
        return entry?.version === 2 && typeof entry.item_id === "string" &&
          typeof entry.token === "string" && typeof entry.html === "string" &&
          key === prefix + entry.owner && !sdk.has(entry.owner) ? [entry] : [];
      } catch {
        return [];
      }
    })];
  }
  available(scopeId, entry, owner) {
    if (entry.version !== 2)
      return !liveEditors.has(`${this.contentPrefix(scopeId)}legacy:${entry.item_id}`);
    if (entry.owner === owner) return true;
    const slot = this.contentPrefix(scopeId) + entry.owner;
    return !liveEditors.has(slot) && !(Number(this.lease(slot, entry)) > Date.now());
  }
  lease(slot, entry) {
    return entry.storage_kind === "sdk" ? this.storage.get(`${slot}:sdk-active`, null)
      : window.localStorage.getItem(`${slot}:active`);
  }
  recoverable(scopeId, field) {
    const legacy = this.listLegacy(scopeId, field);
    if (field !== "content") return legacy;
    try {
      return this.contentEntries(scopeId).filter(entry => this.available(scopeId, entry));
    } catch {
      return legacy;
    }
  }
  contentEntries(scopeId) {
    const prefix = this.contentPrefix(scopeId);
    retryAcknowledgements(prefix);
    return [...this.listLegacy(scopeId, "content"), ...this.listContent(scopeId)]
      .filter(entry => !pendingAcknowledgements.has(prefix + entry.token));
  }
  bindContent(scopeId, itemId) {
    const prefix = this.contentPrefix(scopeId), owner = crypto.randomUUID(), slot = prefix + owner;
    const sdkSlot = `${slot}:sdk-record`, sdkLease = `${slot}:sdk-active`;
    const entries = () => this.contentEntries(scopeId).filter(entry => entry.item_id === itemId);
    const registerSdkOwner = () => {
      const owners = this.sdkOwners(prefix);
      if (!owners.includes(owner)) this.storage.set(`${prefix}sdk-directory`, [...owners, owner]);
      if (!this.sdkOwners(prefix).includes(owner)) throw new Error("Draft recovery could not be retained.");
    };
    const directoryOperation = action => window.navigator.locks
      ? window.navigator.locks.request(`${prefix}sdk-directory`, action) : action();
    let closed = false;
    const prepare = () => {
      closed = false;
      try {
        const registration = directoryOperation(registerSdkOwner);
        return registration?.catch(() => {});
      } catch {}
    };
    const renew = () => {
      retryAcknowledgements(prefix);
      if (closed) return;
      activate();
      const expires = Date.now() + draftLeaseMs;
      try { window.localStorage.setItem(`${slot}:active`, String(expires)); } catch {}
      if (this.storage.get(sdkSlot, null)) this.storage.set(sdkLease, expires);
    };
    let deactivate, lockVerified = false, claimedDraft;
    const releaseClaim = () => {
      if (!claimedDraft) return;
      liveEditors.delete(claimedDraft.key);
      claimedDraft.done();
      claimedDraft = undefined;
    };
    const markLock = verified => {
      lockVerified = verified;
      const sdkEntry = this.storage.get(sdkSlot, null);
      if (sdkEntry) this.storage.set(sdkSlot, { ...sdkEntry, lock_verified: verified });
      try {
        const local = window.localStorage;
        const entry = JSON.parse(local.getItem(slot));
        if (entry) local.setItem(slot, JSON.stringify({ ...entry, lock_verified: verified }));
      } catch {}
    };
    const activate = () => {
      if (deactivate) return;
      liveEditors.add(slot);
      markLock(false);
      let release;
      const active = new Promise(resolve => { release = resolve; });
      deactivate = () => {
        release();
        liveEditors.delete(slot);
        deactivate = undefined;
        try {
          if (window.localStorage.getItem(slot)) window.localStorage.setItem(`${slot}:active`, "0");
          else window.localStorage.removeItem(`${slot}:active`);
        } catch {}
        try { if (this.storage.get(sdkSlot, null)) this.storage.set(sdkLease, 0); } catch {}
      };
      const releaseThisActivation = deactivate;
      void window.navigator.locks?.request(slot, () => {
        if (deactivate !== releaseThisActivation) return;
        markLock(true);
        return active;
      }).catch(() => {});
    };
    const remove = entry => {
      if (entry.storage_kind === "sdk") {
        const browserKey = prefix + entry.owner;
        const sdkKey = `${browserKey}:sdk-record`;
        try {
          window.localStorage.removeItem(browserKey);
          if (window.localStorage.getItem(browserKey) !== null) throw new Error("Browser record remains.");
          this.storage.remove(sdkKey);
        } catch {
          // An older browser copy can reappear when access returns. Retire it
          // without keeping the acknowledged draft text in SDK storage.
          this.storage.set(sdkKey, { version: 2, owner: entry.owner, retired: true });
        }
      }
      else if (entry.version === 2) window.localStorage.removeItem(prefix + entry.owner);
      else this.storage.set(this.key(scopeId),
        this.listLegacy(scopeId, "content").filter(old => old.token !== entry.token));
    };
    const withDraft = async (token, change) => {
      if (!token) return change();
      const entry = entries().find(draft => draft.token === token);
      if (!entry) throw new Error("This recovery draft changed. Reopen the page to review it.");
      if (claimedDraft?.entry.token === token) return change(entry, true);
      const key = prefix + (entry.owner ?? `legacy:${entry.item_id}`);
      if (!this.available(scopeId, entry, owner)) throw new Error("This draft is open in another editor.");
      const apply = (canRemove = true) => {
        if (!entries().some(draft => draft.token === token))
          throw new Error("This recovery draft changed. Reopen the page to review it.");
        return change(entry, canRemove);
      };
      if (entry.owner === owner) return apply();
      const hold = entry => new Promise(done => {
        liveEditors.add(key);
        claimedDraft = { entry, key, done };
      });
      const lease = entry.version === 2 ? this.lease(key, entry) : null;
      const released = lease === 0 || lease === "0";
      if (!window.navigator.locks) {
        liveEditors.add(key);
        try {
          const result = await apply(entry.version !== 2 || released);
          return result;
        } finally {
          if (claimedDraft?.key !== key) liveEditors.delete(key);
        }
      }
      if (entry.version === 2 && !entry.lock_verified && !released) return apply(false);
      const activation = deactivate;
      return new Promise((resolve, reject) => {
        window.navigator.locks.request(key, { ifAvailable: true }, async lock => {
          if (!lock) throw new Error("This draft is open in another editor.");
          const result = await apply();
          if (result?.token === token && (closed || activation !== deactivate)) {
            resolve({ ...result, token: undefined });
            return;
          }
          resolve(result);
          if (result?.token === token) return hold(result);
        }).catch(reject);
      });
    };
    const put = (html, baseHtml, baseEpoch) => {
      renew();
      if (claimedDraft) {
        const previous = claimedDraft.entry;
        const entry = { ...previous, html, base_html: baseHtml,
          ...(baseEpoch === undefined ? {} : { base_epoch: baseEpoch }),
          token: crypto.randomUUID(),
          updated_at: new Date().toISOString() };
        try {
          if (previous.version === 1) {
            this.storage.set(this.key(scopeId), this.listLegacy(scopeId, "content")
              .map(old => old.token === previous.token ? entry : old));
          } else if (previous.storage_kind === "sdk") {
            this.storage.set(`${prefix}${previous.owner}:sdk-record`, entry);
          } else {
            window.localStorage.setItem(prefix + previous.owner, JSON.stringify(entry));
          }
          if (entries().find(candidate => candidate.token === entry.token)?.html === html) {
            claimedDraft.entry = entry;
            return entry;
          }
        } catch {}
      }
      const entry = { version: 2, item_id: itemId, owner, html, base_html: baseHtml,
        lock_verified: lockVerified,
        ...(baseEpoch === undefined ? {} : { base_epoch: baseEpoch }),
        token: crypto.randomUUID(), updated_at: new Date().toISOString() };
      try {
        window.localStorage.setItem(slot, JSON.stringify(entry));
        if (JSON.parse(window.localStorage.getItem(slot))?.token === entry.token) {
          if (this.storage.get(sdkSlot, null)) this.storage.remove(sdkSlot);
          if (closed) window.localStorage.setItem(`${slot}:active`, "0");
          if (claimedDraft) acknowledge(claimedDraft.entry.token);
          return entry;
        }
      } catch {}
      const writeFallback = () => {
        const fallback = { ...entry, storage_kind: "sdk" };
        this.storage.set(sdkLease, closed ? 0 : Date.now() + draftLeaseMs);
        this.storage.set(sdkSlot, fallback);
        if (this.storage.get(sdkSlot, null)?.token !== entry.token)
          throw new Error("Draft recovery could not be retained. Copy the text before leaving this page.");
        if (claimedDraft) acknowledge(claimedDraft.entry.token);
        return fallback;
      };
      if (this.sdkOwners(prefix).includes(owner)) return writeFallback();
      return directoryOperation(() => {
        registerSdkOwner();
        return writeFallback();
      });
    };
    const acknowledge = token => {
      if (!token) return;
      const adopted = claimedDraft?.entry.token === token ? claimedDraft.entry : null;
      const matches = entry => entry?.token === token && (!adopted ||
        (entry.updated_at === adopted.updated_at && entry.html === adopted.html && entry.base_html === adopted.base_html));
      const clean = () => {
        if (adopted?.version === 1) {
          if (this.listLegacy(scopeId, "content").some(matches)) remove(adopted);
          return;
        }
        const browserKey = adopted ? prefix + adopted.owner : slot;
        const sdk = this.storage.get(`${browserKey}:sdk-record`, null);
        if (matches(sdk)) return remove(sdk);
        if (matches(JSON.parse(window.localStorage.getItem(browserKey))))
          window.localStorage.removeItem(browserKey);
      };
      try {
        clean();
      } catch {
        pendingAcknowledgements.set(prefix + token, clean);
      } finally {
        if (adopted) releaseClaim();
      }
    };
    return {
      read: () => {
        try {
          return entries().filter(entry => this.available(scopeId, entry, owner))
            .sort((a, b) => b.updated_at?.localeCompare(a.updated_at ?? "") || 0)[0] ?? null;
        } catch {
          return this.listLegacy(scopeId, "content").findLast(entry =>
            entry.item_id === itemId && !pendingAcknowledgements.has(prefix + entry.token)) ?? null;
        }
      },
      prepare,
      resume: () => { closed = false; },
      put,
      renew,
      release: () => {
        closed = true;
        releaseClaim();
        deactivate?.();
        const removeReservation = () => {
          if (!closed || this.storage.get(sdkSlot, null)) return;
          const owners = this.sdkOwners(prefix);
          if (owners.includes(owner)) this.storage.set(`${prefix}sdk-directory`, owners.filter(id => id !== owner));
        };
        try { void directoryOperation(removeReservation)?.catch(() => {}); } catch {}
      },
      recover: (token, html, baseHtml, baseEpoch) => {
        activate();
        return withDraft(token, async (entry, canRemove) => {
          if (!deactivate) throw new Error("Reopen the page to recover this draft.");
          let retained;
          try {
            retained = await put(html, baseHtml, baseEpoch);
          } catch (error) {
            // The original record stays put when a second copy cannot fit.
            // Hold its lock until the guarded save acknowledges this draft.
            if (entry) return canRemove && (entry.owner === owner || window.navigator.locks)
              ? entry : { ...entry, token: undefined };
            throw error;
          }
          if (entry && canRemove && entry.owner !== owner &&
              claimedDraft?.entry.token !== retained.token && retained.token !== entry.token) remove(entry);
          return retained;
        });
      },
      acknowledge,
      discard: token => withDraft(token, (entry, canRemove) => {
        if (entry && !canRemove) throw new Error("Discard this draft from the original editor.");
        if (entry) remove(entry);
        if (claimedDraft?.entry.token === token) releaseClaim();
      }),
    };
  }
  bind(scopeId, itemId, field = "content", propertyId = "") {
    if (field === "content") return this.bindContent(scopeId, itemId);
    if (field === "property" && !propertyId) throw new Error("A property draft needs its column.");
    const matches = entry => entry.item_id === itemId && (field !== "property" || entry.property_id === propertyId);
    const read = () => this.listLegacy(scopeId, field).findLast(matches) ?? null;
    const remove = token => {
      this.storage.set(this.key(scopeId, field),
        this.listLegacy(scopeId, field).filter(entry => !matches(entry) || entry.token !== token));
    };
    return {
      read,
      put: (value, baseValue) => {
        const entries = this.listLegacy(scopeId, field);
        const payload = field === "title" ? { title: value, base_title: baseValue, field: "title" } :
          field === "property" ? { value: structuredClone(value), base_value: structuredClone(baseValue), property_id: propertyId, field: "property" } :
            { draft: structuredClone(value), field: "discussion" };
        const entry = { version: 1, connection_id: this.connectionId, profile: this.profile,
          scope_id: scopeId, item_id: itemId, ...payload, token: crypto.randomUUID(), updated_at: new Date().toISOString() };
        this.storage.set(this.key(scopeId, field), [...entries.filter(old => !matches(old)), entry]);
        if (read()?.token !== entry.token)
          throw new Error("Draft recovery could not be retained. Copy the text before leaving this page.");
        return entry;
      },
      acknowledge: remove,
      discard: (token = read()?.token) => remove(token),
    };
  }
}
