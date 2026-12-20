import { createSandboxCatalog, createSeedSchedules } from '../data/sandboxCatalog';
import {
  computePriceChange,
  computeTagChange,
  filterVariants,
  summarizeFilter,
  summarizePriceRule,
  summarizeTagRule,
} from './priceEngine';
import type {
  BillingInterval,
  BillingTier,
  FilterSpec,
  PriceJob,
  PriceRule,
  ProductVariant,
  ScheduledSale,
  TagRule,
} from '../types';

const STORAGE_KEY = 'takt_sandbox_v1';

interface SandboxState {
  variants: ProductVariant[];
  jobs: PriceJob[];
  schedules: ScheduledSale[];
}

export interface WorkspaceSnapshot {
  mode: 'live' | 'sandbox';
  shop: string;
  variants: ProductVariant[];
  jobs: PriceJob[];
  schedules: ScheduledSale[];
}

let backendAvailable = true;

function getConfiguredApiBase(): string {
  return (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
}

export function isEmbeddedShopify(): boolean {
  return typeof window !== 'undefined' && typeof window.shopify?.idToken === 'function';
}

function canUseBackend(): boolean {
  if (getConfiguredApiBase()) return true;
  if (typeof window === 'undefined') return false;
  if (isEmbeddedShopify()) return true;
  const { protocol, hostname } = window.location;
  if (protocol !== 'http:' && protocol !== 'https:') return false;
  return hostname !== 'github.io' && !hostname.endsWith('.github.io');
}

function shouldUseBackend(): boolean {
  return canUseBackend() && (isEmbeddedShopify() || backendAvailable);
}

async function apiFetch(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const headers = new Headers(init.headers);
  if (isEmbeddedShopify()) {
    const token = await window.shopify!.idToken!();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(`${getConfiguredApiBase()}${path}`, { ...init, headers });
  if (
    res.status === 401 &&
    !retried &&
    res.headers.get('X-Shopify-Retry-Invalid-Session-Request') === '1' &&
    isEmbeddedShopify()
  ) {
    return apiFetch(path, init, true);
  }
  return res;
}

async function readApiError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error || `API error (${res.status})`;
}

function normalizeJob(job: PriceJob): PriceJob {
  const snapshots = Array.isArray(job.snapshots) ? job.snapshots : [];
  return {
    ...job,
    hasSnapshot: job.hasSnapshot ?? snapshots.length > 0,
    snapshotCount: job.snapshotCount ?? (snapshots.length > 0 ? snapshots.length : job.affectedCount),
    snapshots,
  };
}

function getShopParam(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('shop') || 'demo-sandbox.myshopify.com';
}

function loadSandbox(): SandboxState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SandboxState;
      return {
        ...parsed,
        jobs: (parsed.jobs ?? []).map(normalizeJob),
      };
    }
  } catch {
    // ignore corrupted local storage and re-seed cleanly
  }
  const initial: SandboxState = {
    variants: createSandboxCatalog(),
    jobs: [],
    schedules: createSeedSchedules(),
  };
  saveSandbox(initial);
  return initial;
}

function saveSandbox(state: SandboxState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage quota ignored in private mode
  }
}

export async function loadWorkspace(): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (canUseBackend()) {
    try {
      const [prodRes, jobsRes, schedRes] = await Promise.all([
        apiFetch(`/api/products?shop=${encodeURIComponent(shop)}`),
        apiFetch(`/api/jobs?shop=${encodeURIComponent(shop)}`),
        apiFetch(`/api/schedules?shop=${encodeURIComponent(shop)}`),
      ]);
      const isJson = (prodRes.headers.get('content-type') ?? '').includes('application/json');
      if (prodRes.ok && jobsRes.ok && schedRes.ok && isJson) {
        backendAvailable = true;
        const prodData = (await prodRes.json()) as {
          shop?: string;
          variants: ProductVariant[];
          connected: boolean;
        };
        const jobsData = (await jobsRes.json()) as { jobs: PriceJob[] };
        const schedData = (await schedRes.json()) as { schedules: ScheduledSale[] };
        return {
          mode: prodData.connected ? 'live' : 'sandbox',
          shop: prodData.shop || shop,
          variants: prodData.variants,
          jobs: jobsData.jobs.map(normalizeJob),
          schedules: schedData.schedules,
        };
      }
      if (isEmbeddedShopify()) {
        throw new Error(await readApiError(prodRes));
      }
      backendAvailable = false;
    } catch (err) {
      if (isEmbeddedShopify()) throw err;
      backendAvailable = false;
    }
  }

  const sb = loadSandbox();
  return {
    mode: 'sandbox',
    shop,
    variants: sb.variants,
    jobs: sb.jobs,
    schedules: sb.schedules,
  };
}

