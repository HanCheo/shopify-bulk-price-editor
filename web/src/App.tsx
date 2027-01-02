import { useEffect, useState } from 'react';
import { AutoDiscountsView } from './components/AutoDiscountsView';
import { CatalogInventoryView } from './components/CatalogInventoryView';
import { CsvImportView } from './components/CsvImportView';
import { FlashSalesView } from './components/FlashSalesView';
import { HomeView } from './components/HomeView';
import { MarginAuditView } from './components/MarginAuditView';
import { MarginDriftView } from './components/MarginDriftView';
import { MarketPriceEditorView } from './components/MarketPriceEditorView';
import { OmnibusComplianceView } from './components/OmnibusComplianceView';
import { PlansDeployView } from './components/PlansDeployView';
import { PolarisBanner, PolarisSelect } from './components/PolarisPrimitives';
import { PriceEditorView } from './components/PriceEditorView';
import { RollbackHistoryView } from './components/RollbackHistoryView';
import { SettingsView } from './components/SettingsView';
import { TagEditorView } from './components/TagEditorView';
import {
  LOCALE_SHORT_LABELS,
  reconcileRemoteLocalePreference,
  SUPPORTED_LOCALES,
  useLocale,
  type LocalePreference,
} from './lib/i18n';
import type { MarginAuditScanOptions } from './lib/marginAuditEngine';
import {
  ApiError,
  acknowledgeMarginDriftAlert,
  applySafeFloorPrices,
  cancelSubscription,
  captureOmnibusBaseline,
  createScheduledCampaign,
  createStudioDiscount,
  fetchJobDetail,
  fetchShopSettings,
  getBillingReturnParams,
  isEmbeddedShopify,
  isSettingsBackendEnabled,
  loadInitialSandboxWorkspace,
  loadWorkspace,
  resetSandboxState,
  revertHistoryJob,
  runBulkCatalogEdit,
  runBulkInventoryEdit,
  runBulkPriceEdit,
  runBulkTagEdit,
  runCsvImportApply,
  runMarginDriftCheck,
  runMarketPriceEdit,
  runMarketsMarginLock,
  saveMarginDriftConfig,
  saveShopSettings,
  switchSandboxPlan,
  syncOmnibusMetafields,
  triggerAutoDiscountAction,
  triggerScheduleAction,
  type WorkspaceSnapshot,
} from './lib/storeClient';
import type {
  BillingInterval,
  CatalogRule,
  ConsoleTab,
  CsvGuardrailOptions,
  DiscountDeliveryMethod,
  DiscountDraftInput,
  FilterSpec,
  InventoryRule,
  JobRuleConfig,
  LoadedEditorDraft,
  MarginDriftConfig,
  MarketPriceRule,
  MarketsMarginLockInput,
  OmnibusMetafieldSyncResult,
  PlanKey,
  PriceJob,
  PriceRule,
  ProductVariant,
  TagRule,
} from './types';

const TAB_PATH_MAP: Record<string, ConsoleTab> = {
  '/': 'home',
  '/bulk-price-editor': 'price',
  '/price': 'price',
  '/margin-audit': 'audit',
  '/csv-import': 'csv',
  '/catalog': 'catalog',
  '/flash-sales': 'flash',
  '/markets': 'markets',
  '/margin-drift': 'drift',
  '/discounts': 'discounts',
  '/omnibus': 'omnibus',
  '/rollback': 'history',
  '/tags': 'tags',
  '/plans': 'plans',
  '/settings': 'settings',
};

const VALID_TABS: Record<ConsoleTab, true> = {
  home: true,
  price: true,
  audit: true,
  csv: true,
  catalog: true,
  flash: true,
  markets: true,
  drift: true,
  discounts: true,
  omnibus: true,
  history: true,
  tags: true,
  plans: true,
  settings: true,
};

function getInitialTab(): ConsoleTab {
  if (typeof window === 'undefined') return 'home';
  const params = new URLSearchParams(window.location.search);
  const queryTab = params.get('tab') as ConsoleTab | null;
  if (queryTab && queryTab in VALID_TABS) return queryTab;
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return TAB_PATH_MAP[path] ?? 'home';
}

