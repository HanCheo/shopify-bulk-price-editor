import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  activateScheduledSale,
  applyBulkPriceJob,
  applyBulkTagJob,
  getCatalogForShop,
  revertJob,
  revertScheduledSale,
  runSchedulerTick,
  startScheduler,
} from './scheduler.js';
import {
  BILLING_PLANS,
  createShopifySubscription,
  exchangeAccessToken,
  isValidShopDomain,
  verifyQueryHmac,
  verifyWebhookHmac,
} from './shopify.js';
import { createStore } from './store.js';
import type { BillingTier, FilterSpec, PriceRule, ScheduledSale, TagRule } from './types.js';

const DEFAULT_SHOP = 'demo-sandbox.myshopify.com';
const SCOPES = process.env.SCOPES || 'read_products,write_products';
const PORT = Number(process.env.PORT) || 8080;

function resolveHost(req: express.Request): string {
  const configured = process.env.HOST?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const host = req.get('host');
  return host ? `${req.protocol}://${host}` : `http://localhost:${PORT}`;
}
const useExternalScheduler =
  Boolean(process.env.K_SERVICE) || process.env.DISABLE_LOCAL_SCHEDULER === 'true';

const store = createStore();
await store.init();

const app = express();
app.set('trust proxy', 1);

// Preserve raw body for Shopify webhook HMAC verification
app.use('/api/webhooks', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '1mb' }));

// Permissive CORS when frontend and API run on separate origins in dev
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

function isAuthorizedCron(headerValue: string | undefined): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected || !headerValue) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  const providedDigest = crypto.createHash('sha256').update(headerValue).digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

app.get('/health', async (_req, res) => {
  const schedules = await store.listSchedules();
  const activeOrPending = schedules.filter((s) => s.status !== 'reverted').length;
  res.json({
    ok: true,
    mode: store.mode,
    schedulerMode: useExternalScheduler ? 'external' : 'interval',
    scheduledJobs: activeOrPending,
  });
});

app.post('/api/cron/tick', async (req, res) => {
  if (!isAuthorizedCron(req.header('x-cron-secret'))) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const result = await runSchedulerTick(store);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Shopify OAuth install entry
app.get('/api/auth', (req, res) => {
  const shop = typeof req.query.shop === 'string' ? req.query.shop.trim() : '';
  if (!isValidShopDomain(shop)) {
    res.status(400).json({ error: 'Invalid shop domain' });
    return;
  }
  const apiKey = process.env.SHOPIFY_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: 'SHOPIFY_API_KEY is not configured' });
    return;
  }
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = `${resolveHost(req)}/api/auth/callback`;
  const authUrl =
    `https://${shop}/admin/oauth/authorize` +
    `?client_id=${encodeURIComponent(apiKey)}` +
    `&scope=${encodeURIComponent(SCOPES)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&state=${state}`;
  res.redirect(authUrl);
});

