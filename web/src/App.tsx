import { useEffect, useState } from 'react';
import {
  AppProvider,
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Card,
  InlineStack,
  Layout,
  Page,
  SkeletonBodyText,
  SkeletonPage,
  Tabs,
} from '@shopify/polaris';
import { ResetIcon } from '@shopify/polaris-icons';
import enTranslations from '@shopify/polaris/locales/en.json';
import koTranslations from '@shopify/polaris/locales/ko.json';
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
  getBillingReturnParams,
  isEmbeddedShopify,
  loadWorkspace,
  resetSandboxState,
  revertHistoryJob,
  runBulkPriceEdit,
  runBulkTagEdit,
  runMarketPriceEdit,
  switchSandboxPlan,
  triggerAutoDiscountAction,
  triggerScheduleAction,
  type WorkspaceSnapshot,
} from './lib/storeClient';
import type { PlanKey } from './types';
import type {
  ConsoleTab,
  CreateAutoDiscountInput,
  FilterSpec,
  MarketPriceRule,
  PriceRule,
  ProductVariant,
  TagRule,
} from './types';

const TAB_PATH_MAP: Record<string, ConsoleTab> = {
  '/': 'price',
  '/flash-sales': 'flash',
  '/markets': 'markets',
  '/discounts': 'discounts',
  '/rollback': 'history',
  '/tags': 'tags',
  '/plans': 'plans',
};

const VALID_TABS: Record<ConsoleTab, true> = {
  price: true,
  flash: true,
  markets: true,
  discounts: true,
  history: true,
  tags: true,
  plans: true,
};

function getInitialTab(): ConsoleTab {
  if (typeof window === 'undefined') return 'price';
  const params = new URLSearchParams(window.location.search);
  const queryTab = params.get('tab') as ConsoleTab | null;
  if (queryTab && queryTab in VALID_TABS) return queryTab;
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return TAB_PATH_MAP[path] ?? 'price';
}