function WorkspaceSkeleton() {
  const { t } = useLocale();
  return (
    <div className="ink-split" aria-busy="true">
      <div className="ink-split-panel">
        <s-section accessibilityLabel={t('Loading rule configuration', '규칙 설정 불러오는 중')}>
          <div className="form-stack">
            <div className="skeleton-bar" style={{ width: '55%' }} />
            <div className="skeleton-bar" style={{ width: '100%', height: 32 }} />
            <div className="skeleton-bar" style={{ width: '100%', height: 32 }} />
            <div className="skeleton-bar" style={{ width: '100%', height: 32 }} />
            <div className="skeleton-bar" style={{ width: '80%', height: 32 }} />
            <div className="skeleton-bar" style={{ width: '100%', height: 36 }} />
          </div>
        </s-section>
      </div>
      <div className="ink-split-main">
        <s-section
          padding="none"
          accessibilityLabel={t('Loading product table', '상품 테이블 불러오는 중')}
        >
          <div className="table-meta-bar">
            <div className="skeleton-bar" style={{ width: 220 }} />
            <div className="skeleton-bar" style={{ width: 120 }} />
          </div>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton-table-row">
              <div className="skeleton-thumb" />
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="skeleton-bar" style={{ width: '42%' }} />
                <div className="skeleton-bar" style={{ width: '26%', height: 10 }} />
              </div>
              <div className="skeleton-bar" style={{ width: 64 }} />
              <div className="skeleton-bar" style={{ width: 64 }} />
              <div className="skeleton-bar" style={{ width: 72 }} />
            </div>
          ))}
        </s-section>
      </div>
    </div>
  );
}