// Shopify OAuth callback with HMAC verification
app.get('/api/auth/callback', async (req, res) => {
  const secret = process.env.SHOPIFY_API_SECRET ?? '';
  const query = req.query as Record<string, string | string[] | undefined>;
  const shop = typeof query.shop === 'string' ? query.shop : '';
  const code = typeof query.code === 'string' ? query.code : '';

  if (!isValidShopDomain(shop) || !code || !verifyQueryHmac(query, secret)) {
    res.status(401).json({ error: 'Invalid OAuth callback signature' });
    return;
  }

  try {
    const { accessToken, scope } = await exchangeAccessToken(shop, code);
    const now = new Date().toISOString();
    await store.upsertShop({
      shop,
      accessToken,
      scope,
      plan: 'free',
      installedAt: now,
      updatedAt: now,
    });
    res.redirect(`/?shop=${encodeURIComponent(shop)}`);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Mandatory Shopify compliance + uninstall webhooks
app.post('/api/webhooks/:topic', async (req, res) => {
  const secret = process.env.SHOPIFY_API_SECRET ?? '';
  const hmac = req.header('X-Shopify-Hmac-Sha256');
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');

  if (!verifyWebhookHmac(rawBody, hmac, secret)) {
    res.status(401).json({ error: 'Invalid webhook HMAC' });
    return;
  }

  const shop = req.header('X-Shopify-Shop-Domain') ?? '';
  const topic = req.params.topic;
  if ((topic === 'uninstalled' || topic === 'shop-redact') && shop) {
    await store.deleteShop(shop);
  }
  res.status(200).json({ ok: true });
});

app.get('/api/products', async (req, res) => {
  const shop = typeof req.query.shop === 'string' && req.query.shop ? req.query.shop : DEFAULT_SHOP;
  try {
    const data = await getCatalogForShop(store, shop);
    res.json({ shop, ...data });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/jobs', async (req, res) => {
  const shop = typeof req.query.shop === 'string' && req.query.shop ? req.query.shop : DEFAULT_SHOP;
  const jobs = await store.listJobs(shop);
  res.json({ jobs });
});

app.post('/api/jobs/price', async (req, res) => {
  const { shop = DEFAULT_SHOP, title, filter, rule } = req.body as {
    shop?: string;
    title?: string;
    filter: FilterSpec;
    rule: PriceRule;
  };
  try {
    const job = await applyBulkPriceJob(store, {
      shop,
      title: title?.trim() || 'Bulk Price Update',
      kind: 'price',
      filter: filter ?? {},
      rule,
    });
    res.json({ job });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/jobs/tags', async (req, res) => {
  const { shop = DEFAULT_SHOP, title, filter, rule } = req.body as {
    shop?: string;
    title?: string;
    filter: FilterSpec;
    rule: TagRule;
  };
  try {
    const job = await applyBulkTagJob(store, {
      shop,
      title: title?.trim() || 'Bulk Tag Update',
      filter: filter ?? {},
      rule,
    });
    res.json({ job });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/jobs/:id/revert', async (req, res) => {
  try {
    const job = await revertJob(store, req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/schedules', async (req, res) => {
  const shop = typeof req.query.shop === 'string' && req.query.shop ? req.query.shop : DEFAULT_SHOP;
  const schedules = await store.listSchedules(shop);
  res.json({ schedules });
});

app.post('/api/schedules', async (req, res) => {
  const { shop = DEFAULT_SHOP, name, filter, rule, startsAt, endsAt, autoRevert = true } = req.body as {
    shop?: string;
    name: string;
    filter: FilterSpec;
    rule: PriceRule;
    startsAt: string;
    endsAt: string;
    autoRevert?: boolean;
  };
  if (!name?.trim() || !startsAt || !endsAt) {
    res.status(400).json({ error: 'name, startsAt, and endsAt are required' });
    return;
  }
  const sale: ScheduledSale = {
    id: `sale_${crypto.randomBytes(6).toString('hex')}`,
    shop,
    name: name.trim(),
    filter: filter ?? {},
    rule,
    startsAt,
    endsAt,
    autoRevert,
    status: 'scheduled',
    jobId: null,
    createdAt: new Date().toISOString(),
  };
  await store.upsertSchedule(sale);
  res.json({ schedule: sale });
});

app.post('/api/schedules/:id/action', async (req, res) => {
  const { action } = req.body as { action: 'start' | 'revert' | 'delete' };
  const sale = await store.getSchedule(req.params.id);
  if (!sale) {
    res.status(404).json({ error: 'Schedule not found' });
    return;
  }
  try {
    if (action === 'start') {
      const updated = await activateScheduledSale(store, sale);
      res.json({ schedule: updated });
      return;
    }
    if (action === 'revert') {
      const updated = await revertScheduledSale(store, sale);
      res.json({ schedule: updated });
      return;
    }
    if (action === 'delete') {
      await store.deleteSchedule(sale.id);
      res.json({ ok: true });
      return;
    }
    res.status(400).json({ error: 'Unsupported action' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/billing/plans', (_req, res) => {
  res.json({ plans: BILLING_PLANS });
});

app.post('/api/billing/subscribe', async (req, res) => {
  const { shop = DEFAULT_SHOP, tier, test = true } = req.body as {
    shop?: string;
    tier: BillingTier;
    test?: boolean;
  };
  if (!BILLING_PLANS[tier]) {
    res.status(400).json({ error: 'Invalid billing tier' });
    return;
  }
  const session = await store.getShop(shop);
  if (!session) {
    res.status(400).json({
      error: 'Connect a Shopify store via OAuth before creating a Managed Billing subscription',
    });
    return;
  }
  try {
    const returnUrl = `${resolveHost(req)}/?shop=${encodeURIComponent(shop)}&plan=${tier}`;
    const result = await createShopifySubscription(shop, session.accessToken, tier, returnUrl, test);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Serve built SPA in production / Docker
const webDist = path.resolve(process.cwd(), '../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

const schedulerTimer = useExternalScheduler ? null : startScheduler(store);
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `PricePulse server listening on 0.0.0.0:${PORT} (store=${store.mode}, scheduler=${useExternalScheduler ? 'external' : 'interval'})`,
  );
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (schedulerTimer) clearInterval(schedulerTimer);
  server.close(async () => {
    try {
      await store.close();
    } finally {
      process.exit(0);
    }
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
