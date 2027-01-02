import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import { getCatalogForShop, isPlanEnforced } from './scheduler.js';
import { normalizePlan } from './shopify.js';
import type { Store } from './store.js';
import {
  ValidationError,
  type MarginDriftAlert,
  type MarginDriftCadenceHours,
  type MarginDriftConfig,
  type MarginDriftRiskItem,
  type MarginDriftWebhookStatus,
  type ProductVariant,
} from './types.js';

const WEBHOOK_TIMEOUT_MS = 5000;
const MAX_TOP_RISKS = 10;
const MAX_SHOPS_PER_TICK = 10;
const VALID_CADENCE_HOURS = new Set<MarginDriftCadenceHours>([6, 12, 24]);

export function createDefaultMarginDriftConfig(): MarginDriftConfig {
  return {
    enabled: false,
    minMarginPct: 20,
    feePct: 2.9,
    fixedFee: 0.3,
    shippingCost: 0,
    cadenceHours: 24,
    webhookUrl: null,
    lastCheckedAt: null,
    lastAlertAt: null,
  };
}

// SSRF blocklists covering loopback, RFC1918, link-local/metadata, CGNAT, multicast, ULA, unspecified.
// Keep IPv4 and IPv6 lists separate because Node's BlockList maps IPv4 into ::ffff:0:0/96 internally.
const BLOCKED_IPV4_RANGES = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED_IPV4_RANGES.addSubnet(addr, prefix, 'ipv4');
}
const BLOCKED_IPV6_RANGES = new net.BlockList();
for (const [addr, prefix] of [
  ['::', 96],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED_IPV6_RANGES.addSubnet(addr, prefix, 'ipv6');
}

function unwrapIpv6Literal(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function extractMappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (!lower.startsWith('::ffff:')) return null;
  const tail = lower.slice(7);
  if (net.isIP(tail) === 4) return tail;
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hexMatch) return null;
  const hi = parseInt(hexMatch[1], 16);
  const lo = parseInt(hexMatch[2], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = unwrapIpv6Literal(rawIp.trim().split('%')[0]);
  const version = net.isIP(cleaned);
  if (version === 4) {
    return BLOCKED_IPV4_RANGES.check(cleaned, 'ipv4');
  }
  if (version === 6) {
    const mappedV4 = extractMappedIpv4(cleaned);
    if (mappedV4 && BLOCKED_IPV4_RANGES.check(mappedV4, 'ipv4')) return true;
    return BLOCKED_IPV6_RANGES.check(cleaned, 'ipv6');
  }
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return true;
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.localdomain') ||
    normalized.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (net.isIP(unwrapIpv6Literal(normalized)) === 0 && !normalized.includes('.')) {
    return true;
  }
  return false;
}

export interface WebhookValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  resolvedAddress?: string;
  resolvedFamily?: 4 | 6;
  reason?: string;
}

export async function validateWebhookUrl(
  rawUrl: string,
  options?: {
    requireDnsResolution?: boolean;
    lookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  },
): Promise<WebhookValidationResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Webhook URL cannot be empty' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, reason: 'Webhook URL exceeds maximum length (2048)' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid webhook URL format' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Webhook URL must use https://' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { valid: false, reason: 'Webhook URL must not include embedded credentials' };
  }

  const rawHost = unwrapIpv6Literal(parsed.hostname.toLowerCase());
  if (!rawHost) {
    return { valid: false, reason: 'Webhook URL must include a valid hostname' };
  }

  const ipVersion = net.isIP(rawHost);
  if (ipVersion !== 0) {
    if (isBlockedIpAddress(rawHost)) {
      return { valid: false, reason: 'Webhook URL cannot target private, loopback, or metadata IP addresses' };
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      resolvedAddress: rawHost,
      resolvedFamily: ipVersion === 6 ? 6 : 4,
    };
  }

  if (isBlockedHostname(rawHost)) {
    return {
      valid: false,
      reason: 'Webhook URL cannot target localhost, .local, .internal, or single-label hostnames',
    };
  }

  const lookupFn =
    options?.lookup ??
    ((host: string) => dns.lookup(host, { all: true, verbatim: true }));

  let resolvedAddress: string | undefined;
  let resolvedFamily: 4 | 6 | undefined;
  try {
    const records = await lookupFn(rawHost);
    if (records.length === 0) {
      if (options?.requireDnsResolution) {
        return { valid: false, reason: 'Webhook hostname did not resolve to any IP address' };
      }
      return { valid: true, normalizedUrl: parsed.toString() };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return {
          valid: false,
          reason: 'Webhook hostname resolves to a blocked private, loopback, or metadata IP address',
        };
      }
    }
    const primary = records[0];
    const cleanAddr = unwrapIpv6Literal(primary.address.trim().split('%')[0]);
    const family = primary.family === 6 || net.isIP(cleanAddr) === 6 ? 6 : 4;
    resolvedAddress = cleanAddr;
    resolvedFamily = family;
  } catch {
    if (options?.requireDnsResolution) {
      return { valid: false, reason: 'Unable to resolve webhook hostname via DNS' };
    }
  }

  return { valid: true, normalizedUrl: parsed.toString(), resolvedAddress, resolvedFamily };
}

