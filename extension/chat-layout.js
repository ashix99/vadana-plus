// The isolated storage bridge validates every incoming and outgoing layout.
(() => {
  'use strict';
  function read(value) {
    const result = {chat:value?.chat !== false, columns:value?.columns === true};
    for (const key of ['sideRatio','attendeesRatio','columnsRatio','membersRatio']) {
      const ratio = value?.[key];
      if (Number.isFinite(ratio) && ratio > 0 && ratio < 1) result[key] = ratio;
    }
    return result;
  }
  function parse(detail) {
    if (typeof detail !== 'string' || detail.length > 512) return null;
    try {
      const value = JSON.parse(detail);
      if (typeof value?.chat === 'boolean' && typeof value.columns === 'boolean') return read(value);
    } catch { /* Invalid events from the host page are ignored. */ }
    return null;
  }
  globalThis.VadanaChatLayout = Object.freeze({read,parse});
})();