export async function fetchJobDetail(jobId: string, limit = 25): Promise<PriceJob | null> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/jobs/${encodeURIComponent(jobId)}?shop=${encodeURIComponent(shop)}&limit=${limit}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await readApiError(res));
    const data = (await res.json()) as { job: PriceJob };
    return normalizeJob(data.job);
  }

  const sb = loadSandbox();
  const job = sb.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  const normalized = normalizeJob(job);
  return { ...normalized, snapshots: normalized.snapshots.slice(0, limit) };
}

export function resetSandboxState(): WorkspaceSnapshot {
  const fresh: SandboxState = {
    variants: createSandboxCatalog(),
    jobs: [],
    schedules: createSeedSchedules(),
  };
  saveSandbox(fresh);
  return {
    mode: 'sandbox',
    shop: getShopParam(),
    variants: fresh.variants,
    jobs: fresh.jobs,
    schedules: fresh.schedules,
  };
}

export async function runBulkPriceEdit(params: {
  title: string;
  targets: ProductVariant[];
  rule: PriceRule;
}): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/jobs/price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: params.rule,
      }),
    });
    if (!res.ok) throw new Error(await readApiError(res));
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const snapshots = params.targets.map((v) => computePriceChange(v, params.rule));
  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  sb.variants = sb.variants.map((v) => {
    const s = byId.get(v.id);
    return s ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost } : v;
  });
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'price',
    title: params.title || 'Bulk Price Update',
    ruleSummary: summarizePriceRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function runBulkTagEdit(params: {
  title: string;
  targets: ProductVariant[];
  rule: TagRule;
}): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const tags = params.rule.tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await apiFetch('/api/jobs/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: {
          op: params.rule.op,
          tags,
          replaceFrom: params.rule.replaceFrom,
          replaceTo: params.rule.replaceTo,
        },
      }),
    });
    if (!res.ok) throw new Error(await readApiError(res));
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const snapshots = params.targets.map((v) => computeTagChange(v, params.rule));
  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  sb.variants = sb.variants.map((v) => {
    const s = byId.get(v.id);
    return s ? { ...v, tags: s.newTags } : v;
  });
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'tags',
    title: params.title || 'Bulk Tag Update',
    ruleSummary: summarizeTagRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function revertHistoryJob(jobId: string): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/jobs/${encodeURIComponent(jobId)}/revert?shop=${encodeURIComponent(shop)}`,
      { method: 'POST' },
    );
    if (!res.ok) throw new Error(await readApiError(res));
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const job = sb.jobs.find((j) => j.id === jobId);
  if (job && job.status === 'applied' && job.hasSnapshot) {
    const byId = new Map(job.snapshots.map((s) => [s.variantId, s]));
    sb.variants = sb.variants.map((v) => {
      const s = byId.get(v.id);
      if (!s) return v;
      return job.kind === 'tags'
        ? { ...v, tags: s.prevTags }
        : { ...v, price: s.prevPrice, compareAtPrice: s.prevCompareAt, unitCost: s.prevCost };
    });
    job.status = 'reverted';
    job.revertedAt = new Date().toISOString();
    saveSandbox(sb);
  }
  return loadWorkspace();
}

export async function createScheduledCampaign(params: {
  name: string;
  filter: FilterSpec;
  targets: ProductVariant[];
  explicitSelection?: boolean;
  rule: PriceRule;
  scheduleType?: 'once' | 'weekly';
  timezone?: string;
  weeklyDays?: number[];
  weeklyStartTime?: string;
  weeklyEndTime?: string;
  syncNewProducts?: boolean;
  startsAt: string;
  endsAt: string;
  autoRevert: boolean;
}): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  const variantIds = params.explicitSelection ? params.targets.map((v) => v.id) : [];

  if (shouldUseBackend()) {
    const filterPayload =
      variantIds.length > 0 ? { ...params.filter, variantIds } : params.filter;
    const res = await apiFetch('/api/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        name: params.name,
        filter: filterPayload,
        rule: params.rule,
        scheduleType: params.scheduleType ?? 'once',
        timezone: params.timezone,
        weeklyDays: params.weeklyDays,
        weeklyStartTime: params.weeklyStartTime,
        weeklyEndTime: params.weeklyEndTime,
        syncNewProducts: Boolean(params.syncNewProducts),
        startsAt: params.startsAt,
        endsAt: params.endsAt,
        autoRevert: params.autoRevert,
      }),
    });
    if (!res.ok) throw new Error(await readApiError(res));
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const sale: ScheduledSale = {
    id: `sale_${Math.random().toString(36).slice(2, 10)}`,
    name: params.name,
    filterSummary: summarizeFilter(params.filter, params.targets.length),
    filter: params.filter,
    variantIds,
    rule: params.rule,
    scheduleType: params.scheduleType ?? 'once',
    timezone: params.timezone,
    weeklyDays: params.weeklyDays,
    weeklyStartTime: params.weeklyStartTime,
    weeklyEndTime: params.weeklyEndTime,
    lastTriggeredWindowKey: null,
    syncNewProducts: Boolean(params.syncNewProducts),
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    autoRevert: params.autoRevert,
    status: 'scheduled',
    jobId: null,
    createdAt: new Date().toISOString(),
  };
  sb.schedules.unshift(sale);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function triggerScheduleAction(
  scheduleId: string,
  action: 'start' | 'revert' | 'delete',
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/schedules/${encodeURIComponent(scheduleId)}/action?shop=${encodeURIComponent(shop)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      },
    );
    if (!res.ok) throw new Error(await readApiError(res));
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const sale = sb.schedules.find((s) => s.id === scheduleId);
  if (!sale) return loadWorkspace();

  if (action === 'delete') {
    sb.schedules = sb.schedules.filter((s) => s.id !== scheduleId);
    saveSandbox(sb);
    return loadWorkspace();
  }

  if (action === 'start' && sale.status === 'scheduled') {
    const targets = filterVariants(
      sb.variants,
      !sale.syncNewProducts && sale.variantIds.length > 0
        ? { ...sale.filter, variantIds: sale.variantIds }
        : sale.filter,
    );
    const snapshots = targets.map((v) => computePriceChange(v, sale.rule));
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    sb.variants = sb.variants.map((v) => {
      const s = byId.get(v.id);
      return s ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost } : v;
    });
    const job: PriceJob = {
      id: `job_${Math.random().toString(36).slice(2, 10)}`,
      kind: 'flash_sale',
      title: `Flash Sale: ${sale.name}`,
      ruleSummary: summarizePriceRule(sale.rule),
      status: 'applied',
      affectedCount: snapshots.length,
      hasSnapshot: snapshots.length > 0,
      snapshotCount: snapshots.length,
      createdAt: new Date().toISOString(),
      revertedAt: null,
      snapshots,
    };
    sb.jobs.unshift(job);
    sale.status = 'active';
    sale.jobId = job.id;
    saveSandbox(sb);
    return loadWorkspace();
  }

  if (action === 'revert' && sale.status === 'active') {
    if (sale.jobId) {
      await revertHistoryJob(sale.jobId);
      const reloaded = loadSandbox();
      const updatedSale = reloaded.schedules.find((s) => s.id === scheduleId);
      if (updatedSale) {
        if (updatedSale.scheduleType === 'weekly') {
          updatedSale.status = 'scheduled';
          updatedSale.jobId = null;
        } else {
          updatedSale.status = 'reverted';
        }
        saveSandbox(reloaded);
      }
      return loadWorkspace();
    }
    if (sale.scheduleType === 'weekly') {
      sale.status = 'scheduled';
      sale.jobId = null;
    } else {
      sale.status = 'reverted';
    }
    saveSandbox(sb);
  }
  return loadWorkspace();
}

export async function subscribeToPlan(
  tier: BillingTier,
  interval: BillingInterval = 'EVERY_30_DAYS',
  test?: boolean,
): Promise<{ confirmationUrl: string; subscriptionId: string }> {
  const body: Record<string, unknown> = { shop: getShopParam(), tier, interval };
  if (test !== undefined) body.test = test;
  const res = await apiFetch('/api/billing/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    confirmationUrl?: string;
    subscriptionId?: string;
    error?: string;
  };
  if (!res.ok || !data.confirmationUrl || !data.subscriptionId) {
    throw new Error(data.error || `Billing API error (${res.status})`);
  }
  return { confirmationUrl: data.confirmationUrl, subscriptionId: data.subscriptionId };
}
