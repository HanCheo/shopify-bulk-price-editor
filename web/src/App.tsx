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
              <svg viewBox="200 208 800 800" width="20" height="20" aria-hidden="true">
                <path
                  d="M 638.19 567.27 A 26.00 26.00 0 0 1 663.30 548.00 L 865.09 548.00 A 26.00 26.00 0 0 1 890.20 580.73 L 866.09 670.73 A 26.00 26.00 0 0 1 840.97 690.00 L 639.18 690.00 A 26.00 26.00 0 0 1 614.07 657.27 Z"
                  fill="#FFFFFF"
                  fillOpacity="0.62"
                />
                <path
                  d="M 588.21 753.79 A 24.00 24.00 0 0 1 611.39 736.00 L 715.70 736.00 A 24.00 24.00 0 0 1 738.88 766.21 L 719.05 840.21 A 24.00 24.00 0 0 1 695.87 858.00 L 591.56 858.00 A 24.00 24.00 0 0 1 568.38 827.79 Z"
                  fill="#FFFFFF"
                  fillOpacity="0.36"
                />
                <path
                  d="M 260.44 288.75 A 28.00 28.00 0 0 1 287.49 268.00 L 937.51 268.00 A 28.00 28.00 0 0 1 964.56 303.25 L 940.98 391.25 A 28.00 28.00 0 0 1 913.93 412.00 L 263.91 412.00 A 28.00 28.00 0 0 1 236.86 376.75 Z"
                  fill="#FFFFFF"
                />
                <path
                  d="M 462.44 476.75 A 28.00 28.00 0 0 1 489.49 456.00 L 587.51 456.00 A 28.00 28.00 0 0 1 614.56 491.25 L 497.73 927.25 A 28.00 28.00 0 0 1 470.68 948.00 L 372.66 948.00 A 28.00 28.00 0 0 1 345.61 912.75 Z"
                  fill="#FFFFFF"
                />
              </svg>
            </div>
            <div>
              <h1 className="brand-title">Takt</h1>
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
              <h3>Loading Takt catalog…</h3>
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