export async function validateAndNormalizeMarginDriftConfig(
  raw: Partial<MarginDriftConfig> | undefined | null,
  existing?: MarginDriftConfig | null,
): Promise<MarginDriftConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('Margin drift config object is required');
  }
  const base = existing ?? createDefaultMarginDriftConfig();

  const enabled = raw.enabled === undefined ? base.enabled : Boolean(raw.enabled);
  const minMarginPct = raw.minMarginPct === undefined ? base.minMarginPct : Number(raw.minMarginPct);
  if (!Number.isFinite(minMarginPct) || minMarginPct < 0 || minMarginPct >= 95) {
    throw new ValidationError('minMarginPct must be between 0 and 94.99');
  }

  const feePct = raw.feePct === undefined ? base.feePct : Number(raw.feePct);
  if (!Number.isFinite(feePct) || feePct < 0 || feePct >= 50) {
    throw new ValidationError('feePct must be between 0 and 49.99');
  }

  const fixedFee = raw.fixedFee === undefined ? base.fixedFee : Number(raw.fixedFee);
  if (!Number.isFinite(fixedFee) || fixedFee < 0) {
    throw new ValidationError('fixedFee must be a non-negative finite number');
  }

  const shippingCost = raw.shippingCost === undefined ? base.shippingCost : Number(raw.shippingCost);
  if (!Number.isFinite(shippingCost) || shippingCost < 0) {
    throw new ValidationError('shippingCost must be a non-negative finite number');
  }

  const cadenceHours = (raw.cadenceHours === undefined
    ? base.cadenceHours
    : Number(raw.cadenceHours)) as MarginDriftCadenceHours;
  if (!VALID_CADENCE_HOURS.has(cadenceHours)) {
    throw new ValidationError('cadenceHours must be 6, 12, or 24');
  }

  let webhookUrl: string | null = base.webhookUrl;
  if (raw.webhookUrl !== undefined) {
    if (raw.webhookUrl === null || String(raw.webhookUrl).trim() === '') {
      webhookUrl = null;
    } else if (typeof raw.webhookUrl === 'string') {
      const check = await validateWebhookUrl(raw.webhookUrl);
      if (!check.valid || !check.normalizedUrl) {
        throw new ValidationError(check.reason ?? 'Unsafe webhook URL');
      }
      webhookUrl = check.normalizedUrl;
    } else {
      throw new ValidationError('webhookUrl must be a string or null');
    }
  }

  return {
    enabled,
    minMarginPct,
    feePct,
    fixedFee,
    shippingCost,
    cadenceHours,
    webhookUrl,
    lastCheckedAt: base.lastCheckedAt,
    lastAlertAt: base.lastAlertAt,
  };
}

export interface MarginDriftScanResult {
  checkedAt: string;
  scannedCount: number;
  lossCount: number;
  belowFloorCount: number;
  missingCostCount: number;
  worstUnitLoss: number;
  topRisks: MarginDriftRiskItem[];
}

