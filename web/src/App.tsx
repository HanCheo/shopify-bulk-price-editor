import { useEffect, useState } from 'react';
import {
  CalendarClock,
  CreditCard,
  Globe,
  History,
  Layers,
  Percent,
  RotateCcw,
  Tag,
} from 'lucide-react';
import { AutoDiscountsView } from './components/AutoDiscountsView';
import { FlashSalesView } from './components/FlashSalesView';
import { MarketPriceEditorView } from './components/MarketPriceEditorView';
import { PlansDeployView } from './components/PlansDeployView';
import { PriceEditorView } from './components/PriceEditorView';
import { RollbackHistoryView } from './components/RollbackHistoryView';
import { TagEditorView } from './components/TagEditorView';
import {
  createAutoDiscount,
  createScheduledCampaign,
  fetchJobDetail,
  loadWorkspace,
  resetSandboxState,
  revertHistoryJob,
  runBulkPriceEdit,
  runBulkTagEdit,
  runMarketPriceEdit,
  triggerAutoDiscountAction,
  triggerScheduleAction,
  type WorkspaceSnapshot,
} from './lib/storeClient';
import type {
  ConsoleTab,
  CreateAutoDiscountInput,
  FilterSpec,
  MarketPriceRule,
  PriceRule,
  ProductVariant,
  TagRule,
} from './types';

