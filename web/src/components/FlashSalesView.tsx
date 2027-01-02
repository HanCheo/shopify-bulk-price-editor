import { useMemo, useState } from 'react';
import {
  formatDateTime,
  parseLocalDatetime,
  toDatetimeLocalInputValue,
  useLocale,
  WEEKDAY_LABELS,
} from '../lib/i18n';
import { checkOmnibusItems } from '../lib/omnibus';
import {
  calcMarginPct,
  computePriceChange,
  filterVariants,
  formatMoney,
  getCharmRoundingOptions,
  hasNetCosts,
  isZeroDecimalCurrency,
  summarizeFilter,
  summarizePriceRule,
} from '../lib/priceEngine';
import type {
  FilterSpec,
  OmnibusLedgerResponse,
  PlanLimits,
  PriceRule,
  ProductVariant,
  ScheduledSale,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisTextField,
  ProductThumb,
} from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  schedules: ScheduledSale[];
  omnibusLedger?: OmnibusLedgerResponse;
  currencyCode: string;
  limits: PlanLimits;
  mode: 'live' | 'sandbox';
  busy: boolean;
  onCreate: (params: {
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
  }) => Promise<void>;
  onAction: (id: string, action: 'start' | 'revert' | 'delete') => Promise<void>;
  onOpenOmnibus?: () => void;
  onOpenPlans: () => void;
}

const PREVIEW_INITIAL_SIZE = 15;
const PREVIEW_PAGE_SIZE = 50;

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Seoul',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function defaultWindow() {
  const now = Date.now();
  return {
    start: toDatetimeLocalInputValue(new Date(now + 3600 * 1000)),
    end: toDatetimeLocalInputValue(new Date(now + 48 * 3600 * 1000)),
  };
}