export function evaluateMarginDrift(
  variants: ProductVariant[],
  config: MarginDriftConfig,
  nowIso = new Date().toISOString(),
): MarginDriftScanResult {
  let lossCount = 0;
  let belowFloorCount = 0;
  let missingCostCount = 0;
  let worstUnitLoss = 0;
  const risks: MarginDriftRiskItem[] = [];

  for (const v of variants) {
    if (v.unitCost === null || !Number.isFinite(v.unitCost)) {
      missingCostCount += 1;
      continue;
    }
    const fee = v.price * (config.feePct / 100) + config.fixedFee;
    const netProfit = v.price - v.unitCost - fee - config.shippingCost;
    const netMarginPct = v.price > 0 ? (netProfit / v.price) * 100 : -100;

    if (netProfit < 0) {
      lossCount += 1;
      worstUnitLoss = Math.max(worstUnitLoss, Math.abs(netProfit));
    } else if (netMarginPct < config.minMarginPct) {
      belowFloorCount += 1;
    }
    if (netProfit < 0 || netMarginPct < config.minMarginPct) {
      const label =
        v.variantTitle && v.variantTitle !== 'Default Title'
          ? `${v.productTitle} — ${v.variantTitle}`
          : v.productTitle;
      risks.push({
        variantId: v.id,
        title: label,
        price: Number(v.price.toFixed(2)),
        netMarginPct: Number(netMarginPct.toFixed(2)),
        netProfit: Number(netProfit.toFixed(2)),
      });
    }
  }

  risks.sort((a, b) => a.netMarginPct - b.netMarginPct || a.netProfit - b.netProfit);

  return {
    checkedAt: nowIso,
    scannedCount: variants.length,
    lossCount,
    belowFloorCount,
    missingCostCount,
    worstUnitLoss: Number(worstUnitLoss.toFixed(2)),
    topRisks: risks.slice(0, MAX_TOP_RISKS),
  };
}

export async function dispatchMarginDriftWebhook(
  webhookUrl: string,
  payload: {
    event: 'margin_drift.alert';
    shop: string;
    checkedAt: string;
    minMarginPct: number;
    lossCount: number;
    belowFloorCount: number;
    missingCostCount: number;
    worstUnitLoss: number;
    topRisks: MarginDriftRiskItem[];
  },
): Promise<MarginDriftWebhookStatus> {
  // Resolve and validate DNS immediately before connecting, then pin the validated IP to prevent DNS-rebinding TOCTOU.
  const check = await validateWebhookUrl(webhookUrl, { requireDnsResolution: true });
  if (
    !check.valid ||
    !check.normalizedUrl ||
    !check.resolvedAddress ||
    isBlockedIpAddress(check.resolvedAddress)
  ) {
    return 'blocked';
  }

  const parsed = new URL(check.normalizedUrl);
  const rawHost = unwrapIpv6Literal(parsed.hostname.toLowerCase());
  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const pinnedIp = check.resolvedAddress;
  const pinnedFamily = check.resolvedFamily ?? (net.isIP(pinnedIp) === 6 ? 6 : 4);

  return new Promise<MarginDriftWebhookStatus>((resolve) => {
    let settled = false;
    const finish = (status: MarginDriftWebhookStatus) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(status);
    };

    const req = https.request(
      {
        protocol: 'https:',
        host: pinnedIp,
        family: pinnedFamily,
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        servername: net.isIP(rawHost) === 0 ? rawHost : undefined,
        agent: false,
        timeout: WEBHOOK_TIMEOUT_MS,
        headers: {
          Host: parsed.host,
          'Content-Type': 'application/json',
          'Content-Length': String(bodyBuf.byteLength),
          'User-Agent': 'Inkbevel-Margin-Drift-Guard/1.0',
        },
      },
      (res) => {
        // Never follow redirects (https.request is manual by default); drain response and close.
        res.resume();
        const code = res.statusCode ?? 0;
        finish(code >= 200 && code < 300 ? 'sent' : 'failed');
      },
    );

    const hardTimer = setTimeout(() => {
      req.destroy(new Error('Webhook request timed out'));
      finish('failed');
    }, WEBHOOK_TIMEOUT_MS);

    req.on('timeout', () => {
      req.destroy(new Error('Webhook socket timed out'));
      finish('failed');
    });
    req.on('error', () => {
      finish('failed');
    });

    req.end(bodyBuf);
  });
}

export function buildMarginDriftSummary(
  config: MarginDriftConfig,
  alerts: MarginDriftAlert[],
) {
  const openAlerts = alerts.filter((a) => !a.acknowledged).length;
  return {
    enabled: config.enabled,
    cadenceHours: config.cadenceHours,
    openAlerts,
    totalAlerts: alerts.length,
    lastCheckedAt: config.lastCheckedAt,
    lastAlertAt: config.lastAlertAt,
  };
}

export async function getMarginDriftStatusForShop(store: Store, shop: string) {
  const [storedConfig, alerts] = await Promise.all([
    store.getMarginDriftConfig(shop),
    store.listMarginDriftAlerts(shop, 30),
  ]);
  const config = storedConfig ?? createDefaultMarginDriftConfig();
  return {
    config,
    alerts,
    summary: buildMarginDriftSummary(config, alerts),
  };
}