export default function App() {
  const [tab, setTab] = useState<ConsoleTab>('price');
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    void loadWorkspace()
      .then(setWorkspace)
      .catch((err: Error) => setNotice({ kind: 'error', text: err.message }));
  }, []);

  async function withAction(fn: () => Promise<WorkspaceSnapshot>, okMsg: string) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await fn();
      setWorkspace(next);
      setNotice({ kind: 'ok', text: okMsg });
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handlePriceApply(
    title: string,
    targets: ProductVariant[],
    rule: PriceRule,
    tagRule?: TagRule | null,
  ) {
    await withAction(async () => {
      let next = await runBulkPriceEdit({ title, targets, rule });
      if (tagRule && (tagRule.tagsInput.trim() || tagRule.replaceFrom.trim())) {
        next = await runBulkTagEdit({
          title: `${title} (tags)`,
          targets,
          rule: tagRule,
        });
      }
      return next;
    }, `Updated prices for ${targets.length} variants and recorded rollback snapshot.`);
  }

  async function handleTagApply(title: string, targets: ProductVariant[], rule: TagRule) {
    await withAction(
      () => runBulkTagEdit({ title, targets, rule }),
      `Updated tags across ${targets.length} variants with rollback snapshot.`,
    );
  }

  async function handleScheduleCreate(params: {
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
  }) {
    await withAction(
      () => createScheduledCampaign(params),
      `Scheduled flash sale "${params.name}" for ${params.targets.length} variants.`,
    );
  }

  async function handleScheduleAction(id: string, action: 'start' | 'revert' | 'delete') {
    const label =
      action === 'start'
        ? 'Flash sale started and pre-sale snapshot saved.'
        : action === 'revert'
          ? 'Flash sale ended and all prices auto-reverted.'
          : 'Scheduled flash sale removed.';
    await withAction(() => triggerScheduleAction(id, action), label);
  }

  async function handleMarketPriceApply(params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
  }) {
    await withAction(
      () => runMarketPriceEdit(params),
      `Updated market prices for ${params.targets.length} variants and recorded rollback snapshot.`,
    );
  }

  async function handleCreateDiscount(input: CreateAutoDiscountInput) {
    await withAction(
      () => createAutoDiscount(input),
      `Created automatic discount "${input.title}".`,
    );
  }

  async function handleDiscountAction(
    id: string,
    action: 'activate' | 'deactivate' | 'delete',
  ) {
    const label =
      action === 'activate'
        ? 'Automatic discount activated.'
        : action === 'deactivate'
          ? 'Automatic discount deactivated.'
          : 'Automatic discount deleted.';
    await withAction(() => triggerAutoDiscountAction(id, action), label);
  }

  async function handleRevertJob(jobId: string) {
    await withAction(
      () => revertHistoryJob(jobId),
      'Restored all affected variants to their exact pre-job snapshot.',
    );
  }

  function handleResetDemo() {
    const fresh = resetSandboxState();
    setWorkspace(fresh);
    setNotice({ kind: 'ok', text: 'Demo catalog, flash sales, and job history reset.' });
  }

  const activeSalesCount =
    workspace?.schedules.filter((s) => s.status === 'active' || s.status === 'scheduled').length ?? 0;
  const activeDiscountsCount =
    workspace?.discounts.filter((d) => d.status !== 'EXPIRED').length ?? 0;
  const appliedJobsCount =
    workspace?.jobs.filter((j) => j.status === 'applied').length ?? 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 1200 1200" width="36" height="36" aria-hidden="true">
                <rect width="1200" height="1200" fill="#114232" />
                <path
                  d="M 260.00 304.00 A 44.00 44.00 0 0 1 304.00 260.00 L 680.06 260.00 A 24.00 24.00 0 0 1 697.03 267.03 L 932.97 502.97 A 24.00 24.00 0 0 1 940.00 519.94 L 940.00 896.00 A 44.00 44.00 0 0 1 896.00 940.00 L 304.00 940.00 A 44.00 44.00 0 0 1 260.00 896.00 Z M 406.00 426.00 A 20.00 20.00 0 0 1 426.00 406.00 L 620.20 406.00 A 14.00 14.00 0 0 1 630.10 410.10 L 789.90 569.90 A 14.00 14.00 0 0 1 794.00 579.80 L 794.00 774.00 A 20.00 20.00 0 0 1 774.00 794.00 L 426.00 794.00 A 20.00 20.00 0 0 1 406.00 774.00 Z"
                  fill="#FAF8F4"
                  fillRule="evenodd"
                />
                <path
                  d="M 769.90 283.90 A 14.00 14.00 0 0 1 779.80 260.00 L 904.00 260.00 A 36.00 36.00 0 0 1 940.00 296.00 L 940.00 420.20 A 14.00 14.00 0 0 1 916.10 430.10 Z"
                  fill="#4ADE80"
                />
              </svg>
            </div>
            <div>
              <h1 className="brand-title">Inkbevel Price</h1>
              <p className="brand-sub">
                Bulk Price + Scheduled Flash Sales + Bulk Tags + Margin Guardrail
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="status-pill tabular">
              <span className={`status-dot ${workspace?.mode === 'live' ? '' : 'sandbox'}`} />
              {workspace?.mode === 'live'
                ? `Connected: ${workspace.shop}`
                : `Interactive Sandbox · ${workspace?.variants.length ?? 66} SKUs`}
            </span>

            {workspace?.mode !== 'live' && (
              <button type="button" className="btn btn-sm" onClick={handleResetDemo}>
                <RotateCcw size={13} aria-hidden="true" />
                Reset Demo Catalog
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setTab('plans')}
            >
              <CreditCard size={13} aria-hidden="true" />
              Plans &amp; Deploy
            </button>
          </div>
        </div>
      </header>

      <nav className="tab-nav" aria-label="Operations console sections">
        <div className="tab-nav-inner">
          <button
            type="button"
            className={`tab-btn ${tab === 'price' ? 'active' : ''}`}
            onClick={() => setTab('price')}
          >
            <Layers size={15} aria-hidden="true" />
            Bulk Price Editor
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'flash' ? 'active' : ''}`}
            onClick={() => setTab('flash')}
          >
            <CalendarClock size={15} aria-hidden="true" />
            Scheduled Flash Sales
            <span className="tab-count tabular">{activeSalesCount}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'markets' ? 'active' : ''}`}
            onClick={() => setTab('markets')}
          >
            <Globe size={15} aria-hidden="true" />
            Markets
            <span className="tab-count tabular">{workspace?.markets.length ?? 0}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'discounts' ? 'active' : ''}`}
            onClick={() => setTab('discounts')}
          >
            <Percent size={15} aria-hidden="true" />
            Auto Discounts
            <span className="tab-count tabular">{activeDiscountsCount}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            <History size={15} aria-hidden="true" />
            1-Click Rollback
            <span className="tab-count tabular">{appliedJobsCount}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'tags' ? 'active' : ''}`}
            onClick={() => setTab('tags')}
          >
            <Tag size={15} aria-hidden="true" />
            Bulk Tag Editor
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'plans' ? 'active' : ''}`}
            onClick={() => setTab('plans')}
          >
            <CreditCard size={15} aria-hidden="true" />
            Pricing &amp; Self-Host
          </button>
        </div>
      </nav>

      <main className="main-container">
        {notice && (
          <div className={`toast-bar ${notice.kind === 'error' ? 'error' : ''}`} role="status">
            <span>{notice.text}</span>
            <button type="button" className="btn btn-sm" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {!workspace ? (
          <div className="panel">
            <div className="empty-state">
              <h3>Loading Inkbevel Price catalog…</h3>
            </div>
          </div>
        ) : (
          <>
            {tab === 'price' && (
              <PriceEditorView
                variants={workspace.variants}
                busy={busy}
                onApply={handlePriceApply}
              />
            )}
            {tab === 'flash' && (
              <FlashSalesView
                variants={workspace.variants}
                schedules={workspace.schedules}
                mode={workspace.mode}
                busy={busy}
                onCreate={handleScheduleCreate}
                onAction={handleScheduleAction}
              />
            )}
            {tab === 'markets' && (
              <MarketPriceEditorView
                variants={workspace.variants}
                markets={workspace.markets}
                busy={busy}
                onApply={handleMarketPriceApply}
              />
            )}
            {tab === 'discounts' && (
              <AutoDiscountsView
                variants={workspace.variants}
                discounts={workspace.discounts}
                busy={busy}
                onCreate={handleCreateDiscount}
                onAction={handleDiscountAction}
              />
            )}
            {tab === 'history' && (
              <RollbackHistoryView
                jobs={workspace.jobs}
                busy={busy}
                onRevert={handleRevertJob}
                onLoadJobDetail={fetchJobDetail}
              />
            )}
            {tab === 'tags' && (
              <TagEditorView
                variants={workspace.variants}
                busy={busy}
                onApply={handleTagApply}
              />
            )}
            {tab === 'plans' && (
              <PlansDeployView mode={workspace.mode} currentPlan={workspace.plan} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