export default function App() {
  const { lang, preference, setPreference, t } = useLocale();
  const [tab, setTab] = useState<ConsoleTab>(getInitialTab);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(() =>
    loadInitialSandboxWorkspace(),
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
    showPlansCta?: boolean;
  } | null>(null);
  const [loadedDraft, setLoadedDraft] = useState<LoadedEditorDraft | null>(null);
  const [auditRiskSummary, setAuditRiskSummary] = useState<{
    riskCount: number;
    lossCount: number;
    belowFloorCount: number;
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const embedded = isEmbeddedShopify();

  function applyWorkspaceUpdate(next: WorkspaceSnapshot) {
    setWorkspace(next);
    setAuditRiskSummary(null);
  }

  function showFeedback(
    kind: 'ok' | 'error',
    text: string,
    showPlansCta?: boolean,
    forceBanner?: boolean,
  ) {
    if (embedded && !showPlansCta && !forceBanner && workspace && window.shopify?.toast?.show) {
      window.shopify.toast.show(text, { isError: kind === 'error' });
      setNotice(null);
      return;
    }
    setNotice({ kind, text, showPlansCta });
  }

  function loadInitialWorkspace(fromBilling: boolean) {
    setLoadError(null);
    void loadWorkspace({ refreshBilling: fromBilling })
      .then((snap) => {
        setWorkspace(snap);
        setLoadError(null);
        if (fromBilling && snap.mode === 'live') {
          if (snap.plan !== 'free') {
            showFeedback(
              'ok',
              t(
                `${snap.limits.name} is now active.`,
                `${snap.limits.name} 플랜이 활성화되었습니다.`,
              ),
              false,
              true,
            );
          }
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            const url = new URL(window.location.href);
            url.searchParams.delete('plan');
            url.searchParams.delete('charge_id');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }
      })
      .catch((err: Error) => {
        const message = err.message || t('Unable to load store workspace.', '스토어 작업 공간을 불러올 수 없습니다.');
        setLoadError(message);
        showFeedback('error', message, false, true);
      });
  }

  useEffect(() => {
    const billingReturn = getBillingReturnParams();
    const fromBilling = Boolean(billingReturn.plan || billingReturn.chargeId);
    if (workspace && !fromBilling) return;
    loadInitialWorkspace(fromBilling);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncTabFromUrl = () => setTab(getInitialTab());
    window.addEventListener('popstate', syncTabFromUrl);
    return () => window.removeEventListener('popstate', syncTabFromUrl);
  }, []);

  useEffect(() => {
    if (!isSettingsBackendEnabled()) return;
    let cancelled = false;
    void fetchShopSettings().then((settings) => {
      if (cancelled || !settings) return;
      if (settings.localePreference !== 'auto') {
        reconcileRemoteLocalePreference(settings.localePreference);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function withAction(fn: () => Promise<WorkspaceSnapshot>, okMsg: string) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await fn();
      applyWorkspaceUpdate(next);
      showFeedback('ok', okMsg);
    } catch (err) {
      showFeedback(
        'error',
        (err as Error).message,
        err instanceof ApiError && (err.status === 402 || err.status === 403),
      );
    } finally {
      setBusy(false);
    }
  }

function isValidCompanionTagRule(tagRule?: TagRule | null): tagRule is TagRule {
  if (!tagRule) return false;
  if (tagRule.op === 'replace') {
    return (
      tagRule.replaceFrom.trim().length > 0 &&
      !tagRule.replaceFrom.includes(',') &&
      !tagRule.replaceTo.includes(',')
    );
  }
  return tagRule.tagsInput.split(',').some((t) => t.trim().length > 0);
}

  async function handlePriceApply(
    title: string,
    targets: ProductVariant[],
    rule: PriceRule,
    tagRule?: TagRule | null,
    configFilter?: FilterSpec,
  ) {
    await withAction(async () => {
      let next = await runBulkPriceEdit({ title, targets, rule, configFilter }, workspace);
      applyWorkspaceUpdate(next);
      const canRunCompanionTags = (next.limits.maxSnapshotJobs ?? 1) > 1;
      if (canRunCompanionTags && isValidCompanionTagRule(tagRule)) {
        next = await runBulkTagEdit(
          {
            title: `${title} (tags)`,
            targets,
            rule: tagRule,
            configFilter,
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

  async function handleTagApply(
    title: string,
    targets: ProductVariant[],
    rule: TagRule,
    configFilter?: FilterSpec,
  ) {
    await withAction(
      () => runBulkTagEdit({ title, targets, rule, configFilter }, workspace),
      t(
        `Updated tags across ${targets.length} variants with rollback snapshot.`,
        `${targets.length}개 옵션의 태그를 수정하고 복원 스냅샷을 저장했습니다.`,
      ),
    );
  }

  async function handleCsvImportApply(params: {
    title: string;
    csv: string;
    guardrail: CsvGuardrailOptions;
  }) {
    await withAction(
      () => runCsvImportApply(params, workspace),
      t(
        'Applied CSV bulk import and recorded full rollback snapshot.',
        'CSV 대량 가져오기를 적용하고 전체 복원 스냅샷을 저장했습니다.',
      ),
    );
  }

  async function handleCatalogApply(
    title: string,
    targets: ProductVariant[],
    rule: CatalogRule,
  ) {
    const productCount = new Set(targets.map((v) => v.productId)).size;
    await withAction(
      () => runBulkCatalogEdit({ title, targets, rule }, workspace),
      t(
        `Updated catalog fields for ${productCount} products with rollback snapshot.`,
        `${productCount}개 상품의 카탈로그 정보를 수정하고 복원 스냅샷을 저장했습니다.`,
      ),
    );
  }

  async function handleInventoryApply(params: {
    title: string;
    locationId: string;
    locationName: string;
    targets: ProductVariant[];
    rule: InventoryRule;
    levels?: Record<string, number>;
  }) {
    await withAction(
      () => runBulkInventoryEdit(params, workspace),
      t(
        `Updated inventory quantities for ${params.targets.length} variants with rollback snapshot.`,
        `${params.targets.length}개 옵션의 재고 수량을 수정하고 복원 스냅샷을 저장했습니다.`,
      ),
    );
  }

  function handleLoadJobConfig(source: {
    kind: PriceJob['kind'];
    title?: string;
    config?: JobRuleConfig;
  }) {
    if (!source.config) return;
    setLoadedDraft({
      nonce: Date.now() + Math.random(),
      kind: source.kind,
      title: source.title,
      config: source.config,
    });
    navigateToTab(source.kind === 'tags' ? 'tags' : 'price');
    showFeedback(
      'ok',
      source.title
        ? t(
            `Loaded "${source.title}" into editor.`,
            `"${source.title}" 규칙을 편집기에 불러왔습니다.`,
          )
        : t('Loaded rule into editor.', '규칙을 편집기에 불러왔습니다.'),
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
        ? t(
            'Flash sale started and pre-sale snapshot saved.',
            '타임세일을 시작하고 변경 전 스냅샷을 저장했습니다.',
          )
        : action === 'revert'
          ? t(
              'Flash sale ended and all prices auto-reverted.',
              '타임세일을 종료하고 모든 가격을 자동 복원했습니다.',
            )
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

  async function handleMarketsMarginLockApply(params: {
    input: MarketsMarginLockInput;
    targets: ProductVariant[];
  }) {
    await withAction(
      () => runMarketsMarginLock(params, workspace),
      t(
        'Applied VAT · FX · Shipping Margin Lock and recorded 1-Click Rollback snapshot.',
        'VAT · 환율 · 배송비 마진 고정가를 적용하고 1-클릭 복원 스냅샷을 저장했습니다.',
      ),
    );
  }

  async function handleSaveDriftConfig(patch: Partial<MarginDriftConfig>) {
    await withAction(
      () => saveMarginDriftConfig(patch, workspace),
      t('Saved Margin Drift Guard settings.', '상시 마진 감시 설정을 저장했습니다.'),
    );
  }

  async function handleRunDriftNow() {
    setBusy(true);
    setNotice(null);
    try {
      const { workspace: next, alertTriggered } = await runMarginDriftCheck(workspace);
      applyWorkspaceUpdate(next);
      showFeedback(
        'ok',
        alertTriggered
          ? t(
              'Margin scan complete — drift alert recorded below.',
              '마진 점검 완료 — 이탈 알림이 아래에 기록되었습니다.',
            )
          : t(
              'Margin scan complete — all costed SKUs meet your floor margin.',
              '마진 점검 완료 — 원가가 입력된 모든 SKU가 목표 마진을 충족합니다.',
            ),
      );
    } catch (err) {
      showFeedback(
        'error',
        (err as Error).message,
        err instanceof ApiError && (err.status === 402 || err.status === 403),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleAckDriftAlert(alertId: string) {
    await withAction(
      () => acknowledgeMarginDriftAlert(alertId, workspace),
      t('Margin drift alert acknowledged.', '마진 이탈 알림을 확인 처리했습니다.'),
    );
  }

  async function handleCreateDiscount(draft: DiscountDraftInput) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await createStudioDiscount(draft, workspace);
      applyWorkspaceUpdate(result.workspace);
      showFeedback(
        'ok',
        result.discount.code
          ? t(
              `Created discount code "${result.discount.code}".`,
              `"${result.discount.code}" 할인 코드를 생성했습니다.`,
            )
          : t(
              `Created discount "${result.discount.title}".`,
              `"${result.discount.title}" 할인을 생성했습니다.`,
            ),
      );
      return { discount: result.discount, shareUrl: result.shareUrl };
    } catch (err) {
      const isMissingScope = err instanceof ApiError && err.status === 403 && Boolean(err.missingScope);
      if (!isMissingScope) {
        showFeedback(
          'error',
          (err as Error).message,
          err instanceof ApiError && err.status === 402,
        );
      }
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscountAction(
    id: string,
    action: 'activate' | 'deactivate' | 'delete',
    method?: DiscountDeliveryMethod,
  ) {
    const label =
      action === 'activate'
        ? t('Discount activated.', '할인을 활성화했습니다.')
        : action === 'deactivate'
          ? t('Discount deactivated.', '할인을 비활성화했습니다.')
          : t('Discount deleted.', '할인을 삭제했습니다.');
    setBusy(true);
    setNotice(null);
    try {
      const next = await triggerAutoDiscountAction(id, action, workspace, method);
      applyWorkspaceUpdate(next);
      showFeedback('ok', label);
    } catch (err) {
      const isMissingScope = err instanceof ApiError && err.status === 403 && Boolean(err.missingScope);
      if (!isMissingScope) {
        showFeedback(
          'error',
          (err as Error).message,
          err instanceof ApiError && err.status === 402,
        );
      }
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleApplySafePrices(params: {
    variantIds: string[];
    options: MarginAuditScanOptions;
  }) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await applySafeFloorPrices(params, workspace);
      applyWorkspaceUpdate(result.workspace);
      showFeedback(
        'ok',
        t(
          `Raised ${result.appliedCount} SKU(s) to safe floor prices and recorded a 1-Click Rollback snapshot.`,
          `${result.appliedCount}개 SKU를 안전 하한가로 인상하고 1-클릭 복원 스냅샷을 저장했습니다.`,
        ),
      );
    } catch (err) {
      showFeedback(
        'error',
        (err as Error).message,
        err instanceof ApiError && (err.status === 402 || err.status === 403),
      );
    } finally {
      setBusy(false);
    }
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

  async function handleCaptureOmnibusBaseline() {
    setBusy(true);
    setNotice(null);
    try {
      const { workspace: next, capturedCount } = await captureOmnibusBaseline(workspace);
      applyWorkspaceUpdate(next);
      showFeedback(
        'ok',
        t(
          `Captured EU Omnibus 30-day baseline for ${capturedCount.toLocaleString()} variants.`,
          `${capturedCount.toLocaleString()}개 옵션의 EU Omnibus 30일 기준가를 캡처했습니다.`,
        ),
      );
    } catch (err) {
      showFeedback(
        'error',
        (err as Error).message,
        err instanceof ApiError && (err.status === 402 || err.status === 403),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncOmnibusMetafields(): Promise<OmnibusMetafieldSyncResult | null> {
    setNotice(null);
    try {
      const result = await syncOmnibusMetafields(workspace);
      showFeedback(
        'ok',
        t(
          `Synced EU Omnibus 30-day lowest prices for ${result.syncedCount.toLocaleString()} variants.`,
          `${result.syncedCount.toLocaleString()}개 옵션의 EU Omnibus 30일 최저가를 스토어프런트에 동기화했습니다.`,
        ),
      );
      return result;
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      if (apiErr && (apiErr.status === 402 || apiErr.status === 403)) {
        showFeedback('error', apiErr.message, true);
      }
      throw err;
    }
  }

  function handleSandboxPlanSelect(plan: PlanKey, interval?: BillingInterval) {
    const updated = switchSandboxPlan(plan, interval);
    applyWorkspaceUpdate(updated);
  }

  async function handleCancelSubscription() {
    const result = await cancelSubscription(workspace);
    applyWorkspaceUpdate(result.workspace);
  }

  function handleResetDemo() {
    const fresh = resetSandboxState();
    applyWorkspaceUpdate(fresh);
    showFeedback(
      'ok',
      t(
        'Demo catalog, flash sales, and job history reset.',
        '데모 카탈로그, 타임세일, 작업 이력을 초기화했습니다.',
      ),
    );
  }

  const activeSalesCount =
    workspace?.schedules.filter((s) => s.status === 'active' || s.status === 'scheduled').length ??
    0;
  const activeDiscountsCount =
    workspace?.discounts.filter((d) => d.status !== 'EXPIRED').length ?? 0;
  const omnibusViolationsCount = workspace?.omnibusLedger.summary.violationCount ?? 0;
  const appliedJobsCount = workspace?.jobs.filter((j) => j.status === 'applied').length ?? 0;

  const navItems: Array<{
    id: ConsoleTab;
    href: string;
    label: string;
    primary?: boolean;
    badge?: string;
  }> = [
    {
      id: 'home',
      href: '/',
      label: t('Home', '홈'),
      primary: true,
    },
    {
      id: 'price',
      href: '/bulk-price-editor',
      label: t('Bulk Price Editor', '대량 가격 편집'),
      primary: true,
    },
    {
      id: 'discounts',
      href: '/discounts',
      label: t('Safe Discounts', '안전 할인'),
      primary: true,
      badge: String(activeDiscountsCount),
    },
    {
      id: 'flash',
      href: '/flash-sales',
      label: t('Scheduled Sales', '타임세일 예약'),
      primary: true,
      badge: String(activeSalesCount),
    },
    {
      id: 'audit',
      href: '/margin-audit',
      label: t('Margin Audit', '적자·할인 중첩 진단'),
      primary: true,
      ...(auditRiskSummary !== null ? { badge: String(auditRiskSummary.riskCount) } : {}),
    },
    {
      id: 'markets',
      href: '/markets',
      label: t('Markets', '마켓 가격'),
      primary: true,
      badge: String(workspace?.markets.length ?? 0),
    },
    {
      id: 'history',
      href: '/rollback',
      label: t('1-Click Rollback', '1-클릭 복원'),
      primary: true,
      badge: String(appliedJobsCount),
    },
    {
      id: 'plans',
      href: '/plans',
      label: t('Plans', '플랜'),
      primary: true,
    },
    {
      id: 'settings',
      href: '/settings',
      label: t('Settings', '설정'),
      primary: true,
    },
    {
      id: 'csv',
      href: '/csv-import',
      label: t('CSV Import', 'CSV 가져오기'),
    },
    {
      id: 'catalog',
      href: '/catalog',
      label: t('Catalog & Inventory', '카탈로그 · 재고'),
    },
    {
      id: 'drift',
      href: '/margin-drift',
      label: t('Margin Drift Guard', '상시 마진 감시'),
      badge: String(workspace?.marginDrift.summary.openAlerts ?? 0),
    },
    {
      id: 'omnibus',
      href: '/omnibus',
      label: t('EU Omnibus', 'EU 30일 최저가'),
      badge: omnibusViolationsCount > 0 ? String(omnibusViolationsCount) : undefined,
    },
    {
      id: 'tags',
      href: '/tags',
      label: t('Bulk Tag Editor', '대량 태그 편집'),
    },
  ];

  const primaryNavItems = navItems.filter((item) => item.primary);
  const secondaryNavItems = navItems.filter((item) => !item.primary);
  const activeNav = navItems.find((item) => item.id === tab) ?? navItems[0];
  const isSecondaryTab = secondaryNavItems.some((item) => item.id === tab);

  function navigateToTab(nextTab: ConsoleTab) {
    setTab(nextTab);
    if (embedded && typeof window !== 'undefined' && window.history?.pushState) {
      const target = navItems.find((item) => item.id === nextTab);
      if (target) {
        const nextUrl = `${target.href}${window.location.search}`;
        if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
          window.history.pushState({}, '', nextUrl);
        }
      }
    }
  }

  const planName = workspace
    ? workspace.plan.charAt(0).toUpperCase() + workspace.plan.slice(1)
    : '';
  const planQuota =
    workspace && workspace.limits.monthlyVariantLimit !== null
      ? `${workspace.monthlyVariantCount}/${workspace.limits.monthlyVariantLimit}`
      : null;

  const captureMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('capture') === '1';

  const standaloneHomeBase =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/demo')
      ? '/'
      : 'https://inkbevel.com/';
  const standaloneHomeUrl = ['en', 'ko', 'ja', 'de', 'fr', 'es'].includes(lang)
    ? `${standaloneHomeBase}?lang=${encodeURIComponent(lang)}`
    : standaloneHomeBase;

  return (
    <div className="app-shell">
      {!embedded && !captureMode && (
        <header className="standalone-top-bar">
          <div className="standalone-top-bar-inner">
            <a
              className="standalone-brand-link"
              href={standaloneHomeUrl}
              aria-label={t('Inkbevel Home', 'Inkbevel 홈')}
            >
              <span className="standalone-brand-name">Inkbevel</span>
              <span className="standalone-brand-sub">Bulk Editor</span>
            </a>

            <a className="standalone-home-link" href={standaloneHomeUrl}>
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M10.5 3.5L6 8l4.5 4.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>{t('Back to inkbevel.com', 'inkbevel.com 홈으로')}</span>
            </a>
          </div>
        </header>
      )}

      {embedded && (
        <s-app-nav>
          {primaryNavItems.map((item) => (
            <a
              key={item.id}
              href={item.href}
              rel={item.id === 'home' ? 'home' : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigateToTab(item.id);
              }}
            >
              {item.label}
            </a>
          ))}
        </s-app-nav>
      )}

      <s-page
        heading={!embedded ? `Inkbevel Bulk Editor — ${activeNav.label}` : activeNav.label}
        inlineSize="large"
      >
        {!embedded && !captureMode && (
          <s-link slot="breadcrumb-actions" href={standaloneHomeUrl}>
            {t('Inkbevel Home', 'Inkbevel 홈')}
          </s-link>
        )}

        {embedded && workspace && !captureMode && (
          <>
            <s-button
              slot="secondary-actions"
              variant="secondary"
              icon="apps"
              commandFor="app-more-tools-menu"
              command="--toggle"
            >
              {t('More tools', '추가 도구')}
            </s-button>
            <s-menu
              id="app-more-tools-menu"
              accessibilityLabel={t('More tools', '추가 도구')}
            >
              {secondaryNavItems.map((item) => {
                const isActive = tab === item.id;
                const label =
                  item.badge && item.badge !== '0'
                    ? `${item.label} (${item.badge})`
                    : item.label;
                return (
                  <s-button
                    key={item.id}
                    icon={isActive ? 'check' : undefined}
                    commandFor="app-more-tools-menu"
                    command="--hide"
                    onClick={() => navigateToTab(item.id)}
                  >
                    {label}
                  </s-button>
                );
              })}
            </s-menu>
          </>
        )}

        {workspace && tab !== 'plans' && !captureMode && (
          <s-button
            slot="secondary-actions"
            variant="secondary"
            onClick={() => navigateToTab('plans')}
          >
            {t('Plans & Limits', '플랜 및 한도')}
          </s-button>
        )}

        {workspace && workspace.mode !== 'live' && !captureMode && (
          <s-button
            slot="secondary-actions"
            variant="secondary"
            icon="reset"
            onClick={handleResetDemo}
          >
            {t('Reset Demo Catalog', '데모 초기화')}
          </s-button>
        )}

        <s-stack direction="block" gap="base">
          {!embedded && workspace && (
            <nav
              className="standalone-nav-bar"
              aria-label={t('Console navigation', '콘솔 메뉴')}
            >
              <div className="standalone-nav-tabs" role="tablist">
                {primaryNavItems.map((item) => (
                  <s-press-button
                    key={item.id}
                    variant="tertiary"
                    pressed={tab === item.id || undefined}
                    onClick={() => navigateToTab(item.id)}
                  >
                    {item.badge ? `${item.label} (${item.badge})` : item.label}
                  </s-press-button>
                ))}
                <div className="standalone-more-select">
                  <PolarisSelect
                    id="sandbox-more-tools-select"
                    label={t('More tools', '추가 도구')}
                    labelHidden
                    value={isSecondaryTab ? tab : ''}
                    options={[
                      {
                        value: '',
                        label: t('More tools…', '추가 도구…'),
                      },
                      ...secondaryNavItems.map((item) => ({
                        value: item.id,
                        label: item.badge ? `${item.label} (${item.badge})` : item.label,
                      })),
                    ]}
                    onChange={(next) => {
                      if (next && next in VALID_TABS) {
                        navigateToTab(next as ConsoleTab);
                      }
                    }}
                  />
                </div>
              </div>

              {!captureMode && (
                <div className="standalone-nav-meta">
                  {workspace.mode === 'live' ? (
                    <s-badge tone={workspace.plan === 'free' ? 'info' : 'success'}>
                      {planQuota ? `${planName} · ${planQuota}` : planName}
                    </s-badge>
                  ) : (
                    <s-badge tone="caution">
                      {t(
                        `Interactive Sandbox · ${workspace.variants.length} SKUs`,
                        `샌드박스 데모 · ${workspace.variants.length} SKU`,
                      )}
                    </s-badge>
                  )}

                  <div className="standalone-lang-select">
                    <PolarisSelect
                      id="sandbox-locale-select"
                      label={t('Display language', '표시 언어')}
                      labelHidden
                      value={preference}
                      options={[
                        {
                          value: 'auto',
                          label: t(
                            `Auto (${LOCALE_SHORT_LABELS[lang]})`,
                            `자동 (${LOCALE_SHORT_LABELS[lang]})`,
                          ),
                        },
                        ...SUPPORTED_LOCALES.map((code) => ({
                          value: code,
                          label: LOCALE_SHORT_LABELS[code],
                        })),
                      ]}
                      onChange={(next) => {
                        const nextPref = next as LocalePreference;
                        setPreference(nextPref);
                        if (isSettingsBackendEnabled()) {
                          void saveShopSettings(nextPref).catch(() => {
                            // Local preference is already applied; Settings tab surfaces retry errors.
                          });
                        }
                      }}
                    />
                  </div>
                </div>
              )}
            </nav>
          )}

          {notice && (
            <PolarisBanner
              tone={notice.kind === 'error' ? 'critical' : 'success'}
              onDismiss={() => setNotice(null)}
              action={
                notice.showPlansCta
                  ? {
                      content: t('View Plans', '플랜 보기'),
                      onAction: () => {
                        setNotice(null);
                        navigateToTab('plans');
                      },
                    }
                  : undefined
              }
            >
              <s-paragraph>{notice.text}</s-paragraph>
            </PolarisBanner>
          )}

          {!workspace ? (
            loadError ? (
              <s-section accessibilityLabel={t('Workspace load error', '작업 공간 로드 오류')}>
                <s-box padding="large">
                  <s-stack direction="block" gap="base" alignItems="center">
                    <s-heading>
                      {t('Unable to load store workspace', '스토어 작업 공간을 불러올 수 없습니다')}
                    </s-heading>
                    <s-paragraph color="subdued">{loadError}</s-paragraph>
                    <s-button
                      variant="primary"
                      icon="refresh"
                      onClick={() => {
                        setNotice(null);
                        const billingReturn = getBillingReturnParams();
                        loadInitialWorkspace(Boolean(billingReturn.plan || billingReturn.chargeId));
                      }}
                    >
                      {t('Retry', '다시 시도')}
                    </s-button>
                  </s-stack>
                </s-box>
              </s-section>
            ) : (
              <WorkspaceSkeleton />
            )
          ) : (
            <>
              {tab === 'home' && (
                <HomeView
                  workspace={workspace}
                  auditRiskSummary={auditRiskSummary}
                  busy={busy}
                  onNavigate={navigateToTab}
                  onRevertJob={handleRevertJob}
                />
              )}
              {tab === 'price' && (
                <PriceEditorView
                  shop={workspace.shop}
                  variants={workspace.variants}
                  jobs={workspace.jobs}
                  omnibusLedger={workspace.omnibusLedger}
                  currencyCode={workspace.currencyCode}
                  limits={workspace.limits}
                  monthlyVariantCount={workspace.monthlyVariantCount}
                  busy={busy}
                  loadedDraft={loadedDraft}
                  onApply={handlePriceApply}
                  onLoadJobConfig={handleLoadJobConfig}
                  onOpenOmnibus={() => navigateToTab('omnibus')}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'audit' && (
                <MarginAuditView
                  workspace={workspace}
                  variants={workspace.variants}
                  currencyCode={workspace.currencyCode}
                  plan={workspace.plan}
                  limits={workspace.limits}
                  mode={workspace.mode}
                  busy={busy}
                  onApplySafePrices={handleApplySafePrices}
                  onOpenPlans={() => navigateToTab('plans')}
                  onScanSummary={(summary) => setAuditRiskSummary(summary)}
                />
              )}
              {tab === 'csv' && (
                <CsvImportView
                  variants={workspace.variants}
                  currencyCode={workspace.currencyCode}
                  limits={workspace.limits}
                  monthlyVariantCount={workspace.monthlyVariantCount}
                  busy={busy}
                  onApply={handleCsvImportApply}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'catalog' && (
                <CatalogInventoryView
                  variants={workspace.variants}
                  limits={workspace.limits}
                  monthlyVariantCount={workspace.monthlyVariantCount}
                  busy={busy}
                  onApplyCatalog={handleCatalogApply}
                  onApplyInventory={handleInventoryApply}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'flash' && (
                <FlashSalesView
                  variants={workspace.variants}
                  schedules={workspace.schedules}
                  omnibusLedger={workspace.omnibusLedger}
                  currencyCode={workspace.currencyCode}
                  limits={workspace.limits}
                  mode={workspace.mode}
                  busy={busy}
                  onCreate={handleScheduleCreate}
                  onAction={handleScheduleAction}
                  onOpenOmnibus={() => navigateToTab('omnibus')}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'markets' && (
                <MarketPriceEditorView
                  variants={workspace.variants}
                  markets={workspace.markets}
                  currencyCode={workspace.currencyCode}
                  mode={workspace.mode}
                  limits={workspace.limits}
                  busy={busy}
                  onApply={handleMarketPriceApply}
                  onApplyMarginLock={handleMarketsMarginLockApply}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'drift' && (
                <MarginDriftView
                  status={workspace.marginDrift}
                  currencyCode={workspace.currencyCode}
                  plan={workspace.plan}
                  mode={workspace.mode}
                  busy={busy}
                  onSaveConfig={handleSaveDriftConfig}
                  onRunNow={handleRunDriftNow}
                  onAcknowledge={handleAckDriftAlert}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'discounts' && (
                <AutoDiscountsView
                  shop={workspace.shop}
                  workspace={workspace}
                  variants={workspace.variants}
                  discounts={workspace.discounts}
                  currencyCode={workspace.currencyCode}
                  plan={workspace.plan}
                  limits={workspace.limits}
                  mode={workspace.mode}
                  busy={busy}
                  onCreateDiscount={handleCreateDiscount}
                  onAction={handleDiscountAction}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'omnibus' && (
                <OmnibusComplianceView
                  ledger={workspace.omnibusLedger}
                  variants={workspace.variants}
                  currencyCode={workspace.currencyCode}
                  mode={workspace.mode}
                  plan={workspace.plan}
                  busy={busy}
                  onCaptureBaseline={handleCaptureOmnibusBaseline}
                  onSyncMetafields={handleSyncOmnibusMetafields}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'history' && (
                <RollbackHistoryView
                  jobs={workspace.jobs}
                  variants={workspace.variants}
                  currencyCode={workspace.currencyCode}
                  limits={workspace.limits}
                  monthlyRevertCount={workspace.monthlyRevertCount}
                  busy={busy}
                  onRevert={handleRevertJob}
                  onLoadJobDetail={fetchJobDetail}
                  onLoadJobConfig={handleLoadJobConfig}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'tags' && (
                <TagEditorView
                  variants={workspace.variants}
                  jobs={workspace.jobs}
                  limits={workspace.limits}
                  monthlyVariantCount={workspace.monthlyVariantCount}
                  mode={workspace.mode}
                  busy={busy}
                  loadedDraft={loadedDraft}
                  onApply={handleTagApply}
                  onLoadJobConfig={handleLoadJobConfig}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
              {tab === 'plans' && (
                <PlansDeployView
                  mode={workspace.mode}
                  currentPlan={workspace.plan}
                  activeInterval={workspace.subscription?.interval ?? null}
                  onSelectSandboxPlan={
                    workspace.mode === 'sandbox' ? handleSandboxPlanSelect : undefined
                  }
                  onCancelSubscription={handleCancelSubscription}
                />
              )}
              {tab === 'settings' && (
                <SettingsView
                  mode={workspace.mode}
                  shop={workspace.shop}
                  currencyCode={workspace.currencyCode}
                  plan={workspace.plan}
                  limits={workspace.limits}
                  onOpenPlans={() => navigateToTab('plans')}
                />
              )}
            </>
          )}
        </s-stack>
      </s-page>
    </div>
  );
}
