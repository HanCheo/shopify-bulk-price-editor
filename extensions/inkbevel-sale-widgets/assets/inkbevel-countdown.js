(function () {
  'use strict';

  if (window.__ibwCountdownInit) return;
  window.__ibwCountdownInit = true;

  var SELECTOR = '[data-ibw-countdown]';
  var DATE_RE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/i;
  var TZ_OFFSET_RE = /^([+-])(\d{2}):?(\d{2})$/;

  var activeEntries = new Map();
  var tickTimer = null;

  function pad2(num) {
    return num < 10 ? '0' + num : String(num);
  }

  function parseOffsetMinutes(offsetStr) {
    if (!offsetStr) return null;
    var trimmed = offsetStr.trim();
    if (trimmed === 'Z' || trimmed === 'z') return 0;
    var match = TZ_OFFSET_RE.exec(trimmed);
    if (!match) return null;
    var sign = match[1] === '-' ? -1 : 1;
    var hours = parseInt(match[2], 10);
    var mins = parseInt(match[3], 10);
    if (hours > 14 || mins > 59) return null;
    return sign * (hours * 60 + mins);
  }

  // shortcut: uses store offset from render time (no IANA tz in storefront Liquid); upgrade if Shopify exposes shop.timezone
  function parseEndTimestamp(raw, storeTz) {
    var value = (raw || '').trim();
    if (!value) return { state: 'empty', timestamp: null };

    var match = DATE_RE.exec(value);
    if (!match) return { state: 'invalid', timestamp: null };

    var year = parseInt(match[1], 10);
    var month = parseInt(match[2], 10);
    var day = parseInt(match[3], 10);
    var hasTime = match[4] !== undefined;
    var hour = hasTime ? parseInt(match[4], 10) : 23;
    var minute = hasTime ? parseInt(match[5], 10) : 59;
    var second = match[6] !== undefined ? parseInt(match[6], 10) : (hasTime ? 0 : 59);
    var explicitTz = match[7] || '';

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return { state: 'invalid', timestamp: null };
    }

    var check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return { state: 'invalid', timestamp: null };
    }

    var offsetMinutes = explicitTz ? parseOffsetMinutes(explicitTz) : parseOffsetMinutes(storeTz);
    if (explicitTz && offsetMinutes === null) {
      return { state: 'invalid', timestamp: null };
    }

    var timestamp = offsetMinutes !== null
      ? Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000
      : new Date(year, month - 1, day, hour, minute, second).getTime();

    return Number.isFinite(timestamp)
      ? { state: 'ok', timestamp: timestamp }
      : { state: 'invalid', timestamp: null };
  }

  function setUnits(nodes, days, hours, minutes, seconds) {
    if (nodes.days) nodes.days.textContent = pad2(days);
    if (nodes.hours) nodes.hours.textContent = pad2(hours);
    if (nodes.minutes) nodes.minutes.textContent = pad2(minutes);
    if (nodes.seconds) nodes.seconds.textContent = pad2(seconds);
  }

  function setEditorNote(noteEl, message) {
    if (!noteEl) return;
    if (message) {
      noteEl.textContent = message;
      noteEl.hidden = false;
    } else if (noteEl.dataset.defaultNote) {
      noteEl.textContent = noteEl.dataset.defaultNote;
      noteEl.hidden = false;
    } else {
      noteEl.hidden = true;
    }
  }

  function updateEntry(wrap, entry, now) {
    if (!wrap.isConnected) {
      activeEntries.delete(wrap);
      return;
    }

    var remainingMs = entry.timestamp - now;
    if (remainingMs <= 0) {
      activeEntries.delete(wrap);
      setUnits(entry.units, 0, 0, 0, 0);

      if (entry.showExpired && entry.expiredEl) {
        if (entry.headlineEl) entry.headlineEl.hidden = true;
        if (entry.gridEl) entry.gridEl.hidden = true;
        entry.expiredEl.hidden = false;
        wrap.hidden = false;
      } else if (entry.designMode) {
        if (entry.headlineEl) entry.headlineEl.hidden = false;
        if (entry.gridEl) entry.gridEl.hidden = false;
        if (entry.expiredEl) entry.expiredEl.hidden = true;
        setEditorNote(entry.noteEl, wrap.dataset.expiredNoteMsg || '');
        wrap.hidden = false;
      } else {
        wrap.hidden = true;
      }
      return;
    }

    var totalSeconds = Math.ceil(remainingMs / 1000);
    var days = Math.floor(totalSeconds / 86400);
    var hours = Math.floor((totalSeconds % 86400) / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;

    setUnits(entry.units, days, hours, minutes, seconds);
    if (entry.headlineEl) entry.headlineEl.hidden = false;
    if (entry.gridEl) entry.gridEl.hidden = false;
    if (entry.expiredEl) entry.expiredEl.hidden = true;
    wrap.hidden = false;
  }

  function tickAll() {
    var now = Date.now();
    activeEntries.forEach(function (entry, wrap) {
      updateEntry(wrap, entry, now);
    });
    if (activeEntries.size === 0 && tickTimer !== null) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function ensureTicker() {
    if (tickTimer === null && activeEntries.size > 0) {
      tickTimer = window.setInterval(tickAll, 1000);
    }
  }

  function initCountdown(wrap) {
    var designMode = wrap.dataset.designMode === 'true';
    var showExpired = wrap.dataset.showExpired === 'true';
    var headlineEl = wrap.querySelector('[data-ibw-headline]');
    var gridEl = wrap.querySelector('[data-ibw-grid]');
    var expiredEl = wrap.querySelector('[data-ibw-expired]');
    var noteEl = wrap.querySelector('[data-ibw-editor-note]');
    var units = {
      days: wrap.querySelector('[data-ibw-unit="days"]'),
      hours: wrap.querySelector('[data-ibw-unit="hours"]'),
      minutes: wrap.querySelector('[data-ibw-unit="minutes"]'),
      seconds: wrap.querySelector('[data-ibw-unit="seconds"]')
    };

    var parsed = parseEndTimestamp(wrap.dataset.endDatetime, wrap.dataset.storeTz);
    if (parsed.state !== 'ok') {
      activeEntries.delete(wrap);
      if (designMode) {
        setUnits(units, 2, 14, 36, 0);
        if (headlineEl) headlineEl.hidden = false;
        if (gridEl) gridEl.hidden = false;
        if (expiredEl) expiredEl.hidden = true;
        if (parsed.state === 'invalid') {
          setEditorNote(noteEl, wrap.dataset.invalidDateMsg || '');
        }
        wrap.hidden = false;
      } else {
        wrap.hidden = true;
      }
      return;
    }

    var entry = {
      timestamp: parsed.timestamp,
      designMode: designMode,
      showExpired: showExpired,
      headlineEl: headlineEl,
      gridEl: gridEl,
      expiredEl: expiredEl,
      noteEl: noteEl,
      units: units
    };

    activeEntries.set(wrap, entry);
    updateEntry(wrap, entry, Date.now());
    ensureTicker();
  }

  function scan(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var selfOrAncestor = scope.closest ? scope.closest(SELECTOR) : null;
    if (selfOrAncestor) {
      initCountdown(selfOrAncestor);
    }
    var nodes = scope.querySelectorAll(SELECTOR);
    for (var i = 0; i < nodes.length; i += 1) {
      initCountdown(nodes[i]);
    }
  }

  function cleanup(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.matches && root.matches(SELECTOR)) {
      activeEntries.delete(root);
    }
    var nodes = root.querySelectorAll(SELECTOR);
    for (var i = 0; i < nodes.length; i += 1) {
      activeEntries.delete(nodes[i]);
    }
    if (activeEntries.size === 0 && tickTimer !== null) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { scan(document); });
  } else {
    scan(document);
  }

  document.addEventListener('shopify:section:load', function (event) {
    scan(event.target);
  });

  document.addEventListener('shopify:block:select', function (event) {
    scan(event.target);
  });

  document.addEventListener('shopify:section:unload', function (event) {
    cleanup(event.target);
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && activeEntries.size > 0) {
      tickAll();
    }
  });
})();