export default function App() {
  const { lang, setLocale, t } = useLocale();
  const [tab, setTab] = useState<ConsoleTab>(getInitialTab);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
    showPlansCta?: boolean;
  } | null>(null);

  const embedded = isEmbeddedShopify();

  function showFeedback(kind: 'ok' | 'error', text: string, showPlansCta?: boolean) {
    if (embedded && !showPlansCta && window.shopify?.toast?.show) {
      window.shopify.toast.show(text, { isError: kind === 'error' });
      setNotice(null);
      return;
    }
    setNotice({ kind, text, showPlansCta });
  }

  useEffect(() => {
    const billingReturn = getBillingReturnParams();
    const fromBilling = Boolean(billingReturn.plan || billingReturn.chargeId);
    void loadWorkspace({ refreshBilling: fromBilling })
      .then((snap) => {
        setWorkspace(snap);
        if (fromBilling && snap.mode === 'live') {
          if (snap.plan !== 'free') {
            showFeedback(
              'ok',
              t(
                `${snap.limits.name} is now active.`,
                `${snap.limits.name} 플랜이 활성화되었습니다.`,
              ),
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
      .catch((err: Error) => showFeedback('error', err.message));
  }, []);

  async function withAction(fn: () => Promise<WorkspaceSnapshot>, okMsg: string) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await fn();
      setWorkspace(next);
      showFeedback('ok', okMsg);
    } catch (err) {
      showFeedback(
        'error',
        (err as Error).message,
        err instanceof ApiError && err.status === 402,
      );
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

  function handleSandboxPlanSelect(plan: PlanKey) {
    const updated = switchSandboxPlan(plan);
    setWorkspace(updated);
  }

  function handleResetDemo() {
    const fresh = resetSandboxState();
    setWorkspace(fresh);
    showFeedback(
      'ok',
      t(
        'Demo catalog, flash sales, and job history reset.',
        '데모 카탈로그, 타임세일, 작업 이력을 초기화했습니다.',
      ),
    );
  }

  const activeSalesCount =
    workspace?.schedules.filter((s) => s.status === 'active' || s.status === 'scheduled').length ?? 0;
  const activeDiscountsCount =
    workspace?.discounts.filter((d) => d.status !== 'EXPIRED').length ?? 0;
  const appliedJobsCount =
    workspace?.jobs.filter((j) => j.status === 'applied').length ?? 0;

  const navItems: Array<{
    id: ConsoleTab;
    href: string;
    label: string;
    subtitle: string;
    badge?: string;
  }> = [
    {
      id: 'price',
      href: '/',
      label: t('Bulk Price Editor', '대량 가격 편집'),
      subtitle: t(
        'Bulk price rules, net-margin floor guardrail, and live before/after diff preview',
        '대량 가격 규칙, 순마진 하한 가드레일, 변경 전/후 실시간 미리보기',
      ),
    },
    {
      id: 'flash',
      href: '/flash-sales',
      label: t('Scheduled Flash Sales', '타임세일 예약'),
      subtitle: t(
        'One-time or weekly recurring price drops with automatic pre-sale snapshots and revert',
        '1회성 또는 매주 반복 타임세일 예약 및 종료 시 자동 가격 복원',
      ),
      badge: String(activeSalesCount),
    },
    {
      id: 'markets',
      href: '/markets',
      label: t('Markets', '마켓 가격'),
      subtitle: t(
        'Override or reset fixed prices per Shopify Market currency price list',
        'Shopify 마켓별 통화 가격표의 고정 가격 지정 및 자동 환율 복원',
      ),
      badge: String(workspace?.markets.length ?? 0),
    },
    {
      id: 'discounts',
      href: '/discounts',
      label: t('Auto Discounts', '자동 할인'),
      subtitle: t(
        'Checkout-level automatic product discounts without altering catalog prices',
        '상품 카탈로그 가격 변경 없이 결제 단계 자동 상품 할인 관리',
      ),
      badge: String(activeDiscountsCount),
    },
    {
      id: 'history',
      href: '/rollback',
      label: t('1-Click Rollback', '1-클릭 복원'),
      subtitle: t(
        'Inspect pre-change snapshots and restore any bulk price, flash sale, or tag job',
        '작업 전 스냅샷 상세 확인 및 대량 가격·타임세일·태그 작업 1-클릭 복원',
      ),
      badge: String(appliedJobsCount),
    },
    {
      id: 'tags',
      href: '/tags',
      label: t('Bulk Tag Editor', '대량 태그 편집'),
      subtitle: t(
        'Add, remove, or replace product tags in bulk with automatic rollback snapshots',
        '상품 태그 일괄 추가·삭제·치환 및 자동 복원 스냅샷 저장',
      ),
    },
    {
      id: 'plans',
      href: '/plans',
      label: t('Plans', '플랜'),
      subtitle: t(
        'Manage Shopify Billing plan limits, recurring schedules, and snapshot retention',
        'Shopify 공식 결제 플랜, 작업당 옵션 한도 및 스냅샷 보관 기간 관리',
      ),
    },
  ];

  const activeNav = navItems.find((item) => item.id === tab) ?? navItems[0];
  const selectedTabIndex = Math.max(
    0,
    navItems.findIndex((item) => item.id === tab),
  );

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

  const titleMetadata =
    workspace && !captureMode ? (
      <InlineStack gap="200" blockAlign="center">
        {workspace.mode === 'live' ? (
          <Badge tone={workspace.plan === 'free' ? 'info' : 'success'}>
            {planQuota ? `${planName} · ${planQuota}` : planName}
          </Badge>
        ) : (
          <Badge tone="attention">
            {t(
              `Interactive Sandbox · ${workspace.variants.length} SKUs`,
              `샌드박스 데모 · ${workspace.variants.length} SKU`,
            )}
          </Badge>
        )}
        {!embedded && (
          <ButtonGroup variant="segmented">
            <Button
              size="micro"
              variant={lang === 'en' ? 'primary' : 'secondary'}
              pressed={lang === 'en'}
              onClick={() => setLocale('en')}
              accessibilityLabel="Switch language to English"
            >
              EN
            </Button>
            <Button
              size="micro"
              variant={lang === 'ko' ? 'primary' : 'secondary'}
              pressed={lang === 'ko'}
              onClick={() => setLocale('ko')}
              accessibilityLabel="한국어로 언어 전환"
            >
              한국어
            </Button>
          </ButtonGroup>
        )}
      </InlineStack>
    ) : undefined;

  const secondaryActions = [];
  if (workspace && tab !== 'plans' && !captureMode) {
    secondaryActions.push({
      content: t('Plans & Limits', '플랜 및 한도'),
      onAction: () => setTab('plans'),
    });
  }
  if (workspace && workspace.mode !== 'live' && !captureMode) {
    secondaryActions.push({
      content: t('Reset Demo Catalog', '데모 초기화'),
      icon: ResetIcon,
      onAction: handleResetDemo,
    });
  }

  return (
    <AppProvider i18n={lang === 'ko' ? koTranslations : enTranslations}>
      <div className="polaris-app-shell">
        {embedded && (
          <ui-nav-menu>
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
          </ui-nav-menu>
        )}

        {!workspace ? (
          <SkeletonPage fullWidth title={embedded ? activeNav.label : 'Inkbevel Price'}>
            <Layout>
              <Layout.Section>
                <Card>
                  <SkeletonBodyText lines={6} />
                </Card>
              </Layout.Section>
            </Layout>
          </SkeletonPage>
        ) : (
          <Page
            fullWidth
            backAction={
              !embedded && !captureMode
                ? {
                    content: t('Inkbevel Home', 'Inkbevel 홈'),
                    url: `../?lang=${lang}`,
                  }
                : undefined
            }
            title={embedded ? activeNav.label : 'Inkbevel Price'}
            subtitle={embedded ? undefined : activeNav.subtitle}
            titleMetadata={titleMetadata}
            secondaryActions={secondaryActions}
          >
            <BlockStack gap="300">
              {!embedded && (
                <Box borderBlockEndWidth="025" borderColor="border">
                  <Tabs
                    tabs={navItems.map((item) => ({
                      id: item.id,
                      content: item.label,
                      badge: item.badge,
                      panelID: `panel-${item.id}`,
                    }))}
                    selected={selectedTabIndex}
                    onSelect={(idx) => {
                      const next = navItems[idx];
                      if (next) setTab(next.id);
                    }}
                  />
                </Box>
              )}

              {notice && (
                <Banner
                  tone={notice.kind === 'error' ? 'critical' : 'success'}
                  onDismiss={() => setNotice(null)}
                  action={
                    notice.showPlansCta
                      ? {
                          content: t('View Plans', '플랜 보기'),
                          onAction: () => {
                            setNotice(null);
                            setTab('plans');
                          },
                        }
                      : undefined
                  }
                >
                  <p>{notice.text}</p>
                </Banner>
              )}

              <Box paddingBlockEnd="300">
                {tab === 'price' && (
                  <PriceEditorView
                    shop={workspace.shop}
                    mode={workspace.mode}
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
                    limits={workspace.limits}
                    mode={workspace.mode}
                    busy={busy}
                    onCreate={handleCreateDiscount}
                    onAction={handleDiscountAction}
                    onOpenPlans={() => setTab('plans')}
                  />
                )}
                {tab === 'history' && (
                  <RollbackHistoryView
                    jobs={workspace.jobs}
                    currencyCode={workspace.currencyCode}
                    limits={workspace.limits}
                    monthlyRevertCount={workspace.monthlyRevertCount}
                    busy={busy}
                    onRevert={handleRevertJob}
                    onLoadJobDetail={fetchJobDetail}
                    onOpenPlans={() => setTab('plans')}
                  />
                )}
                {tab === 'tags' && (
                  <TagEditorView
                    variants={workspace.variants}
                    mode={workspace.mode}
                    busy={busy}
                    onApply={handleTagApply}
                  />
                )}
                {tab === 'plans' && (
                  <PlansDeployView
                    mode={workspace.mode}
                    currentPlan={workspace.plan}
                    onSelectSandboxPlan={
                      workspace.mode === 'sandbox' ? handleSandboxPlanSelect : undefined
                    }
                  />
                )}
              </Box>
            </BlockStack>
          </Page>
        )}
      </div>
    </AppProvider>
  );
}
