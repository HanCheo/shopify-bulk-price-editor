import { createSandboxCatalog, createSeedSchedules } from '../data/sandboxCatalog';
import {
  computePriceChange,
  computeTagChange,
  summarizeFilter,
  summarizePriceRule,
  summarizeTagRule,
} from './priceEngine';
import type {
  FilterSpec,
  PriceJob,
  PriceRule,
  ProductVariant,
  ScheduledSale,
  TagRule,
} from '../types';

const STORAGE_KEY = 'pricepulse_sandbox_v1';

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

function getApiBase(): string {
  return (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
}

function getShopParam(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('shop') || 'demo-sandbox.myshopify.com';
}

function loadSandbox(): SandboxState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as SandboxState;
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
  const apiBase = getApiBase();
  const shop = getShopParam();

  if (apiBase) {
    const [prodRes, jobsRes, schedRes] = await Promise.all([
      fetch(`${apiBase}/api/products?shop=${encodeURIComponent(shop)}`),
      fetch(`${apiBase}/api/jobs?shop=${encodeURIComponent(shop)}`),
      fetch(`${apiBase}/api/schedules?shop=${encodeURIComponent(shop)}`),
    ]);
    if (prodRes.ok && jobsRes.ok && schedRes.ok) {
      const prodData = (await prodRes.json()) as { variants: ProductVariant[]; connected: boolean };
      const jobsData = (await jobsRes.json()) as { jobs: PriceJob[] };
      const schedData = (await schedRes.json()) as { schedules: ScheduledSale[] };
      return {
        mode: prodData.connected ? 'live' : 'sandbox',
        shop,
        variants: prodData.variants,
        jobs: jobsData.jobs,
        schedules: schedData.schedules,
      };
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
  const apiBase = getApiBase();
  const shop = getShopParam();

  if (apiBase) {
    const res = await fetch(`${apiBase}/api/jobs/price`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: params.rule,
      }),
    });
    if (!res.ok) throw new Error(`API error (${res.status})`);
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
  const apiBase = getApiBase();
  const shop = getShopParam();

  if (apiBase) {
    const tags = params.rule.tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await fetch(`${apiBase}/api/jobs/tags`, {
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
    if (!res.ok) throw new Error(`API error (${res.status})`);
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
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function revertHistoryJob(jobId: string): Promise<WorkspaceSnapshot> {
  const apiBase = getApiBase();
  if (apiBase) {
    const res = await fetch(`${apiBase}/api/jobs/${encodeURIComponent(jobId)}/revert`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(`API error (${res.status})`);
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const job = sb.jobs.find((j) => j.id === jobId);
  if (job && job.status === 'applied') {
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
  rule: PriceRule;
  startsAt: string;
  endsAt: string;
  autoRevert: boolean;
}): Promise<WorkspaceSnapshot> {
  const apiBase = getApiBase();
  const shop = getShopParam();

  if (apiBase) {
    const res = await fetch(`${apiBase}/api/schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        name: params.name,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: params.rule,
        startsAt: params.startsAt,
        endsAt: params.endsAt,
        autoRevert: params.autoRevert,
      }),
    });
    if (!res.ok) throw new Error(`API error (${res.status})`);
    return loadWorkspace();
  }

  const sb = loadSandbox();
  const sale: ScheduledSale = {
    id: `sale_${Math.random().toString(36).slice(2, 10)}`,
    name: params.name,
    filterSummary: summarizeFilter(params.filter, params.targets.length),
    filter: params.filter,
    variantIds: params.targets.map((v) => v.id),
    rule: params.rule,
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
  const apiBase = getApiBase();
  if (apiBase) {
    const res = await fetch(`${apiBase}/api/schedules/${encodeURIComponent(scheduleId)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) throw new Error(`API error (${res.status})`);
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
    const idSet = sale.variantIds.length > 0 ? new Set(sale.variantIds) : null;
    const targets = sb.variants.filter((v) => {
      if (idSet && !idSet.has(v.id)) return false;
      if (sale.filter.collection && !v.collections.includes(sale.filter.collection)) return false;
      if (sale.filter.vendor && v.vendor !== sale.filter.vendor) return false;
      if (sale.filter.tag && !v.tags.includes(sale.filter.tag)) return false;
      return true;
    });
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
        updatedSale.status = 'reverted';
        saveSandbox(reloaded);
      }
      return loadWorkspace();
    }
    sale.status = 'reverted';
    saveSandbox(sb);
  }
  return loadWorkspace();
}