export function FlashSalesView({
  variants,
  schedules,
  omnibusLedger,
  currencyCode,
  limits,
  mode,
  busy,
  onCreate,
  onAction,
  onOpenOmnibus,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const weekdayLabels = WEEKDAY_LABELS[lang];
  const [win] = useState(defaultWindow);
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const timezoneOptions = Array.from(new Set([localTz, ...COMMON_TIMEZONES]));

  const [name, setName] = useState(() =>
    mode === 'sandbox' ? t('Weekend Flash Sale -25%', '주말 타임세일 25% 할인') : '',
  );
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PREVIEW_INITIAL_SIZE);
  const [scheduleType, setScheduleType] = useState<'once' | 'weekly'>('once');
  const [timezone, setTimezone] = useState(localTz);
  const [weeklyDays, setWeeklyDays] = useState<number[]>([5, 6]);
  const [weeklyStartTime, setWeeklyStartTime] = useState('18:00');
  const [weeklyEndTime, setWeeklyEndTime] = useState('23:59');
  const [syncNewProducts, setSyncNewProducts] = useState(false);
  const [startsAt, setStartsAt] = useState(win.start);
  const [endsAt, setEndsAt] = useState(win.end);
  const [autoRevert, setAutoRevert] = useState(true);
  const [omnibusCheckEnabled, setOmnibusCheckEnabled] = useState(true);
  const [marginFloorEnabled, setMarginFloorEnabled] = useState(true);
  const [marginFloorInput, setMarginFloorInput] = useState('20');
  const [feePctInput, setFeePctInput] = useState('');
  const [feeFixedInput, setFeeFixedInput] = useState('');
  const [shipCostInput, setShipCostInput] = useState('');
  const [lastMarginFloorPct, setLastMarginFloorPct] = useState(20);
  const [pendingAction, setPendingAction] = useState<{
    sale: ScheduledSale;
    action: 'start' | 'revert' | 'delete';
  } | null>(null);
  const [rule, setRule] = useState<PriceRule>({
    op: 'decrease_pct',
    value: 25,
    compareAtMode: 'move_current',
    compareAtPct: 25,
    rounding: '99',
    marginFloorPct: 20,
    marginFloorMode: 'clamp',
    unitCostOp: 'keep',
    unitCostValue: 0,
  });

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const selectedInFilter = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : []),
    [filtered, selectedIds],
  );
  const targets = selectedInFilter.length > 0 ? selectedInFilter : filtered;

  const netCosts = useMemo(
    () => ({
      paymentFeePct: rule.paymentFeePct ?? 0,
      paymentFeeFixed: rule.paymentFeeFixed ?? 0,
      shippingCost: rule.shippingCost ?? 0,
    }),
    [rule.paymentFeePct, rule.paymentFeeFixed, rule.shippingCost],
  );
  const isUsd = currencyCode.toUpperCase() === 'USD';
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const amountPlaceholder = isZeroDecimal ? '0' : '0.00';
  const roundingOptions = useMemo(
    () => getCharmRoundingOptions(currencyCode, lang),
    [currencyCode, lang, t],
  );

  const { previewItems, protectedCount, negativeMarginCount, missingCostCount } = useMemo(() => {
    let prot = 0;
    let neg = 0;
    let missingCost = 0;
    const items = targets.map((v) => {
      const diff = computePriceChange(v, rule, currencyCode);
      const mAfter = calcMarginPct(diff.newPrice, diff.newCost, netCosts);
      if (diff.newCost === null) missingCost++;
      if (mAfter !== null && mAfter < 0) neg++;
      if (diff.guardrail === 'clamped' || diff.guardrail === 'skipped') prot++;
      return { variant: v, diff, mAfter };
    });
    return {
      previewItems: items,
      protectedCount: prot,
      negativeMarginCount: neg,
      missingCostCount: missingCost,
    };
  }, [targets, rule, currencyCode, netCosts]);

  const visiblePreviews = previewItems.slice(0, visibleCount);
  const remainingCount = Math.max(0, previewItems.length - visiblePreviews.length);

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_INITIAL_SIZE);
    const nextIds = new Set(filterVariants(variants, next).map((v) => v.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const pruned = new Set<string>();
      for (const id of prev) {
        if (nextIds.has(id)) pruned.add(id);
      }
      return pruned.size === prev.size ? prev : pruned;
    });
  }

  const omnibusViolationCount = useMemo(() => {
    if (!omnibusCheckEnabled || !omnibusLedger || omnibusLedger.records.length === 0) return 0;
    return checkOmnibusItems(
      previewItems.map(({ variant, diff }) => ({
        variantId: variant.id,
        price: diff.newPrice,
        compareAtPrice: diff.newCompareAt,
        currency: currencyCode,
      })),
      omnibusLedger.records,
      currencyCode,
    ).violationCount;
  }, [omnibusCheckEnabled, omnibusLedger, previewItems, currencyCode]);

  const parsedStart = parseLocalDatetime(startsAt);
  const parsedEnd = parseLocalDatetime(endsAt);
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  const schedulesBlocked = limits.maxActiveSchedules <= 0;
  const weeklyBlocked = scheduleType === 'weekly' && !limits.allowWeeklySchedule;
  const syncBlocked = syncNewProducts && !limits.allowNewProductSync;
  const startError =
    scheduleType === 'once' && parsedStart === null
      ? t('Choose a valid start date & time.', '올바른 시작 일시를 선택하세요.')
      : undefined;
  const endError =
    scheduleType === 'once' &&
    (parsedEnd === null || (parsedStart !== null && parsedEnd.getTime() <= parsedStart.getTime()))
      ? t('End date must be after start date.', '종료 일시는 시작 일시보다 나중이어야 합니다.')
      : undefined;
  const weeklyTimeError =
    scheduleType === 'weekly' &&
    (!timePattern.test(weeklyStartTime.trim()) ||
      !timePattern.test(weeklyEndTime.trim()) ||
      weeklyStartTime.trim() === weeklyEndTime.trim())
      ? t('Start and end times must be valid and different.', '시작·종료 시각이 올바르고 서로 달라야 합니다.')
      : undefined;
  const isWindowValid =
    scheduleType === 'weekly'
      ? weeklyDays.length > 0 &&
        timePattern.test(weeklyStartTime.trim()) &&
        timePattern.test(weeklyEndTime.trim()) &&
        weeklyStartTime.trim() !== weeklyEndTime.trim()
      : parsedStart !== null &&
        parsedEnd !== null &&
        parsedEnd.getTime() > parsedStart.getTime();

  function toggleWeekday(day: number) {
    setWeeklyDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  return (
    <s-stack direction="block" gap="base">
      {schedulesBlocked && (
        <PolarisBanner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Scheduled flash sales require Inkbevel Bulk Editor Growth or higher. Preview sale pricing below or upgrade to schedule live campaigns.',
              '예약 타임세일은 Growth 이상 플랜에서 사용할 수 있습니다. 아래에서 가격 미리보기를 확인하거나 플랜을 업그레이드하세요.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      <div className="ink-split">
        <div className="ink-split-panel">
          <s-section
            accessibilityLabel={t('Schedule flash sale configuration', '타임세일 예약 설정')}
          >
            <div className="form-stack">
              <s-heading>{t('Schedule Flash Sale', '타임세일 예약')}</s-heading>

              <PolarisTextField
                id="sale-name"
                label={t('Campaign name', '캠페인 이름')}
                placeholder={t('e.g. Weekend Flash Sale -25%', '예: 주말 타임세일 25% 할인')}
                value={name}
                onChange={setName}
              />

              <div className="form-grid-2">
                <SearchableSelect
                  id="sale-op"
                  label={t('Discount rule', '할인 방식')}
                  value={rule.op}
                  options={[
                    { value: 'decrease_pct', label: t('Decrease %', '정률 인하 (%)') },
                    { value: 'decrease_amt', label: t('Decrease amount', '정액 인하') },
                    { value: 'fixed', label: t('Fixed price', '고정 가격') },
                  ]}
                  onChange={(op) => setRule({ ...rule, op: op as PriceRule['op'] })}
                />
                <PolarisNumberField
                  id="sale-val"
                  label={t('Value', '값')}
                  min={0}
                  step={rule.op === 'decrease_pct' ? 0.1 : amountStep}
                  value={String(rule.value)}
                  onChange={(val) => setRule({ ...rule, value: val === '' ? 0 : Number(val) })}
                />
              </div>

              <SearchableSelect
                id="sale-round"
                label={t('Charm rounding', '끝자리 반올림')}
                value={rule.rounding}
                options={roundingOptions}
                onChange={(rounding) =>
                  setRule({ ...rule, rounding: rounding as PriceRule['rounding'] })
                }
              />

              <s-stack direction="block" gap="small-200">
                <PolarisCheckbox
                  label={
                    hasNetCosts(rule)
                      ? t('Enable min net-margin floor guardrail', '최소 순마진 하한 가드레일 사용')
                      : t('Enable min margin floor guardrail', '최소 마진 하한 가드레일 사용')
                  }
                  checked={marginFloorEnabled}
                  onChange={(checked) => {
                    if (checked) {
                      const restored = lastMarginFloorPct > 0 ? lastMarginFloorPct : 20;
                      setMarginFloorEnabled(true);
                      setMarginFloorInput(String(restored));
                      setRule({
                        ...rule,
                        marginFloorPct: restored,
                      });
                    } else {
                      if (rule.marginFloorPct && rule.marginFloorPct > 0) {
                        setLastMarginFloorPct(rule.marginFloorPct);
                      }
                      setMarginFloorEnabled(false);
                      setRule({ ...rule, marginFloorPct: null });
                    }
                  }}
                />
                {marginFloorEnabled && (
                  <div className="form-grid-2">
                    <PolarisNumberField
                      id="sale-floor"
                      label={t('Min margin %', '최소 마진 %')}
                      labelHidden
                      min={1}
                      max={95}
                      value={marginFloorInput}
                      onChange={(val) => {
                        setMarginFloorInput(val);
                        const trimmed = val.trim();
                        const num = trimmed === '' ? NaN : Number(trimmed);
                        if (Number.isFinite(num) && num > 0) {
                          setLastMarginFloorPct(num);
                          setRule((prev) => ({ ...prev, marginFloorPct: num }));
                        } else {
                          setRule((prev) => ({ ...prev, marginFloorPct: null }));
                        }
                      }}
                    />
                    <SearchableSelect
                      id="sale-floor-mode"
                      label={t('Margin floor mode', '마진 하한 방식')}
                      labelHidden
                      value={rule.marginFloorMode}
                      options={[
                        { value: 'clamp', label: t('Clamp to floor', '하한선에 고정') },
                        { value: 'skip', label: t('Skip SKU', 'SKU 건너뛰기') },
                      ]}
                      onChange={(marginFloorMode) =>
                        setRule({
                          ...rule,
                          marginFloorMode: marginFloorMode as PriceRule['marginFloorMode'],
                        })
                      }
                    />
                  </div>
                )}
              </s-stack>

              <s-box padding="small" background="subdued" borderRadius="base" border="base">
                <div className="form-stack">
                  <div className="table-toolbar-row">
                    <s-text color="subdued">
                      {t('Net-margin costs (optional)', '순마진 비용 반영 (선택)')}
                    </s-text>
                    <s-stack direction="inline" gap="small-200">
                      {isUsd && (
                        <s-press-button
                          variant="secondary"
                          pressed={
                            (rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3) ||
                            undefined
                          }
                          onClick={() => {
                            setFeePctInput('2.9');
                            setFeeFixedInput('0.30');
                            setRule({ ...rule, paymentFeePct: 2.9, paymentFeeFixed: 0.3 });
                          }}
                        >
                          Shopify 2.9%+$0.30
                        </s-press-button>
                      )}
                      {(hasNetCosts(rule) || feePctInput || feeFixedInput || shipCostInput) && (
                        <s-button
                          variant="tertiary"
                          onClick={() => {
                            setFeePctInput('');
                            setFeeFixedInput('');
                            setShipCostInput('');
                            setRule({
                              ...rule,
                              paymentFeePct: 0,
                              paymentFeeFixed: 0,
                              shippingCost: 0,
                            });
                          }}
                        >
                          {t('Clear', '초기화')}
                        </s-button>
                      )}
                    </s-stack>
                  </div>

                  <div className="form-grid-3">
                    <PolarisNumberField
                      id="sale-fee-pct"
                      label={t('Fee %', '수수료 %')}
                      min={0}
                      max={95}
                      step={0.1}
                      placeholder="0"
                      value={feePctInput}
                      onChange={(val) => {
                        setFeePctInput(val);
                        const num = val.trim() === '' ? 0 : Number(val);
                        setRule((prev) => ({
                          ...prev,
                          paymentFeePct: Number.isFinite(num) ? Math.max(0, num) : 0,
                        }));
                      }}
                    />
                    <PolarisNumberField
                      id="sale-fee-fixed"
                      label={t('Fixed fee', '고정비')}
                      min={0}
                      step={amountStep}
                      placeholder={amountPlaceholder}
                      value={feeFixedInput}
                      onChange={(val) => {
                        setFeeFixedInput(val);
                        const num = val.trim() === '' ? 0 : Number(val);
                        setRule((prev) => ({
                          ...prev,
                          paymentFeeFixed: Number.isFinite(num) ? Math.max(0, num) : 0,
                        }));
                      }}
                    />
                    <PolarisNumberField
                      id="sale-ship-cost"
                      label={t('Shipping', '배송비')}
                      min={0}
                      step={amountStep}
                      placeholder={amountPlaceholder}
                      value={shipCostInput}
                      onChange={(val) => {
                        setShipCostInput(val);
                        const num = val.trim() === '' ? 0 : Number(val);
                        setRule((prev) => ({
                          ...prev,
                          shippingCost: Number.isFinite(num) ? Math.max(0, num) : 0,
                        }));
                      }}
                    />
                  </div>
                </div>
              </s-box>

              <s-divider />

              <s-stack direction="block" gap="small-200">
                <div className="table-toolbar-row">
                  <s-text>{t('Cadence', '반복 주기')}</s-text>
                  {!limits.allowWeeklySchedule && (
                    <s-button variant="tertiary" onClick={onOpenPlans}>
                      {t('Weekly: Pro+', '매주 반복: Pro+')}
                    </s-button>
                  )}
                </div>
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-press-button
                    variant="secondary"
                    pressed={scheduleType === 'once' || undefined}
                    onClick={() => setScheduleType('once')}
                  >
                    {t('One-time', '1회 실행')}
                  </s-press-button>
                  <s-press-button
                    variant="secondary"
                    pressed={scheduleType === 'weekly' || undefined}
                    disabled={!limits.allowWeeklySchedule || undefined}
                    onClick={() => setScheduleType('weekly')}
                  >
                    {t('Weekly recurring', '매주 반복')}
                  </s-press-button>
                </s-stack>
              </s-stack>

              {scheduleType === 'once' ? (
                <>
                  <div className="native-field">
                    <label htmlFor="sale-start" className="native-field-label">
                      {t('Starts at', '시작 일시')}
                    </label>
                    <input
                      id="sale-start"
                      type="datetime-local"
                      className="native-field-input"
                      value={startsAt}
                      onChange={(e) => setStartsAt(e.target.value)}
                    />
                    {startError && <span className="native-field-error">{startError}</span>}
                  </div>

                  <div className="native-field">
                    <label htmlFor="sale-end" className="native-field-label">
                      {t('Ends at', '종료 일시')}
                    </label>
                    <input
                      id="sale-end"
                      type="datetime-local"
                      className="native-field-input"
                      value={endsAt}
                      onChange={(e) => setEndsAt(e.target.value)}
                    />
                    {endError && <span className="native-field-error">{endError}</span>}
                  </div>
                </>
              ) : (
                <>
                  <s-stack direction="block" gap="small-200">
                    <s-text>{t('Days of week', '요일 선택')}</s-text>
                    <s-stack direction="inline" gap="small-200">
                      {weekdayLabels.map((label, dayIdx) => (
                        <s-press-button
                          key={label}
                          variant="secondary"
                          pressed={weeklyDays.includes(dayIdx) || undefined}
                          onClick={() => toggleWeekday(dayIdx)}
                        >
                          {label}
                        </s-press-button>
                      ))}
                    </s-stack>
                    {weeklyDays.length === 0 && (
                      <s-text tone="critical">
                        {t('Select at least one weekday.', '최소 1개 이상의 요일을 선택하세요.')}
                      </s-text>
                    )}
                  </s-stack>

                  <div className="form-grid-2">
                    <div className="native-field">
                      <label htmlFor="sale-weekly-start" className="native-field-label">
                        {t('Start time', '시작 시각')}
                      </label>
                      <input
                        id="sale-weekly-start"
                        type="time"
                        className="native-field-input"
                        value={weeklyStartTime}
                        onChange={(e) => setWeeklyStartTime(e.target.value)}
                      />
                    </div>
                    <div className="native-field">
                      <label htmlFor="sale-weekly-end" className="native-field-label">
                        {t('End time', '종료 시각')}
                      </label>
                      <input
                        id="sale-weekly-end"
                        type="time"
                        className="native-field-input"
                        value={weeklyEndTime}
                        onChange={(e) => setWeeklyEndTime(e.target.value)}
                      />
                    </div>
                  </div>
                  {weeklyTimeError && <span className="native-field-error">{weeklyTimeError}</span>}

                  <SearchableSelect
                    id="sale-tz"
                    label={t('Timezone', '시간대')}
                    value={timezone}
                    options={timezoneOptions.map((tz) => ({ value: tz, label: tz }))}
                    onChange={setTimezone}
                  />
                </>
              )}

              <PolarisCheckbox
                label={t(
                  'Auto-revert prices & compare-at when sale ends',
                  '종료 시 가격 및 비교 가격 자동 복원',
                )}
                checked={autoRevert}
                onChange={setAutoRevert}
              />

              <PolarisCheckbox
                label={t(
                  'EU Omnibus 30d reference-price check',
                  'EU Omnibus 30일 기준가 준수 확인',
                )}
                checked={omnibusCheckEnabled}
                onChange={setOmnibusCheckEnabled}
              />

              <div className="table-toolbar-row">
                <PolarisCheckbox
                  label={t(
                    'Auto-apply to new matching products while active',
                    '진행 중 조건에 맞는 신규 상품 자동 적용',
                  )}
                  disabled={!limits.allowNewProductSync}
                  checked={limits.allowNewProductSync && syncNewProducts}
                  onChange={setSyncNewProducts}
                />
                {!limits.allowNewProductSync && (
                  <s-button variant="tertiary" onClick={onOpenPlans}>
                    Pro+
                  </s-button>
                )}
              </div>

              <s-button
                variant="primary"
                inlineSize="fill"
                icon="calendar-time"
                loading={busy || undefined}
                disabled={
                  (busy ||
                    schedulesBlocked ||
                    !name.trim() ||
                    targets.length === 0 ||
                    !isWindowValid ||
                    weeklyBlocked ||
                    syncBlocked) ||
                  undefined
                }
                onClick={() =>
                  void onCreate({
                    name: name.trim(),
                    filter,
                    targets,
                    explicitSelection: selectedIds.size > 0,
                    rule,
                    scheduleType,
                    timezone: scheduleType === 'weekly' ? timezone : undefined,
                    weeklyDays: scheduleType === 'weekly' ? weeklyDays : undefined,
                    weeklyStartTime: scheduleType === 'weekly' ? weeklyStartTime : undefined,
                    weeklyEndTime: scheduleType === 'weekly' ? weeklyEndTime : undefined,
                    syncNewProducts,
                    startsAt: scheduleType === 'once' && parsedStart ? parsedStart.toISOString() : '',
                    endsAt: scheduleType === 'once' && parsedEnd ? parsedEnd.toISOString() : '',
                    autoRevert,
                  })
                }
              >
                {t(`Schedule (${targets.length} variants)`, `예약 생성 (${targets.length}개 옵션)`)}
              </s-button>
            </div>
          </s-section>
        </div>

        <div className="ink-split-main">
          <s-stack direction="block" gap="base">
            <s-section
              padding="none"
              accessibilityLabel={t('Flash sale target variants', '타임세일 대상 옵션 목록')}
            >
              <s-table variant="auto">
                <div slot="filters">
                  <FilterBar
                    embedded
                    variants={variants}
                    filtered={filtered}
                    selectedIds={selectedIds}
                    filter={filter}
                    onChange={handleFilterChange}
                    onSelectAllFiltered={() => {
                      setSelectedIds(new Set(filtered.map((v) => v.id)));
                      setVisibleCount(PREVIEW_INITIAL_SIZE);
                    }}
                    onClearSelection={() => {
                      setSelectedIds(new Set());
                      setVisibleCount(PREVIEW_INITIAL_SIZE);
                    }}
                  />
                  <div className="table-meta-bar">
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {summarizePriceRule(rule, currencyCode, lang)} ·{' '}
                      {t(`${targets.length} target variants`, `대상 옵션 ${targets.length}개`)}
                    </s-text>
                    <s-stack direction="inline" gap="small-200">
                      {protectedCount > 0 && (
                        <s-badge tone="success" icon="shield-check-mark">
                          {t(`${protectedCount} protected`, `${protectedCount}건 보호`)}
                        </s-badge>
                      )}
                      {negativeMarginCount > 0 && (
                        <s-badge tone="critical" icon="alert-triangle">
                          {t(`${negativeMarginCount} negative margin`, `역마진 ${negativeMarginCount}건`)}
                        </s-badge>
                      )}
                      {omnibusCheckEnabled && omnibusViolationCount > 0 && (
                        <s-badge tone="critical" icon="alert-triangle">
                          {t(
                            `${omnibusViolationCount} EU Omnibus violation(s)`,
                            `EU Omnibus 위반 ${omnibusViolationCount}건`,
                          )}
                        </s-badge>
                      )}
                    </s-stack>
                  </div>
                  {marginFloorEnabled && missingCostCount > 0 && (
                    <s-box padding="small">
                      <PolarisBanner tone="warning">
                        <s-paragraph>
                          {t(
                            `${missingCostCount} target variant(s) have no unit cost set in Shopify and cannot be protected by the margin floor.`,
                            `대상 옵션 중 ${missingCostCount}개에 원가가 설정되어 있지 않아 마진 하한 가드레일이 적용되지 않습니다.`,
                          )}
                        </s-paragraph>
                      </PolarisBanner>
                    </s-box>
                  )}
                  {omnibusCheckEnabled && omnibusViolationCount > 0 && (
                    <s-box padding="small">
                      <PolarisBanner
                        tone="critical"
                        action={
                          onOpenOmnibus
                            ? {
                                content: t('Review EU Omnibus Ledger', 'EU 30일 최저가 보기'),
                                onAction: onOpenOmnibus,
                              }
                            : undefined
                        }
                      >
                        <s-paragraph>
                          {t(
                            `EU Omnibus Article 6a alert: ${omnibusViolationCount} variant(s) in this flash sale have a proposed compare-at price exceeding their 30-day lowest price.`,
                            `EU Omnibus 제6a조 경고: 이 타임세일 대상 옵션 중 ${omnibusViolationCount}개의 비교가가 30일 최저가를 초과합니다.`,
                          )}
                        </s-paragraph>
                      </PolarisBanner>
                    </s-box>
                  )}
                </div>

                {previewItems.length === 0 ? (
                  <s-table-body>
                    <s-table-row>
                      <s-table-cell>
                        <s-box padding="large">
                          <s-stack direction="block" gap="small-200" alignItems="center">
                            <s-heading>
                              {t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}
                            </s-heading>
                            <s-paragraph color="subdued">
                              {t(
                                'Clear or widen a filter above to preview sale prices.',
                                '위 필터를 초기화하거나 범위를 넓혀 세일 가격 미리보기를 확인하세요.',
                              )}
                            </s-paragraph>
                          </s-stack>
                        </s-box>
                      </s-table-cell>
                    </s-table-row>
                  </s-table-body>
                ) : (
                  <>
                    <s-table-header-row>
                      <s-table-header listSlot="primary">
                        {t('Product / Variant', '상품 / 옵션')}
                      </s-table-header>
                      <s-table-header format="currency">{t('Current', '현재가')}</s-table-header>
                      <s-table-header format="currency">{t('Sale Price', '세일가')}</s-table-header>
                      <s-table-header format="numeric">{t('Margin %', '마진율 %')}</s-table-header>
                      <s-table-header>{t('Guardrail', '가드레일')}</s-table-header>
                    </s-table-header-row>

                    <s-table-body>
                      {visiblePreviews.map(({ variant, diff, mAfter }) => (
                        <s-table-row key={variant.id}>
                          <s-table-cell>
                            <div className="product-cell">
                              <ProductThumb src={variant.imageUrl} alt={variant.productTitle} />
                              <div className="product-cell-text">
                                <s-text type="strong">{variant.productTitle}</s-text>
                                <s-text color="subdued">{variant.variantTitle}</s-text>
                              </div>
                            </div>
                          </s-table-cell>
                          <s-table-cell>
                            <s-text fontVariantNumeric="tabular-nums">
                              {formatMoney(diff.prevPrice, currencyCode)}
                            </s-text>
                          </s-table-cell>
                          <s-table-cell>
                            <s-text type="strong" fontVariantNumeric="tabular-nums">
                              {formatMoney(diff.newPrice, currencyCode)}
                            </s-text>
                          </s-table-cell>
                          <s-table-cell>
                            <s-text
                              tone={mAfter !== null && mAfter < 0 ? 'critical' : 'neutral'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {mAfter !== null ? `${mAfter.toFixed(1)}%` : '—'}
                            </s-text>
                          </s-table-cell>
                          <s-table-cell>
                            {diff.guardrail === 'clamped' ? (
                              <s-badge tone="success">{t('Clamped', '하한 보호')}</s-badge>
                            ) : diff.guardrail === 'skipped' ? (
                              <s-badge tone="warning">{t('Skipped', '건너뜀')}</s-badge>
                            ) : diff.newCost === null ? (
                              <s-text color="subdued">{t('No cost', '원가 없음')}</s-text>
                            ) : (
                              <s-text color="subdued">{t('OK', '정상')}</s-text>
                            )}
                          </s-table-cell>
                        </s-table-row>
                      ))}
                    </s-table-body>
                  </>
                )}
              </s-table>

              {previewItems.length > PREVIEW_INITIAL_SIZE && (
                <div className="table-footer-bar">
                  <s-text color="subdued" fontVariantNumeric="tabular-nums">
                    {t(
                      `Showing ${visiblePreviews.length} of ${previewItems.length} variants`,
                      `${previewItems.length}개 중 ${visiblePreviews.length}개 표시`,
                    )}
                  </s-text>
                  {remainingCount > 0 && (
                    <s-button
                      variant="secondary"
                      onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                    >
                      {t(
                        `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                        `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                      )}
                    </s-button>
                  )}
                </div>
              )}
            </s-section>

            <s-section
              accessibilityLabel={t(
                'Scheduled and active flash sales',
                '예약 및 진행 중 타임세일 목록',
              )}
            >
              <s-stack direction="block" gap="base">
                <div className="table-toolbar-row">
                  <s-stack direction="block" gap="small-300">
                    <s-heading>
                      {t('Scheduled & Active Flash Sales', '예약 및 진행 중 타임세일')}
                    </s-heading>
                    <s-text color="subdued">
                      {mode === 'sandbox'
                        ? t(
                            'Use Simulate Start / End & Auto-Revert to watch live price drop and rollback',
                            '즉시 시작 / 종료 및 복원 버튼으로 가격 인하와 자동 복원을 테스트할 수 있습니다',
                          )
                        : t(
                            'Background scheduler ticks every 60s on connected stores',
                            '연결된 스토어에서 백그라운드 스케줄러가 60초마다 자동 실행됩니다',
                          )}
                    </s-text>
                  </s-stack>
                  <s-badge tone="info">{t(`${schedules.length} total`, `총 ${schedules.length}개`)}</s-badge>
                </div>

                {schedules.length === 0 ? (
                  <s-box padding="large" background="subdued" borderRadius="base">
                    <s-stack direction="block" gap="small-200" alignItems="center">
                      <s-heading>{t('No flash sales scheduled', '예약된 타임세일이 없습니다')}</s-heading>
                      <s-paragraph color="subdued">
                        {t(
                          'Create a campaign on the left to queue automated price drops and rollbacks.',
                          '왼쪽에서 캠페인을 만들어 자동 가격 인하와 복원을 예약하세요.',
                        )}
                      </s-paragraph>
                    </s-stack>
                  </s-box>
                ) : (
                  <div className="entity-list">
                    {schedules.map((sale) => (
                      <div key={sale.id} className="entity-row">
                        <div className="entity-row-head">
                          <s-stack direction="block" gap="small-200">
                            <s-stack direction="inline" gap="small-200" alignItems="center">
                              <s-text type="strong">{sale.name}</s-text>
                              {sale.status === 'scheduled' && (
                                <s-badge tone="caution">{t('Scheduled', '예약됨')}</s-badge>
                              )}
                              {sale.status === 'active' && (
                                <s-badge tone="success">{t('Active', '진행 중')}</s-badge>
                              )}
                              {sale.status === 'reverted' && (
                                <s-badge tone="neutral">
                                  {t('Completed / Reverted', '완료 / 복원됨')}
                                </s-badge>
                              )}
                              {sale.scheduleType === 'weekly' && (
                                <s-badge tone="info">{t('Weekly', '매주')}</s-badge>
                              )}
                              {sale.autoRevert && (
                                <s-badge tone="neutral">{t('Auto-revert', '자동 복원')}</s-badge>
                              )}
                              {sale.syncNewProducts && (
                                <s-badge tone="neutral">{t('Auto-sync new', '신규 자동 반영')}</s-badge>
                              )}
                            </s-stack>

                            <s-text color="subdued">
                              {sale.filterSummary || summarizeFilter(sale.filter, undefined, lang)} ·{' '}
                              {summarizePriceRule(sale.rule, currencyCode, lang)}
                            </s-text>

                            <s-text color="subdued" fontVariantNumeric="tabular-nums">
                              {sale.scheduleType === 'weekly'
                                ? `${t('Weekly', '매주')}: ${(sale.weeklyDays ?? []).map((d) => weekdayLabels[d] ?? d).join(', ')} · ${sale.weeklyStartTime ?? ''}–${sale.weeklyEndTime ?? ''} (${sale.timezone || 'UTC'})`
                                : `${formatDateTime(sale.startsAt, lang)} → ${formatDateTime(sale.endsAt, lang)}`}
                            </s-text>
                          </s-stack>

                          <s-stack direction="inline" gap="small-200">
                            {sale.status === 'scheduled' && (
                              <s-button
                                variant="primary"
                                icon="play"
                                disabled={busy || undefined}
                                onClick={() => setPendingAction({ sale, action: 'start' })}
                              >
                                {mode === 'sandbox'
                                  ? t('Simulate Start', '시작 시뮬레이션')
                                  : t('Start now', '지금 시작')}
                              </s-button>
                            )}
                            {sale.status === 'active' && (
                              <s-button
                                variant="secondary"
                                icon="undo"
                                disabled={busy || undefined}
                                onClick={() => setPendingAction({ sale, action: 'revert' })}
                              >
                                {mode === 'sandbox'
                                  ? t('Simulate End & Auto-Revert', '종료 및 복원 시뮬레이션')
                                  : t('End & Auto-Revert', '종료 및 자동 복원')}
                              </s-button>
                            )}
                            <s-button
                              variant="secondary"
                              tone="critical"
                              icon="delete"
                              disabled={busy || undefined}
                              accessibilityLabel={t(`Delete ${sale.name}`, `${sale.name} 삭제`)}
                              onClick={() => setPendingAction({ sale, action: 'delete' })}
                            />
                          </s-stack>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </s-stack>
            </s-section>
          </s-stack>
        </div>
      </div>

      <ConfirmModal
        open={pendingAction !== null}
        title={
          pendingAction?.action === 'start'
            ? t('Start Flash Sale Now', '타임세일 즉시 시작 확인')
            : pendingAction?.action === 'revert'
              ? t('End & Auto-Revert Flash Sale', '타임세일 종료 및 복원 확인')
              : t('Delete Flash Sale', '타임세일 삭제 확인')
        }
        confirmLabel={
          pendingAction?.action === 'start'
            ? t('Start flash sale', '타임세일 시작')
            : pendingAction?.action === 'revert'
              ? t('End & revert prices', '종료 및 가격 복원')
              : t('Delete schedule', '예약 삭제')
        }
        destructive={pendingAction?.action === 'delete'}
        loading={busy}
        warningText={
          pendingAction?.action === 'start' && pendingAction.sale.rule.marginFloorPct === null
            ? t(
                'Margin floor guardrail is OFF for this flash sale. Prices may drop below unit cost.',
                '이 타임세일은 마진 하한 가드레일이 꺼져 있습니다. 원가 이하로 가격이 내려갈 수 있습니다.',
              )
            : pendingAction?.action === 'delete' && pendingAction.sale.status === 'active'
              ? t(
                  'Deleting an active schedule removes the schedule without automatically reverting prices. Use End & Auto-Revert first if you want to restore prices.',
                  '진행 중인 예약을 삭제하면 가격이 자동 복원되지 않습니다. 가격을 되돌리려면 먼저 "종료 및 자동 복원"을 실행하세요.',
                )
              : undefined
        }
        summaryLines={
          pendingAction
            ? [
                `${t('Campaign', '캠페인')}: ${pendingAction.sale.name}`,
                `${t('Rule', '규칙')}: ${summarizePriceRule(pendingAction.sale.rule, currencyCode, lang)}`,
                `${t('Margin floor', '마진 하한')}: ${
                  pendingAction.sale.rule.marginFloorPct !== null
                    ? `${pendingAction.sale.rule.marginFloorPct}% (${pendingAction.sale.rule.marginFloorMode})`
                    : t('OFF', '꺼짐')
                }`,
              ]
            : []
        }
        onCancel={() => setPendingAction(null)}
        onConfirm={async () => {
          if (!pendingAction) return;
          const { sale, action } = pendingAction;
          setPendingAction(null);
          await onAction(sale.id, action);
        }}
      />
    </s-stack>
  );
}
