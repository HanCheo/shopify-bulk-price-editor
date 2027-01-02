(function () {
  const SUPPORTED_LANGS = ['en', 'ko', 'ja', 'de', 'fr', 'es'];

  // Populate once Shopify App Store listing URL is live to flip install CTAs in one line.
  const SHOPIFY_APP_STORE_URL = '';

  const ASSET_VER = '8';
  const SCRIPT_BASE = (document.currentScript && document.currentScript.src)
    ? new URL('.', document.currentScript.src).href
    : new URL('/', window.location.href).href;

  const PAYMENT_FEE_PCT = 0.029;
  const PAYMENT_FEE_FIXED = 0.3;
  const NET_MARGIN_FLOOR_PCT = 48;

  const BASE_SKUS = [
    { sku: 'IB-101-1', name: 'Merino Crewneck Knit', variant: 'M / Charcoal', cost: 46, price: 128 },
    { sku: 'IB-102-1', name: 'Waxed Field Jacket', variant: 'L / Olive', cost: 92, price: 248 },
    { sku: 'IB-103-1', name: 'Selvedge Straight Denim', variant: '32x32 / Indigo', cost: 58, price: 165 },
    { sku: 'IB-108-1', name: 'Goose-Neck Stovetop Kettle', variant: '0.9L / Matte Black', cost: 42, price: 115 },
    { sku: 'IB-121-1', name: 'Carbon-Plate Tempo Trainer', variant: 'US 10 / Volt', cost: 74, price: 198 },
    { sku: 'IB-131-1', name: 'Suede Chelsea Boot', variant: 'US 10 / Snuff', cost: 96, price: 235 }
  ];

  const PLAN_PRICES = {
    monthly: { free: '$0', growth: '$9.99', pro: '$19.99', scale: '$39.99' },
    annual: { free: '$0', growth: '$7.00', pro: '$14.00', scale: '$28.00' }
  };
  const PLAN_ANNUAL_TOTALS = { growth: '$84', pro: '$168', scale: '$336' };

  const localeCache = {};
  const langListeners = [];
  let currentLang = 'en';
  let loadSeq = 0;
  let liveItems = BASE_SKUS.map((x) => ({ ...x, compareAt: null }));
  let snapshots = [];
  let liveLedger = [];
  let activeRule = 'flash20';
  let lastStatus = { kind: 'ready' };
  let billingInterval = 'annual';
  let activeDays = [false, false, false, false, true, true, true];
  let chaseTimer = null;
  let chaseIndex = -1;

  const pageKind = document.body.dataset.page || 'home';
  const isHome = pageKind === 'home';

  const langSelect = document.getElementById('langSelect');
  const footerLangBtns = Array.from(document.querySelectorAll('.ry-lang-chip'));
  const proofBody = document.getElementById('proofBody');
  const proofSummary = document.getElementById('proofSummary');
  const proofStatus = document.getElementById('proofStatus');
  const proofDot = document.getElementById('proofDot');
  const compareAtToggle = document.getElementById('compareAtToggle');
  const marginFloorToggle = document.getElementById('marginFloorToggle');
  const applyBatchBtn = document.getElementById('applyBatchBtn');
  const revertBatchBtn = document.getElementById('revertBatchBtn');
  const rollbackLedgerBody = document.getElementById('rollbackLedgerBody');
  const presetBtns = proofBody ? Array.from(document.querySelectorAll('.ry-proof .ry-preset')) : [];
  const tabBtns = Array.from(document.querySelectorAll('.ry-cap-btn'));
  const tabPanels = Array.from(document.querySelectorAll('.ry-cap-panel'));
  const clockRow = document.getElementById('clockRow');
  const clockMeta = document.getElementById('clockMeta');
  const playClockBtn = document.getElementById('playClockBtn');
  const billingBtns = Array.from(document.querySelectorAll('.ry-toggle-btn'));
  const pricingTable = document.getElementById('pricingTable');
  const mobilePlanBtns = Array.from(document.querySelectorAll('.ry-mobile-plan-btn'));

  const LANG_STORAGE_KEY = 'inkbevel_lang';

  function isSupported(lang) {
    return typeof lang === 'string' && SUPPORTED_LANGS.indexOf(lang) !== -1;
  }

  function normalizeLangTag(raw) {
    if (typeof raw !== 'string') return null;
    const base = raw.trim().toLowerCase().split(/[-_]/)[0];
    return /^[a-z]{2,3}$/.test(base) ? base : null;
  }

  function resolveExplicitLang(raw) {
    const base = normalizeLangTag(raw);
    if (!base) return null;
    return isSupported(base) ? base : 'en';
  }

  function detectInitialLang() {
    try {
      const params = new URLSearchParams(window.location.search);
      const qs = resolveExplicitLang(params.get('lang') || params.get('locale'));
      if (qs) return qs;
    } catch {}
    try {
      const saved = resolveExplicitLang(window.localStorage.getItem(LANG_STORAGE_KEY));
      if (saved) return saved;
    } catch {}
    const browserCandidates = []
      .concat(Array.isArray(navigator.languages) ? navigator.languages : [])
      .concat(navigator.language ? [navigator.language] : []);
    for (let i = 0; i < browserCandidates.length; i++) {
      const base = normalizeLangTag(browserCandidates[i]);
      if (base && isSupported(base)) return base;
    }
    return 'en';
  }

  function syncInstallCtas() {
    const hasStoreUrl = Boolean(SHOPIFY_APP_STORE_URL && SHOPIFY_APP_STORE_URL.trim());
    const demoHref = isHome ? './demo/' : '/demo/';
    const pricingHref = isHome ? '#pricing' : '/#pricing';

    document.querySelectorAll('[data-cta-role="install"]').forEach((el) => {
      if (hasStoreUrl) {
        el.setAttribute('href', SHOPIFY_APP_STORE_URL);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
        el.setAttribute('data-i18n', el.id === 'heroPrimaryCta' ? 'hero_cta_install' : 'cta_install');
      } else {
        el.setAttribute('href', demoHref);
        el.removeAttribute('target');
        el.removeAttribute('rel');
        el.setAttribute('data-i18n', el.id === 'heroPrimaryCta' ? 'hero_cta_demo' : 'cta_demo');
      }
    });

    document.querySelectorAll('[data-cta-role="header-secondary"], [data-cta-role="hero-secondary"]').forEach((el) => {
      if (hasStoreUrl) {
        el.setAttribute('href', demoHref);
        el.setAttribute('data-i18n', 'cta_demo');
      } else {
        el.setAttribute('href', pricingHref);
        el.setAttribute('data-i18n', el.dataset.ctaRole === 'hero-secondary' ? 'hero_cta_pricing' : 'cta_view_pricing');
      }
    });

    document.querySelectorAll('[data-cta-role="plan-pro"]').forEach((el) => {
      if (hasStoreUrl) {
        el.setAttribute('href', SHOPIFY_APP_STORE_URL);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
        el.setAttribute('data-i18n', 'cta_plan_pro_install');
      } else {
        el.setAttribute('href', './demo/?tab=plans&plan=pro');
        el.removeAttribute('target');
        el.removeAttribute('rel');
        el.setAttribute('data-i18n', 'cta_plan_pro');
      }
    });
  }

  function syncInternalLinks(lang) {
    document.querySelectorAll('a[href]').forEach((link) => {
      const raw = link.getAttribute('href');
      if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('http://') || raw.startsWith('https://')) {
        return;
      }
      try {
        const url = new URL(raw, window.location.href);
        url.searchParams.set('lang', lang);
        const basePath = raw.split(/[?#]/)[0];
        link.setAttribute('href', basePath + url.search + url.hash);
      } catch {}
    });
  }

  async function fetchLocale(lang) {
    if (localeCache[lang]) return localeCache[lang];
    const url = new URL('locales/' + lang + '.json?v=' + ASSET_VER, SCRIPT_BASE).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Locale fetch failed: ' + lang);
    const data = await res.json();
    localeCache[lang] = data;
    return data;
  }

  function t(key, vars) {
    const dict = localeCache[currentLang] || localeCache.en || {};
    const fallback = localeCache.en || {};
    let val = dict[key] !== undefined ? dict[key] : fallback[key];
    if (typeof val === 'string' && vars) {
      Object.keys(vars).forEach((k) => {
        val = val.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
      });
    }
    return val;
  }

  function ruleLabel(ruleKey) {
    return t('rule_' + ruleKey) || ruleKey;
  }

  function computeNetMarginPct(price, cost) {
    if (price <= 0) return 0;
    const fee = price * PAYMENT_FEE_PCT + PAYMENT_FEE_FIXED;
    return ((price - cost - fee) / price) * 100;
  }

  function computeFloorPrice(cost) {
    const denom = 1 - PAYMENT_FEE_PCT - NET_MARGIN_FLOOR_PCT / 100;
    return Math.ceil(((cost + PAYMENT_FEE_FIXED) / denom) * 100) / 100;
  }

  function computeNextPrice(item, rule, enforceFloor) {
    let raw = item.price;
    if (rule === 'flash20') raw = Math.round(item.price * 0.8 * 100) / 100;
    else if (rule === 'round99') raw = Math.floor(item.price) - 0.01 < 1 ? item.price : Math.floor(item.price) - 0.01;
    else if (rule === 'lift15') raw = Math.round((item.price + 15) * 100) / 100;
    else if (rule === 'eu12') raw = Math.floor(item.price * 1.12) + 0.99;

    if (enforceFloor && raw < item.price) {
      const floor = computeFloorPrice(item.cost);
      if (raw < floor) {
        return { next: Math.min(item.price, floor), clamped: true };
      }
    }
    return { next: raw, clamped: false };
  }

  function fmt(n) {
    return '$' + n.toFixed(2);
  }

  function renderStatus() {
    if (!proofDot || !proofStatus) return;
    if (lastStatus.kind === 'applied') {
      proofDot.classList.remove('ry-dot-idle');
      proofStatus.textContent = t('status_applied', {
        id: lastStatus.id,
        rule: ruleLabel(lastStatus.rule),
        count: lastStatus.count
      });
    } else if (lastStatus.kind === 'reverted') {
      proofDot.classList.toggle('ry-dot-idle', snapshots.length === 0);
      proofStatus.textContent = t('status_reverted', { id: lastStatus.id });
    } else {
      proofDot.classList.add('ry-dot-idle');
      proofStatus.textContent = t('status_ready');
    }
  }

  function renderProof() {
    if (!proofBody || !proofSummary || !compareAtToggle || !revertBatchBtn) return;
    const keepCompareAt = compareAtToggle.checked;
    const enforceFloor = marginFloorToggle ? marginFloorToggle.checked : true;
    const floorBadgeText = t('pill_floor_protected') || 'Floor Protected';
    let totalBefore = 0;
    let totalAfter = 0;
    let totalMargin = 0;
    let protectedCount = 0;

    proofBody.innerHTML = liveItems.map((item) => {
      const { next, clamped } = computeNextPrice(item, activeRule, enforceFloor);
      if (clamped) protectedCount += 1;
      const diff = next - item.price;
      const pct = item.price ? (diff / item.price) * 100 : 0;
      const margin = computeNetMarginPct(next, item.cost);
      totalBefore += item.price;
      totalAfter += next;
      totalMargin += margin;

      const showStrike = keepCompareAt && diff < 0;
      const pillClass = diff <= 0 ? 'ry-pill-drop' : 'ry-pill-lift';
      const pctText = (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%';

      return '<tr>' +
        '<td class="ry-sku col-sku">' + item.sku + '</td>' +
        '<td><span class="ry-prod-name">' + item.name + '</span><span class="ry-prod-sub">' + item.variant + '</span></td>' +
        '<td class="ry-num col-cost">' + fmt(item.cost) + '</td>' +
        '<td class="ry-num col-live">' + (item.compareAt ? '<span class="ry-strike">' + fmt(item.compareAt) + '</span>' : '') + fmt(item.price) + '</td>' +
        '<td class="ry-num col-preview">' +
          (showStrike ? '<span class="ry-strike">' + fmt(item.price) + '</span>' : '<span class="ry-mob-orig">' + fmt(item.price) + ' →</span>') +
          '<strong>' + fmt(next) + '</strong>' +
          '<span class="ry-pill-delta ' + pillClass + '">' + pctText + '</span>' +
          (clamped ? '<span class="ry-pill-floor">' + floorBadgeText + '</span>' : '') +
        '</td>' +
        '<td class="ry-num col-margin">' + margin.toFixed(1) + '%</td>' +
      '</tr>';
    }).join('');

    const avgPct = totalBefore ? ((totalAfter - totalBefore) / totalBefore) * 100 : 0;
    const avgMargin = liveItems.length ? totalMargin / liveItems.length : 0;
    const deltaClass = avgPct <= 0 ? 'ry-delta-neg' : 'ry-delta-pos';
    proofSummary.innerHTML =
      '<span>' + t('sum_delta') + ': <strong class="' + deltaClass + '">' + (avgPct >= 0 ? '+' : '') + avgPct.toFixed(1) + '%</strong></span>' +
      '<span>' + t('sum_margin') + ': <strong>' + avgMargin.toFixed(1) + '%</strong></span>' +
      '<span>' + t('sum_protected') + ': <strong class="' + (protectedCount > 0 ? 'ry-delta-pos' : '') + '">' + protectedCount + '</strong></span>' +
      '<span>' + t('sum_snapshots') + ': <strong>' + snapshots.length + '</strong></span>';

    revertBatchBtn.disabled = snapshots.length === 0;
    renderStatus();
  }

  function renderRollbackLedger() {
    if (!rollbackLedgerBody) return;
    const rows = [];
    liveLedger.forEach((entry) => {
      const stateBadge = entry.reverted
        ? '<span class="ry-status-tag ry-status-planned">' + t('rb_state_reverted') + '</span>'
        : '<span class="ry-status-tag ry-status-live">' + t('rb_state_ready') + '</span>';
      rows.push(
        '<tr>' +
          '<td class="ry-sku">' + entry.id + '</td>' +
          '<td>' + t('rb_live_prefix') + ruleLabel(entry.ruleKey) + '</td>' +
          '<td class="ry-num">' + entry.count + '</td>' +
          '<td class="ry-sku">' + t('rb_retention_live') + '</td>' +
          '<td>' + stateBadge + '</td>' +
        '</tr>'
      );
    });
    rows.push(
      '<tr>' +
        '<td class="ry-sku">snap_94a2</td>' +
        '<td>' + t('rb_seed_1_rule') + '</td>' +
        '<td class="ry-num">1,240</td>' +
        '<td class="ry-sku">' + t('rb_seed_1_ret') + '</td>' +
        '<td><span class="ry-status-tag ry-status-live">' + t('rb_state_ready') + '</span></td>' +
      '</tr>'
    );
    rows.push(
      '<tr>' +
        '<td class="ry-sku">snap_93f8</td>' +
        '<td>' + t('rb_seed_2_rule') + '</td>' +
        '<td class="ry-num">480</td>' +
        '<td class="ry-sku">' + t('rb_seed_2_ret') + '</td>' +
        '<td><span class="ry-status-tag ry-status-planned">' + t('rb_state_reverted') + '</span></td>' +
      '</tr>'
    );
    rollbackLedgerBody.innerHTML = rows.join('');
  }

  function renderClock() {
    if (!clockRow || !clockMeta || !playClockBtn) return;
    const dayNames = t('clock_days') || ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
    const onLabel = t('clock_on');
    const offLabel = t('clock_off');
    clockRow.innerHTML = dayNames.map((day, idx) => {
      const isOn = activeDays[idx];
      const chasing = chaseIndex === idx ? ' is-chasing' : '';
      return '<button type="button" class="ry-step' + chasing + '" data-day="' + idx + '" aria-pressed="' + String(isOn) + '">' +
        '<span class="ry-step-day">' + day + '</span>' +
        '<span class="ry-step-led"></span>' +
        '<span class="ry-step-state">' + (isOn ? onLabel : offLabel) + '</span>' +
      '</button>';
    }).join('');

    const activeNames = dayNames.filter((_, idx) => activeDays[idx]);
    const tzLabel = t('store_timezone') || 'Store Timezone';
    const winText = activeNames.length ? activeNames.join(', ') + ' · 00:00–23:59 (' + tzLabel + ')' : t('clock_none');
    clockMeta.innerHTML =
      '<span><strong>' + t('clock_window_label') + ':</strong> ' + winText + '</span>' +
      '<span><strong>' + t('clock_sync_label') + ':</strong> ' + t('clock_sync_val') + '</span>';

    playClockBtn.textContent = chaseTimer ? t('btn_stop_clock') : t('btn_play_clock');
  }

  function renderPricing() {
    if (!pricingTable) return;
    const prices = PLAN_PRICES[billingInterval];
    ['free', 'growth', 'pro', 'scale'].forEach((plan) => {
      const priceEl = document.querySelector('[data-plan="' + plan + '"]');
      const cadEl = document.querySelector('[data-cadence="' + plan + '"]');
      if (priceEl) priceEl.textContent = prices[plan];
      if (cadEl) {
        cadEl.textContent = plan === 'free'
          ? t('cadence_free')
          : (billingInterval === 'monthly'
            ? t('cadence_mo')
            : String(t('cadence_yr')).replace('{total}', PLAN_ANNUAL_TOTALS[plan] || ''));
      }
    });
  }

  async function applyLanguage(lang, persist, syncUrl) {
    const target = isSupported(lang) ? lang : 'en';
    syncInstallCtas();
    syncInternalLinks(target);
    const seq = ++loadSeq;
    let resolved = target;
    try {
      const loads = [fetchLocale('en')];
      if (target !== 'en') loads.push(fetchLocale(target));
      await Promise.all(loads);
    } catch {
      resolved = 'en';
      if (!localeCache.en) {
        try { await fetchLocale('en'); } catch {}
      }
    }
    if (seq !== loadSeq) return;

    currentLang = resolved;
    document.documentElement.lang = resolved;

    const titleKey = document.body.dataset.pageTitleKey;
    if (titleKey) {
      const pageTitle = t(titleKey);
      if (typeof pageTitle === 'string') document.title = pageTitle;
    }

    if (langSelect) langSelect.value = resolved;
    footerLangBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.lang === resolved));
    });

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      const text = t(key);
      if (typeof text === 'string') el.textContent = text;
    });

    syncInternalLinks(resolved);
    renderProof();
    renderRollbackLedger();
    renderClock();
    renderPricing();

    langListeners.forEach((fn) => {
      try { fn(resolved); } catch {}
    });

    if (persist) {
      try { window.localStorage.setItem(LANG_STORAGE_KEY, resolved); } catch {}
    }
    if (syncUrl && window.history && window.history.replaceState) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('lang', resolved);
        url.searchParams.delete('locale');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch {}
    }
  }

  window.InkbevelI18n = {
    t: t,
    getLang: function () { return currentLang; },
    onChange: function (fn) {
      if (typeof fn === 'function') {
        langListeners.push(fn);
        if (localeCache[currentLang] || localeCache.en) {
          try { fn(currentLang); } catch {}
        }
      }
    }
  };

  // Shared language switcher bindings
  if (langSelect) {
    langSelect.addEventListener('change', (e) => applyLanguage(e.target.value, true, true));
  }
  footerLangBtns.forEach((btn) => {
    btn.addEventListener('click', () => applyLanguage(btn.dataset.lang, true, true));
  });

  // Home-only bindings
  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeRule = btn.dataset.rule;
      presetBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderProof();
    });
  });

  if (compareAtToggle) compareAtToggle.addEventListener('change', renderProof);
  if (marginFloorToggle) marginFloorToggle.addEventListener('change', renderProof);

  if (applyBatchBtn) {
    applyBatchBtn.addEventListener('click', () => {
      const snapId = 'snap_live_' + String(liveLedger.length + 1).padStart(2, '0');
      snapshots.push({
        id: snapId,
        items: liveItems.map((x) => ({ ...x }))
      });
      const keepCompareAt = compareAtToggle.checked;
      const enforceFloor = marginFloorToggle ? marginFloorToggle.checked : true;
      liveItems = liveItems.map((item) => {
        const { next } = computeNextPrice(item, activeRule, enforceFloor);
        const nextCompare = keepCompareAt && next < item.price ? item.price : item.compareAt;
        return { ...item, price: next, compareAt: nextCompare };
      });
      liveLedger.unshift({
        id: snapId,
        ruleKey: activeRule,
        count: liveItems.length,
        reverted: false
      });
      lastStatus = { kind: 'applied', id: snapId, rule: activeRule, count: liveItems.length };
      renderProof();
      renderRollbackLedger();
    });
  }

  if (revertBatchBtn) {
    revertBatchBtn.addEventListener('click', () => {
      if (!snapshots.length) return;
      const last = snapshots.pop();
      liveItems = last.items;
      const entry = liveLedger.find((e) => e.id === last.id);
      if (entry) entry.reverted = true;
      lastStatus = { kind: 'reverted', id: last.id };
      renderProof();
      renderRollbackLedger();
    });
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      tabBtns.forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
      tabPanels.forEach((p) => p.classList.toggle('ry-hidden', p.id !== 'panel-' + target));
    });
  });

  if (clockRow) {
    clockRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-day]');
      if (!btn) return;
      const idx = Number(btn.dataset.day);
      activeDays[idx] = !activeDays[idx];
      renderClock();
    });
  }

  if (playClockBtn) {
    playClockBtn.addEventListener('click', () => {
      if (chaseTimer) {
        clearInterval(chaseTimer);
        chaseTimer = null;
        chaseIndex = -1;
        renderClock();
        return;
      }
      chaseIndex = 0;
      chaseTimer = setInterval(() => {
        chaseIndex = (chaseIndex + 1) % 7;
        renderClock();
      }, 420);
      renderClock();
    });
  }

  billingBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      billingInterval = btn.dataset.interval;
      billingBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderPricing();
    });
  });

  mobilePlanBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const plan = btn.dataset.selectPlan;
      if (pricingTable) pricingTable.dataset.mobilePlan = plan;
      mobilePlanBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    });
  });

  window.addEventListener('pageshow', (e) => {
    if (e.persisted) applyLanguage(detectInitialLang(), false, false);
  });

  // Boot
  applyLanguage(detectInitialLang(), false, false);
})();
