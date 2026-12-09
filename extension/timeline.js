/* Recorded-event map. No media is fetched, decoded, saved or analyzed here. */
(() => {
  'use strict';
  const CONTENT = 'FtContent';
  const array = value => value == null ? [] : Array.isArray(value) ? value : Object.values(value);
  const number = value => typeof value === 'number' && Number.isFinite(value);
  function shareEvent(event, id) {
    const method = event.eventName;
    if (!['setContentSo', 'setControlsSo'].includes(method)) return null;
    const changes = array(event.params?.[0]);
    const data = {};
    for (const change of changes) {
      if (method === 'setContentSo' && change.name === 'ctID') data.content = change.code === 'delete' ? -1 : change.newValue;
      if (method === 'setControlsSo' && change.name === 'wbOn') data.board = change.code === 'delete' ? false : change.newValue;
    }
    return Object.keys(data).length ? { time: event.time / 1000, kind: 'share', id: String(id), data } : null;
  }
  function build({ index = [], pods = {}, ready = false, broken = false, start = 0, end = 0 }) {
    if (!number(start) || !number(end) || end <= start) return [];
    const events = [];
    let order = 0;
    for (const entry of index) {
      const header = entry[0];
      if (!header || typeof header !== 'object' || !number(header.time)) continue;
      events.push({ time: header.time / 1000, kind: 'main', name: header.name, args: array(entry).slice(1), order: order++ });
    }
    for (const [id, pod] of Object.entries(pods)) for (const event of pod.events || []) {
      if (event && number(event.time)) events.push({ ...event, id, order: order++ });
    }
    events.sort((a, b) => a.time - b.time || a.order - b.order);
    const audio = new Set(), layouts = new Map(), types = new Map(), shares = new Map();
    let layout, audioUnknown = false, layoutKnown = false;
    const share = id => {
      if (!shares.has(id)) shares.set(id, { content: null, board: false, seen: false });
      return shares.get(id);
    };
    const setLayout = (id, data) => {
      const modules = new Map();
      for (const [podId, p] of Object.entries(data?.modules || {})) if (p && p !== -1) {
        modules.set(podId, true);
        if (p.indexInfo?.type) types.set(podId, p.indexInfo.type);
      }
      layouts.set(String(id), modules);
    };
    function apply(event) {
      if (event.kind === 'share') {
        const s = share(event.id);
        if ('content' in event.data) { s.content = number(event.data.content) ? event.data.content : null; s.seen = true; }
        if ('board' in event.data) s.board = typeof event.data.board === 'boolean' ? event.data.board : null;
        return;
      }
      const { name, args: a } = event;
      if (name === 'layoutManagerSerialized') {
        layouts.clear();
        for (const [id, l] of Object.entries(a[0]?.layouts || {})) setLayout(id, l);
        layout = String(a[0]?.savedState?.roomLayoutID);
        layoutKnown = layouts.has(layout);
      } else if (name === 'podManagerSerialized') {
        for (const [id, p] of Object.entries(a[0]?.pods || {})) if (p?.type) types.set(id, p.type);
      } else if (name === 'roomLayoutChanged') {
        layout = String(a[0]); layoutKnown = layouts.has(layout);
      } else if (name === 'layoutAdded') {
        layouts.set(String(a[0]), new Map());
      } else if (name === 'layoutRemoved') {
        layouts.delete(String(a[0])); if (layout === String(a[0])) layoutKnown = false;
      } else if (name === 'podCreated') {
        if (a[1]?.type) types.set(String(a[0]), a[1].type);
      } else if (name === 'podDestroyed') {
        for (const modules of layouts.values()) modules.delete(String(a[0]));
      } else if (name === 'podAdded') {
        const l = layouts.get(String(a[0]));
        l?.set(String(a[1]), true);
        if (a[2]?.indexInfo?.type) types.set(String(a[1]), a[2].indexInfo.type);
      } else if (name === 'podRemoved') {
        layouts.get(String(a[0]))?.delete(String(a[1]));
      } else if (name === 'podSwitched') {
        const l = layouts.get(String(a[0]));
        l?.delete(String(a[1])); l?.set(String(a[2]), true);
      } else if (name === 'VoipId_Mainstream' || name === 'UVId_Mainstream') {
        const id = `${name}:${a[1]?.[0]}`;
        if (a[0] === 'playStream') {
          if (name === 'UVId_Mainstream') for (const key of audio) if (key.startsWith(name + ':')) audio.delete(key);
          audio.add(id);
        } else if (a[0] === 'stopStream') audio.delete(id);
        else if (!['__registerSo__'].includes(a[0])) audioUnknown = true;
      } else if (name === 'telephonyRecordingStarted') audio.add('telephony');
      else if (name === 'telephonyRecordingStopped') audio.delete('telephony');
      else if (name === 'StreamManagerId_Mainstream') {
        const desc = a[1]?.[0], id = String(desc?.streamId);
        if (a[0] === 'streamRemoved') {
          for (const key of audio) if (key.endsWith(':' + id)) audio.delete(key);
        }
      }
    }
    function state() {
      const sound = ready && !broken ? (audio.size > 0 ? true : audioUnknown ? null : false) : null;
      let picture = ready && !broken && layoutKnown ? false : null;
      if (picture !== null) for (const id of layouts.get(layout)?.keys() || []) {
        if (types.get(id) !== CONTENT) continue;
        const pod = pods[id], s = shares.get(id);
        if (!pod?.complete || !s?.seen || s.content === null || s.board === null) {
          if (picture !== true) picture = null;
        } else if (s.content >= 0 || s.board === true) picture = true;
      }
      const kind = sound === null || picture === null ? 'unknown' : sound ? picture ? 'both' : 'audio' : picture ? 'video' : 'none';
      return { audio: sound, video: picture, kind };
    }
    const result = [];
    let cursor = start;
    function emit(until) {
      if (until <= cursor) return;
      const s = state(), previous = result[result.length - 1];
      if (previous && previous.audio === s.audio && previous.video === s.video) previous.end = until;
      else result.push({ start: cursor, end: until, ...s });
      cursor = until;
    }
    let i = 0;
    while (i < events.length) {
      const time = events[i].time;
      if (time > end) break;
      if (time > start) emit(time);
      do { apply(events[i++]); } while (i < events.length && events[i].time === time);
    }
    emit(end);
    return result;
  }
  function project(segments, start, end, toEdited = x => x) {
    const left = toEdited(start), right = toEdited(end), length = right - left;
    if (!number(left) || !number(right) || length <= 0) return [];
    const result = [];
    for (const segment of segments) {
      const a = Math.max(0, Math.min(1, (toEdited(segment.start) - left) / length));
      const b = Math.max(0, Math.min(1, (toEdited(segment.end) - left) / length));
      if (!number(a) || !number(b) || b <= a) continue;
      const prev = result[result.length - 1];
      if (prev?.kind === segment.kind && Math.abs(prev.right - a) < 1e-7) prev.right = b;
      else result.push({ left: a, right: b, kind: segment.kind });
    }
    return result;
  }
  function createCollector() {
    const savedPods = {};
    return c => {
      for (const [id, p] of Object.entries(c.podStreamHandlerFactory?.podPlaybackTable || {})) {
        if (!p.psc || !Array.isArray(p.psc.eventQ)) continue;
        const events = p.psc.eventQ.map(e => shareEvent(e, id)).filter(Boolean);
        if (!events.length) continue;
        const previous = savedPods[id];
        if (!previous || events.length >= previous.events.length) savedPods[id] = { events, complete: p.psc.eventQBuffering === false };
      }
      const m = c.playbackMgr;
      return { index: m?.indexInfo || [], pods: savedPods,
        ready: m?.indexStreamHandler?.indexLoaded === true,
        broken: m?.indexStreamHandler?.brokenData === true || m?.isc?.brokenData === true,
        start: Number(c.recordingStartTime) || 0,
        end: Number(c.recordingStopTime) || Number(c.archiveDuration) || 0 };
    };
  }
  window.VadanaTimeline = { build, project, createCollector };
})();