export async function runMarginDriftCheckForShop(
  store: Store,
  shop: string,
  options?: { sessionToken?: string; existingConfig?: MarginDriftConfig },
): Promise<{
  config: MarginDriftConfig;
  alert: MarginDriftAlert | null;
  scan: MarginDriftScanResult;
  alerts: MarginDriftAlert[];
  summary: ReturnType<typeof buildMarginDriftSummary>;
}> {
  const config =
    options?.existingConfig ??
    (await store.getMarginDriftConfig(shop)) ??
    createDefaultMarginDriftConfig();
  const { variants } = await getCatalogForShop(store, shop, options?.sessionToken);
  const nowIso = new Date().toISOString();
  const scan = evaluateMarginDrift(variants, config, nowIso);

  let alert: MarginDriftAlert | null = null;
  const triggered = scan.lossCount > 0 || scan.belowFloorCount > 0;

  if (triggered) {
    let webhookStatus: MarginDriftWebhookStatus = 'none';
    if (config.webhookUrl) {
      webhookStatus = await dispatchMarginDriftWebhook(config.webhookUrl, {
        event: 'margin_drift.alert',
        shop,
        checkedAt: scan.checkedAt,
        minMarginPct: config.minMarginPct,
        lossCount: scan.lossCount,
        belowFloorCount: scan.belowFloorCount,
        missingCostCount: scan.missingCostCount,
        worstUnitLoss: scan.worstUnitLoss,
        topRisks: scan.topRisks,
      });
    }

    alert = {
      id: `drift_${crypto.randomBytes(6).toString('hex')}`,
      checkedAt: scan.checkedAt,
      lossCount: scan.lossCount,
      belowFloorCount: scan.belowFloorCount,
      missingCostCount: scan.missingCostCount,
      worstUnitLoss: scan.worstUnitLoss,
      topRisks: scan.topRisks,
      webhookStatus,
      acknowledged: false,
    };
    await store.saveMarginDriftAlert(shop, alert);
  }

  const updatedConfig: MarginDriftConfig = {
    ...config,
    lastCheckedAt: nowIso,
    lastAlertAt: alert ? nowIso : config.lastAlertAt,
  };
  await store.saveMarginDriftConfig(shop, updatedConfig);
  const alerts = await store.listMarginDriftAlerts(shop, 30);

  return {
    config: updatedConfig,
    alert,
    scan,
    alerts,
    summary: buildMarginDriftSummary(updatedConfig, alerts),
  };
}

export async function runMarginDriftTick(
  store: Store,
  maxShops = MAX_SHOPS_PER_TICK,
): Promise<{ checked: number; alertsTriggered: number }> {
  const enforced = isPlanEnforced();
  const fetchLimit = maxShops * 3;
  const seenShops = new Set<string>();
  let checked = 0;
  let alertsTriggered = 0;

  for (let pass = 0; pass < 3 && checked < maxShops; pass++) {
    const candidates = await store.listEnabledMarginDriftShops(fetchLimit);
    const nowMs = Date.now();
    const due = candidates.filter(({ shop, config }) => {
      if (seenShops.has(shop) || !config.enabled) return false;
      if (!config.lastCheckedAt) return true;
      const lastMs = Date.parse(config.lastCheckedAt);
      if (!Number.isFinite(lastMs)) return true;
      return nowMs - lastMs >= config.cadenceHours * 3_600_000;
    });
    if (due.length === 0) break;

    let skippedOrFailed = 0;
    for (const entry of due) {
      if (checked >= maxShops) break;
      seenShops.add(entry.shop);
      try {
        // Auto-disable downgraded Free or uninstalled stores so they never starve paying shops.
        if (enforced) {
          const session = await store.getShop(entry.shop, { bypassCache: true });
          if (!session || normalizePlan(session.plan) === 'free') {
            await store
              .saveMarginDriftConfig(entry.shop, { ...entry.config, enabled: false })
              .catch(() => {});
            skippedOrFailed += 1;
            continue;
          }
        }
        const result = await runMarginDriftCheckForShop(store, entry.shop, {
          existingConfig: entry.config,
        });
        checked += 1;
        if (result.alert) alertsTriggered += 1;
      } catch (err) {
        console.error(`[margin-drift] scheduled scan failed for ${entry.shop}:`, err);
        skippedOrFailed += 1;
        // Advance lastCheckedAt on failure so failing shops rotate to the back instead of starving others.
        await store
          .saveMarginDriftConfig(entry.shop, {
            ...entry.config,
            lastCheckedAt: new Date().toISOString(),
          })
          .catch(() => {});
      }
    }

    if (candidates.length < fetchLimit || skippedOrFailed === 0) break;
  }

  return { checked, alertsTriggered };
}
