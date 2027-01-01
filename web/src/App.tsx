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
import { useLocale } from './lib/i18n';
import {
  ApiError,
  createAutoDiscount,
  createScheduledCampaign,
  fetchJobDetail,
  isEmbeddedShopify,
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
  const { t } = useLocale();
  const [tab, setTab] = useState<ConsoleTab>('price');
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
    showPlansCta?: boolean;
  } | null>(null);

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
      setNotice({
        kind: 'error',
        text: (err as Error).message,
        showPlansCta: err instanceof ApiError && err.status === 402,
      });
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
      let next = await runBulkPriceEdit({ title, targets, rule }, workspace);
      if (tagRule && (tagRule.tagsInput.trim() || tagRule.replaceFrom.trim())) {
        next = await runBulkTagEdit(
          {
            title: `${title} (tags)`,
            targets,
            rule: tagRule,
          },
          next,
        );
      }
      return next;
    }, t(
      `Updated prices for ${targets.length} variants and recorded rollback snapshot.`,
      `${targets.length}개 옵션의 가격을 변경하고 복원 스냅샷을 저장했습니다.`,
    ));
  }

  async function handleTagApply(title: string, targets: ProductVariant[], rule: TagRule) {
    await withAction(
      () => runBulkTagEdit({ title, targets, rule }, workspace),
      t(
        `Updated tags across ${targets.length} variants with rollback snapshot.`,
        `${targets.length}개 옵션의 태그를 수정하고 복원 스냅샷을 저장했습니다.`,
      ),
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
      () => createScheduledCampaign(params, workspace),
      t(
        `Scheduled flash sale "${params.name}" for ${params.targets.length} variants.`,
        `"${params.name}" 타임세일을 ${params.targets.length}개 옵션에 예약했습니다.`,
      ),
    );
  }

  async function handleScheduleAction(id: string, action: 'start' | 'revert' | 'delete') {
    const label =
      action === 'start'
        ? t('Flash sale started and pre-sale snapshot saved.', '타임세일을 시작하고 변경 전 스냅샷을 저장했습니다.')
        : action === 'revert'
          ? t('Flash sale ended and all prices auto-reverted.', '타임세일을 종료하고 모든 가격을 자동 복원했습니다.')
          : t('Scheduled flash sale removed.', '예약된 타임세일을 삭제했습니다.');
    await withAction(() => triggerScheduleAction(id, action, workspace), label);
  }

  async function handleMarketPriceApply(params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
  }) {
    await withAction(
      () => runMarketPriceEdit(params, workspace),
      t(
        `Updated market prices for ${params.targets.length} variants and recorded rollback snapshot.`,
        `${params.targets.length}개 옵션의 마켓 가격을 수정하고 복원 스냅샷을 저장했습니다.`,
      ),
    );
  }

  async function handleCreateDiscount(input: CreateAutoDiscountInput) {
    await withAction(
      () => createAutoDiscount(input, workspace),
      t(
        `Created automatic discount "${input.title}".`,
        `"${input.title}" 자동 할인을 생성했습니다.`,
      ),
    );
  }

  async function handleDiscountAction(
    id: string,
    action: 'activate' | 'deactivate' | 'delete',
  ) {
    const label =
      action === 'activate'
        ? t('Automatic discount activated.', '자동 할인을 활성화했습니다.')
        : action === 'deactivate'
          ? t('Automatic discount deactivated.', '자동 할인을 비활성화했습니다.')
          : t('Automatic discount deleted.', '자동 할인을 삭제했습니다.');
    await withAction(() => triggerAutoDiscountAction(id, action, workspace), label);
  }

  async function handleRevertJob(jobId: string) {
    await withAction(
      () => revertHistoryJob(jobId, workspace),
      t(
        'Restored all affected variants to their exact pre-job snapshot.',
        '영향받은 모든 옵션을 작업 전 스냅샷으로 복원했습니다.',
      ),
    );
  }

  function handleResetDemo() {
    const fresh = resetSandboxState();
    setWorkspace(fresh);
    setNotice({
      kind: 'ok',
      text: t(
        'Demo catalog, flash sales, and job history reset.',
        '데모 카탈로그, 타임세일, 작업 이력을 초기화했습니다.',
      ),
    });
  }

  const embedded = isEmbeddedShopify();
  const activeSalesCount =
    workspace?.schedules.filter((s) => s.status === 'active' || s.status === 'scheduled').length ?? 0;
  const activeDiscountsCount =
    workspace?.discounts.filter((d) => d.status !== 'EXPIRED').length ?? 0;
  const appliedJobsCount =
    workspace?.jobs.filter((j) => j.status === 'applied').length ?? 0;

  const navItems: Array<{ id: ConsoleTab; href: string; label: string }> = [
    { id: 'price', href: '/', label: t('Bulk Price Editor', '대량 가격 편집') },
    { id: 'flash', href: '/flash-sales', label: t('Scheduled Flash Sales', '타임세일 예약') },
    { id: 'markets', href: '/markets', label: t('Markets', '마켓 가격') },
    { id: 'discounts', href: '/discounts', label: t('Auto Discounts', '자동 할인') },
    { id: 'history', href: '/rollback', label: t('1-Click Rollback', '1-클릭 복원') },
    { id: 'tags', href: '/tags', label: t('Bulk Tag Editor', '대량 태그 편집') },
    { id: 'plans', href: '/plans', label: t('Plans', '플랜') },
  ];

  return (
    <div className={`app-shell ${embedded ? 'is-embedded' : ''}`}>
      {embedded && (
        <s-app-nav>
          {navItems.map((item) => (
            <a
              key={item.id}
              href={item.href}
              rel={item.id === 'price' ? 'home' : undefined}
              onClick={(e) => {
                e.preventDefault();
                setTab(item.id);
              }}
            >
              {item.label}
            </a>
          ))}
        </s-app-nav>
      )}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 1200 1200" width="32" height="32" aria-hidden="true">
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
                {t(
                  'Bulk Price + Scheduled Flash Sales + Bulk Tags + Margin Guardrail',
                  '대량 가격 편집 · 타임세일 예약 · 대량 태그 · 마진 가드레일',
                )}
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            {workspace && (
              <button
                type="button"
                className="plan-pill-btn tabular"
                onClick={() => setTab('plans')}
                title={t('View plans and limits', '플랜 및 한도 보기')}
              >
                <span>{workspace.plan.charAt(0).toUpperCase() + workspace.plan.slice(1)}</span>
                {workspace.limits.monthlyVariantLimit !== null && (
                  <span className="plan-pill-quota">
                    {workspace.monthlyVariantCount}/{workspace.limits.monthlyVariantLimit}
                  </span>
                )}
              </button>
            )}

            <span className="status-pill tabular">
              <span className={`status-dot ${workspace?.mode === 'live' ? '' : 'sandbox'}`} />
              {workspace?.mode === 'live'
                ? t(`Connected: ${workspace.shop}`, `연결됨: ${workspace.shop}`)
                : t(
                    `Interactive Sandbox · ${workspace?.variants.length ?? 66} SKUs`,
                    `샌드박스 데모 · ${workspace?.variants.length ?? 66} SKU`,
                  )}
            </span>

            {workspace?.mode !== 'live' && (
              <button type="button" className="btn btn-sm" onClick={handleResetDemo}>
                <RotateCcw size={13} aria-hidden="true" />
                {t('Reset Demo Catalog', '데모 초기화')}
              </button>
            )}
          </div>
        </div>
      </header>

      <nav className="tab-nav" aria-label={t('Operations console sections', '운영 콘솔 탭')}>
        <div className="tab-nav-inner">
          <button
            type="button"
            className={`tab-btn ${tab === 'price' ? 'active' : ''}`}
            onClick={() => setTab('price')}
          >
            <Layers size={15} aria-hidden="true" />
            {t('Bulk Price Editor', '대량 가격 편집')}
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'flash' ? 'active' : ''}`}
            onClick={() => setTab('flash')}
          >
            <CalendarClock size={15} aria-hidden="true" />
            {t('Scheduled Flash Sales', '타임세일 예약')}
            <span className="tab-count tabular">{activeSalesCount}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'markets' ? 'active' : ''}`}
            onClick={() => setTab('markets')}
          >
            <Globe size={15} aria-hidden="true" />
            {t('Markets', '마켓 가격')}
            <span className="tab-count tabular">{workspace?.markets.length ?? 0}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'discounts' ? 'active' : ''}`}
            onClick={() => setTab('discounts')}
          >
            <Percent size={15} aria-hidden="true" />
            {t('Auto Discounts', '자동 할인')}
            <span className="tab-count tabular">{activeDiscountsCount}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            <History size={15} aria-hidden="true" />
            {t('1-Click Rollback', '1-클릭 복원')}
            <span className="tab-count tabular">{appliedJobsCount}</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'tags' ? 'active' : ''}`}
            onClick={() => setTab('tags')}
          >
            <Tag size={15} aria-hidden="true" />
            {t('Bulk Tag Editor', '대량 태그 편집')}
          </button>

          <button
            type="button"
            className={`tab-btn ${tab === 'plans' ? 'active' : ''}`}
            onClick={() => setTab('plans')}
          >
            <CreditCard size={15} aria-hidden="true" />
            {t('Plans', '플랜')}
          </button>
        </div>
      </nav>

      <main className="main-container">
        {notice && (
          <div
            className={`toast-bar ${notice.kind === 'error' ? 'error' : ''}`}
            role={notice.kind === 'error' ? 'alert' : 'status'}
          >
            <span>{notice.text}</span>
            <div className="toast-actions">
              {notice.showPlansCta && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setNotice(null);
                    setTab('plans');
                  }}
                >
                  {t('View Plans', '플랜 보기')}
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setNotice(null)}>
                {t('Dismiss', '닫기')}
              </button>
            </div>
          </div>
        )}

        {!workspace ? (
          <div className="panel">
            <div className="empty-state">
              <h3>{t('Loading Inkbevel Price catalog…', 'Inkbevel Price 카탈로그를 불러오는 중…')}</h3>
            </div>
          </div>
        ) : (
          <>
            {tab === 'price' && (
              <PriceEditorView
                variants={workspace.variants}
                currencyCode={workspace.currencyCode}
                limits={workspace.limits}
                monthlyVariantCount={workspace.monthlyVariantCount}
                busy={busy}
                onApply={handlePriceApply}
                onOpenPlans={() => setTab('plans')}
              />
            )}
            {tab === 'flash' && (
              <FlashSalesView
                variants={workspace.variants}
                schedules={workspace.schedules}
                currencyCode={workspace.currencyCode}
                limits={workspace.limits}
                mode={workspace.mode}
                busy={busy}
                onCreate={handleScheduleCreate}
                onAction={handleScheduleAction}
                onOpenPlans={() => setTab('plans')}
              />
            )}
            {tab === 'markets' && (
              <MarketPriceEditorView
                variants={workspace.variants}
                markets={workspace.markets}
                currencyCode={workspace.currencyCode}
                limits={workspace.limits}
                busy={busy}
                onApply={handleMarketPriceApply}
                onOpenPlans={() => setTab('plans')}
              />
            )}
            {tab === 'discounts' && (
              <AutoDiscountsView
                variants={workspace.variants}
                discounts={workspace.discounts}
                currencyCode={workspace.currencyCode}
                busy={busy}
                onCreate={handleCreateDiscount}
                onAction={handleDiscountAction}
              />
            )}
            {tab === 'history' && (
              <RollbackHistoryView
                jobs={workspace.jobs}
                currencyCode={workspace.currencyCode}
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
