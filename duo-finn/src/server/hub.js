// Pub/sub em memória para avisar os navegadores conectados (SSE) quando a casa muda
export function createHub() {
  const subs = new Map(); // householdId -> Set(fn)
  return {
    subscribe(hid, fn) {
      if (!subs.has(hid)) subs.set(hid, new Set());
      subs.get(hid).add(fn);
      return () => {
        const set = subs.get(hid);
        if (!set) return;
        set.delete(fn);
        if (!set.size) subs.delete(hid);
      };
    },
    publish(hid, seq) {
      for (const fn of subs.get(hid) || []) {
        try { fn(seq); } catch { /* conexão encerrada */ }
      }
    },
    count() {
      let n = 0;
      for (const s of subs.values()) n += s.size;
      return n;
    },
  };
}
