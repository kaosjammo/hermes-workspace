const draftLeaseMs = 120_000;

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
  list(scopeId, field = "content") {
    const entries = this.storage.get(this.key(scopeId, field), []);
    return Array.isArray(entries) ? entries.filter(entry =>
      entry?.version === 1 && entry.connection_id === this.connectionId &&
      entry.profile === this.profile && entry.scope_id === scopeId &&
      typeof entry.item_id === "string" && typeof entry.token === "string" &&
      (field === "property" ? typeof entry.property_id === "string" && Object.hasOwn(entry, "value") :
        field === "discussion" ? entry.draft && typeof entry.draft === "object" && !Array.isArray(entry.draft) :
          typeof entry[field === "title" ? "title" : "html"] === "string")) : [];
  }
  available(scopeId, entry, owner) {
    return !entry.owner || entry.owner === owner ||
      !(this.storage.get(this.leaseKey(scopeId, entry.owner), 0) > Date.now());
  }
  leaseKey(scopeId, owner) {
    return `${this.key(scopeId)}:editor:${owner}`;
  }
  recoverable(scopeId, field) {
    return this.list(scopeId, field).filter(entry => field !== "content" || this.available(scopeId, entry));
  }
  bind(scopeId, itemId, field = "content", propertyId = "") {
    if (field === "property" && !propertyId) throw new Error("A property draft needs its column.");
    const matches = entry => entry.item_id === itemId && (field !== "property" || entry.property_id === propertyId);
    const owner = field === "content" ? crypto.randomUUID() : undefined;
    const available = entry => field !== "content" || this.available(scopeId, entry, owner);
    const read = () => this.list(scopeId, field).findLast(entry => matches(entry) && available(entry)) ?? null;
    const remove = token => {
      const entries = this.list(scopeId, field);
      const entry = entries.find(candidate => matches(candidate) && candidate.token === token);
      if (!entry) return;
      if (!available(entry)) throw new Error("This draft is open in another editor.");
      this.storage.set(this.key(scopeId, field), entries.filter(candidate => candidate !== entry));
    };
    const renew = () => {
      if (owner) this.storage.set(this.leaseKey(scopeId, owner), Date.now() + draftLeaseMs);
    };
    return {
      read,
      renew,
      release: () => { if (owner) this.storage.remove?.(this.leaseKey(scopeId, owner)); },
      put: (value, baseValue, previousToken) => {
        const entries = this.list(scopeId, field);
        const previous = entries.find(entry => matches(entry) && entry.token === previousToken);
        if (previous && !available(previous)) throw new Error("This draft is open in another editor.");
        const payload = field === "title" ? { title: value, base_title: baseValue, field: "title" } :
          field === "property" ? { value: structuredClone(value), base_value: structuredClone(baseValue), property_id: propertyId, field: "property" } :
            field === "discussion" ? { draft: structuredClone(value), field: "discussion" } : { html: value, base_html: baseValue };
        const entry = { version: 1, connection_id: this.connectionId, profile: this.profile,
          scope_id: scopeId, item_id: itemId, ...payload, ...(owner ? { owner } : {}),
          token: crypto.randomUUID(), updated_at: new Date().toISOString() };
        // Concurrent editors of one page retain separate drafts. Other fields
        // keep their existing single recovery entry per item/property.
        const keep = old => !matches(old) || (field === "content" && old.token !== previousToken);
        renew();
        this.storage.set(this.key(scopeId, field), [...entries.filter(keep), entry]);
        if (!this.list(scopeId, field).some(saved => saved.token === entry.token))
          throw new Error("Draft recovery could not be retained. Copy the text before leaving this page.");
        return entry;
      },
      acknowledge: remove,
      discard: (token = read()?.token) => remove(token),
    };
  }
}
