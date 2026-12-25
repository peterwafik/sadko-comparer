/* ============================================================================
   Ecwid product updates, worked through calmly.

   Ecwid sends one message per changed product, and a price import sends dozens
   a second. Each used to start its own work at once: a read of the product AND
   a re-read of every advert folder, about three calls to Ecwid per message.
   In a burst that left the server too busy to answer (two thirds of the
   messages timed out on 2026-12-24). Now:
     - a product waiting in line is read once, however many messages came
     - two are read at a time
     - the advert folders are read once, when the line is empty (and every
       `foldersMs` in a long burst), not once per product
     - the shop's product list, a full re-read, is refreshed at once for a
       single edit and at most every `changedMs` in a burst, then once at the end
   ========================================================================== */
export function createProductQueue({ apply, folders, changed, parallel = 2, foldersMs = 30000, changedMs = 5000, onError = () => {} }) {
  const waiting = new Map();               // product id -> latest message
  const running = new Set();
  let idle = null, wake = null, foldersAt = 0, dirty = false, sweeping = null;

  let toldAt = 0;
  function tell(now) {
    if (!now && Date.now() - toldAt < changedMs) return;      // the end of the line always tells
    toldAt = Date.now(); changed();
  }
  function sweep() {
    if (!sweeping) { dirty = false; foldersAt = Date.now();
      sweeping = Promise.resolve().then(folders).catch(onError).then(() => { sweeping = null; tell(true); pump(); }); }
    return sweeping;
  }
  function pump() {
    while (running.size < parallel) {
      /* the same product is never read twice at once: the older answer could land last */
      const next = [...waiting.keys()].find(id => !running.has(id));
      if (next === undefined) break;
      const ev = waiting.get(next); waiting.delete(next); running.add(next); dirty = true;
      Promise.resolve().then(() => apply(ev)).catch(onError).then(() => { running.delete(next); tell(false); pump(); });
    }
    if (dirty && !sweeping && ((!waiting.size && !running.size) || Date.now() - foldersAt > foldersMs)) sweep();
    if (!waiting.size && !running.size && !sweeping && !dirty && wake) { const w = wake; wake = idle = null; w(); }
  }
  return {
    /* resolves when the whole line, this message included, has been worked through */
    add(ev) {
      if (!waiting.size && !running.size && !sweeping) foldersAt = Date.now();
      waiting.set(String(ev.entityId), ev);
      if (!idle) idle = new Promise(ok => { wake = ok; });
      const p = idle; pump(); return p;
    },
    get size() { return waiting.size + running.size; },
  };
}
