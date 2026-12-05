const STORAGE_KEY = 'dsh.document-view.v1';
const clampRatio = value => Number.isFinite(value) ? Math.max(0.2, Math.min(0.65, value)) : 0.35;

export function isDocument(address) {
  if (typeof address !== 'string' || !address) return false;
  if (address.startsWith('dsh-resource://file/')) return true;
  // HTML previews may open under a viewer address that is not a session file
  // address (absolute path, http URL, blob URL, ...). Recognize them by the
  // .html/.htm extension anywhere in the address so the split layout applies.
  const clean = address.split(/[?#]/, 1)[0];
  return /\.(?:html|htm)$/i.test(clean) || /\.(?:html|htm)[\\/]/i.test(clean);
}

export function solveColumns(width, sidebar, ratio) {
  width = Math.max(0, Number.isFinite(width) ? width : 0);
  sidebar = Math.max(0, Math.min(width, Number.isFinite(sidebar) ? sidebar : 0));
  const available = width - sidebar;
  if (available < 760) return { sidebar, document: available, chat: 0, narrow: true };
  const chat = Math.round(Math.max(400, Math.min(available - 360, available * clampRatio(ratio))));
  return { sidebar, document: available - chat, chat, narrow: false };
}

export class CollaborationState {
  constructor(storage) {
    this.storage = storage;
    this.auto = true;
    this.sessions = Object.create(null);
    this.counts = new Map();
    this.dirty = new Set();
    try {
      const saved = JSON.parse(storage?.getItem(STORAGE_KEY) || '{}');
      // `autoSource: 'user'` records a deliberate click on the checkbox. Older
      // records only stored the boolean, and an old save bug could persist
      // `false` without anybody clicking, so a legacy record keeps the shipped
      // default (on) until the user sets it again.
      this.auto = saved.autoSource === 'user' ? saved.auto !== false : true;
      for (const [id, value] of Object.entries(saved.sessions || {})) {
        if (!value || typeof value !== 'object') continue;
        this.sessions[id] = {
          enabled: value.enabled === true,
          ratio: clampRatio(value.ratio),
          // autoEntered / suppressed are deliberately NOT restored: they mean
          // "the user declined auto-entry during this run" (user 2026-12-05).
          // Persisting them kept a single historical manual-off suppressing
          // auto-entry forever, so collaboration looked stuck on off.
        };
      }
    } catch { /* Storage corruption must never block the shell. */ }
  }
  session(id) {
    return this.sessions[id] ||= { enabled: false, ratio: 0.35 };
  }
  // Merge with what other windows already saved: only the flags this window
  // changed override the stored value, so two windows on different sessions
  // no longer erase each other.
  save() {
    if (!this.storage) return false;
    try {
      let remote = {};
      try { remote = JSON.parse(this.storage.getItem(STORAGE_KEY) || '{}'); } catch { /* treat as empty */ }
      const sessions = { ...(remote.sessions || {}) };
      // Absent means "never touched" and must keep the documented default (on).
      // Writing `remote.auto === true` here silently persisted `false` whenever any
      // other edit (a dragged divider) triggered a save, which turned the
      // auto-enter toggle off by itself.
      let auto = remote.auto !== false;
      let autoSource = remote.autoSource === 'user' ? 'user' : undefined;
      if (this.dirty.has('auto')) { auto = this.auto; autoSource = 'user'; }
      for (const id of this.dirty) {
        if (id === 'auto') continue;
        sessions[id] = this.session(id);
      }
      for (const [id, value] of Object.entries(this.sessions)) {
        if (!(id in sessions)) sessions[id] = value;
      }
      for (const [id, value] of Object.entries(remote.sessions || {})) {
        if (this.dirty.has(id) || !value || typeof value !== 'object') continue;
        this.sessions[id] = {
          enabled: value.enabled === true,
          ratio: clampRatio(value.ratio),
        };
      }
      this.storage.setItem(STORAGE_KEY, JSON.stringify({ auto, ...(autoSource ? { autoSource } : {}), sessions }));
      this.dirty.clear();
      return true;
    } catch { return false; }
  }
  // Adopt another window's write without dropping this window's pending edits.
  reload() {
    try {
      const remote = JSON.parse(this.storage?.getItem(STORAGE_KEY) || '{}');
      if (!this.dirty.has('auto')) this.auto = remote.autoSource === 'user' ? remote.auto !== false : true;
      const sessions = {};
      for (const [id, value] of Object.entries(remote.sessions || {})) {
        if (!value || typeof value !== 'object') continue;
        sessions[id] = {
          enabled: value.enabled === true,
          ratio: clampRatio(value.ratio),
        };
      }
      for (const id of this.dirty) if (id !== 'auto') sessions[id] = this.session(id);
      for (const [id, value] of Object.entries(this.sessions)) if (!(id in sessions)) sessions[id] = value;
      this.sessions = sessions;
    } catch { /* keep the current in-memory state */ }
  }
  toggle(id, address) {
    const session = this.session(id);
    session.enabled = !session.enabled;
    // A manual flip is the user's word for this session: switching it OFF also
    // stops the auto-enter above from flipping it back on at the next sync.
    if (!session.enabled) session.autoEntered = true;
    this.dirty.add(id);
    this.save();
  }
  observe(id, address, userGesture) {
    const session = this.session(id);
    // When auto mode is on, ANY deliberate open of a document (tab click, card
    // click, resource link) is itself a request to collaborate — even after a
    // previous manual off, a fresh open is a new intent (user 2026-12-05).
    if (this.auto && userGesture && isDocument(address) && !session.enabled) {
      session.enabled = true;
      session.autoEntered = true;
      this.dirty.add(id);
      this.save();
    }
  }
  // 「查看文档时自动进入协作模式」on + the AI just presented a document in the
  // conversation (a deliverable card / file mention appeared): enter
  // collaboration by itself — nobody has clicked the file yet. The one-shot
  // marker is per RUN, not persisted (user 2026-12-05): a manual off during
  // this run stays off until the next document intent, and a restart starts
  // clean — it must not resurrect an old decline.
  autoEnter(id) {
    if (!this.auto || !id) return false;
    const session = this.session(id);
    if (session.enabled || session.autoEntered === true) return false;
    session.enabled = true;
    session.autoEntered = true;
    this.dirty.add(id);
    this.save();
    return true;
  }
  observeCount(id, count) {
    const previous = this.counts.get(id);
    this.counts.set(id, count);
    if (previous > 0 && count === 0) {
      this.session(id).enabled = false;
      this.dirty.add(id);
      this.save();
      return;
    }
    // 「查看文档时自动进入协作模式」on and the session's documents just went
    // from none to some (the AI wrote the file; nobody clicked it yet): enter
    // collaboration by itself. The one-shot marker is per run — see autoEnter.
    if (previous !== undefined && count > 0 && this.auto
      && !this.session(id).enabled && this.session(id).autoEntered !== true) {
      const session = this.session(id);
      session.enabled = true;
      session.autoEntered = true;
      this.dirty.add(id);
      this.save();
    }
  }
  setAuto(value) { this.auto = value === true; this.dirty.add('auto'); this.save(); }
  setRatio(id, value, persist = true) {
    const session = this.session(id), ratio = clampRatio(value);
    if (session.ratio === ratio) return;
    session.ratio = ratio;
    // Dragging commits on pointer-up, so the id must stay dirty until then.
    this.dirty.add(id);
    if (persist) this.save();
  }
}
