import { useMemo, useState } from 'react';
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Divider,
  FormLayout,
  IndexTable,
  InlineGrid,
  InlineStack,
  Text,
  TextField,
} from '@shopify/polaris';
import {
  AlertTriangleIcon,
  CalendarTimeIcon,
  DeleteIcon,
  PlayIcon,
  ShieldCheckMarkIcon,
  UndoIcon,
} from '@shopify/polaris-icons';
import {
  formatDateTime,
  parseLocalDatetime,
  toDatetimeLocalInputValue,
  useLocale,
} from '../lib/i18n';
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
import type { FilterSpec, PlanLimits, PriceRule, ProductVariant, ScheduledSale } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  schedules: ScheduledSale[];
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
  onOpenPlans: () => void;
}

const WEEKDAY_LABELS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_LABELS_KO = ['일', '월', '화', '수', '목', '금', '토'] as const;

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
  currencyCode,
  limits,
  mode,
  busy,
  onCreate,
  onAction,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const weekdayLabels = lang === 'ko' ? WEEKDAY_LABELS_KO : WEEKDAY_LABELS_EN;
  const [win] = useState(defaultWindow);
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const timezoneOptions = Array.from(new Set([localTz, ...COMMON_TIMEZONES]));

  const [name, setName] = useState(() =>
    mode === 'sandbox' ? t('Weekend Flash Sale -25%', '주말 타임세일 25% 할인') : '',
  );
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [scheduleType, setScheduleType] = useState<'once' | 'weekly'>('once');
  const [timezone, setTimezone] = useState(localTz);
  const [weeklyDays, setWeeklyDays] = useState<number[]>([5, 6]);
  const [weeklyStartTime, setWeeklyStartTime] = useState('18:00');
  const [weeklyEndTime, setWeeklyEndTime] = useState('23:59');
  const [syncNewProducts, setSyncNewProducts] = useState(false);
  const [startsAt, setStartsAt] = useState(win.start);
  const [endsAt, setEndsAt] = useState(win.end);
  const [autoRevert, setAutoRevert] = useState(true);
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
  const targets = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered),
    [filtered, selectedIds],
  );

  const netCosts = useMemo(
    () => ({
      paymentFeePct: rule.paymentFeePct ?? 0,
      paymentFeeFixed: rule.paymentFeeFixed ?? 0,
      shippingCost: rule.shippingCost ?? 0,
    }),
    [rule.paymentFeePct, rule.paymentFeeFixed, rule.shippingCost],
  );
  const marginFloorEnabled = rule.marginFloorPct !== null && rule.marginFloorPct > 0;
  const isUsd = currencyCode.toUpperCase() === 'USD';
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const amountPlaceholder = isZeroDecimal ? '0' : '0.00';
  const roundingOptions = useMemo(
    () => getCharmRoundingOptions(currencyCode, lang),
    [currencyCode, lang],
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
    <BlockStack gap="300">
      {schedulesBlocked && (
        <Banner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <p>
            {t(
              'Scheduled flash sales require Inkbevel Price Growth or higher. Preview sale pricing below or upgrade to schedule live campaigns.',
              '예약 타임세일은 Growth 이상 플랜에서 사용할 수 있습니다. 아래에서 가격 미리보기를 확인하거나 플랜을 업그레이드하세요.',
            )}
          </p>
        </Banner>
      )}
      <FilterBar
        variants={variants}
        filtered={filtered}
        selectedIds={selectedIds}
        filter={filter}
        onChange={setFilter}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="ink-split">
        <div className="ink-split-panel">
          <BlockStack gap="300">
            <BlockStack gap="050">
              <Text as="h2" variant="headingMd">
                {t('Schedule Flash Sale', '타임세일 예약')}
              </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  {t(
                    'Captures pre-sale snapshot before dropping prices',
                    '가격 인하 전 원본 스냅샷을 자동 저장합니다',
                  )}
                </Text>
              </BlockStack>

              <FormLayout>
                <TextField
                  id="sale-name"
                  label={t('Campaign name', '캠페인 이름')}
                  autoComplete="off"
                  placeholder={t('e.g. Weekend Flash Sale -25%', '예: 주말 타임세일 25% 할인')}
                  value={name}
                  onChange={setName}
                />

                <InlineGrid columns={2} gap="200">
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
                  <TextField
                    id="sale-val"
                    label={t('Value', '값')}
                    type="number"
                    min={0}
                    step={rule.op === 'decrease_pct' ? 0.1 : amountStep}
                    autoComplete="off"
                    value={String(rule.value)}
                    onChange={(val) => setRule({ ...rule, value: Number(val) })}
                  />
                </InlineGrid>

                <SearchableSelect
                  id="sale-round"
                  label={t('Charm rounding', '끝자리 반올림')}
                  value={rule.rounding}
                  options={roundingOptions}
                  onChange={(rounding) =>
                    setRule({ ...rule, rounding: rounding as PriceRule['rounding'] })
                  }
                />

                <BlockStack gap="150">
                  <Checkbox
                    label={
                      hasNetCosts(rule)
                        ? t('Enable min net-margin floor guardrail', '최소 순마진 하한 가드레일 사용')
                        : t('Enable min margin floor guardrail', '최소 마진 하한 가드레일 사용')
                    }
                    checked={marginFloorEnabled}
                    onChange={(checked) => {
                      if (checked) {
                        setRule({ ...rule, marginFloorPct: lastMarginFloorPct > 0 ? lastMarginFloorPct : 20 });
                      } else {
                        if (rule.marginFloorPct && rule.marginFloorPct > 0) {
                          setLastMarginFloorPct(rule.marginFloorPct);
                        }
                        setRule({ ...rule, marginFloorPct: null });
                      }
                    }}
                  />
                  {marginFloorEnabled ? (
                    <InlineGrid columns={2} gap="200">
                      <TextField
                        id="sale-floor"
                        label={t('Min margin %', '최소 마진 %')}
                        labelHidden
                        type="number"
                        min={1}
                        max={95}
                        autoComplete="off"
                        value={String(rule.marginFloorPct ?? '')}
                        onChange={(val) => {
                          const num = Number(val);
                          if (val !== '' && Number.isFinite(num) && num > 0) {
                            setLastMarginFloorPct(num);
                          }
                          setRule({
                            ...rule,
                            marginFloorPct: val === '' ? null : num,
                          });
                        }}
                      />
                      <SearchableSelect
                        ariaLabel={t('Margin floor mode', '마진 하한 방식')}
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
                    </InlineGrid>
                  ) : null}
                  <Text as="p" variant="bodyXs" tone="subdued">
                    {marginFloorEnabled
                      ? t(
                          'Uses Shopify unit cost (+ optional fees/shipping). Variants without unit cost are not guarded.',
                          'Shopify 상품 원가(+ 선택 수수료·배송비) 기준으로 계산합니다. 원가가 비어 있는 옵션은 보호되지 않습니다.',
                        )
                      : t(
                          'Margin floor is OFF. Sale discount applies even if price drops below cost.',
                          '마진 하한 가드레일이 꺼져 있습니다. 원가 이하 가격도 그대로 적용됩니다.',
                        )}
                  </Text>
                </BlockStack>

                <Box
                  padding="300"
                  background="bg-surface-secondary"
                  borderRadius="200"
                  borderWidth="025"
                  borderColor="border"
                >
                  <BlockStack gap="200">
                    <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {t('Net-margin costs (optional)', '순마진 비용 반영 (선택)')}
                      </Text>
                      <InlineStack align="start" gap="150">
                        {isUsd && (
                          <Button
                            size="micro"
                            pressed={rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3}
                            onClick={() =>
                              setRule({ ...rule, paymentFeePct: 2.9, paymentFeeFixed: 0.3 })
                            }
                          >
                            {t('Shopify 2.9%+$0.30', 'Shopify 2.9%+$0.30')}
                          </Button>
                        )}
                        {hasNetCosts(rule) && (
                          <Button
                            size="micro"
                            onClick={() =>
                              setRule({
                                ...rule,
                                paymentFeePct: 0,
                                paymentFeeFixed: 0,
                                shippingCost: 0,
                              })
                            }
                          >
                            {t('Clear', '초기화')}
                          </Button>
                        )}
                      </InlineStack>
                    </InlineStack>

                    <InlineGrid columns={3} gap="200">
                      <TextField
                        id="sale-fee-pct"
                        label={t('Fee %', '결제 수수료 %')}
                        type="number"
                        min={0}
                        max={95}
                        step={0.1}
                        autoComplete="off"
                        placeholder="0"
                        value={rule.paymentFeePct ? String(rule.paymentFeePct) : ''}
                        onChange={(val) =>
                          setRule({
                            ...rule,
                            paymentFeePct: val === '' ? 0 : Math.max(0, Number(val)),
                          })
                        }
                      />
                      <TextField
                        id="sale-fee-fixed"
                        label={t('Fixed fee', '고정 수수료')}
                        type="number"
                        min={0}
                        step={amountStep}
                        autoComplete="off"
                        placeholder={amountPlaceholder}
                        value={rule.paymentFeeFixed ? String(rule.paymentFeeFixed) : ''}
                        onChange={(val) =>
                          setRule({
                            ...rule,
                            paymentFeeFixed: val === '' ? 0 : Math.max(0, Number(val)),
                          })
                        }
                      />
                      <TextField
                        id="sale-ship-cost"
                        label={t('Shipping', '배송비')}
                        type="number"
                        min={0}
                        step={amountStep}
                        autoComplete="off"
                        placeholder={amountPlaceholder}
                        value={rule.shippingCost ? String(rule.shippingCost) : ''}
                        onChange={(val) =>
                          setRule({
                            ...rule,
                            shippingCost: val === '' ? 0 : Math.max(0, Number(val)),
                          })
                        }
                      />
                    </InlineGrid>
                  </BlockStack>
                </Box>

                <Divider />

                <BlockStack gap="200">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="span" variant="bodyMd">
                      {t('Cadence', '반복 주기')}
                    </Text>
                    {!limits.allowWeeklySchedule && (
                      <Button variant="plain" size="micro" onClick={onOpenPlans}>
                        {t('Weekly: Pro+', '매주 반복: Pro+')}
                      </Button>
                    )}
                  </InlineStack>
                  <ButtonGroup variant="segmented" fullWidth>
                    <Button
                      pressed={scheduleType === 'once'}
                      onClick={() => setScheduleType('once')}
                    >
                      {t('One-time', '1회 실행')}
                    </Button>
                    <Button
                      pressed={scheduleType === 'weekly'}
                      disabled={!limits.allowWeeklySchedule}
                      onClick={() => setScheduleType('weekly')}
                    >
                      {t('Weekly recurring', '매주 반복')}
                    </Button>
                  </ButtonGroup>
                </BlockStack>

                {scheduleType === 'once' ? (
                  <>
                    <TextField
                      id="sale-start"
                      label={t('Starts at', '시작 일시')}
                      type="datetime-local"
                      autoComplete="off"
                      error={startError}
                      value={startsAt}
                      onChange={setStartsAt}
                    />
                    <TextField
                      id="sale-end"
                      label={t('Ends at', '종료 일시')}
                      type="datetime-local"
                      autoComplete="off"
                      error={endError}
                      value={endsAt}
                      onChange={setEndsAt}
                    />
                  </>
                ) : (
                  <>
                    <BlockStack gap="150">
                      <Text as="span" variant="bodyMd">
                        {t('Days of week', '요일 선택')}
                      </Text>
                      <InlineStack gap="100" wrap>
                        {weekdayLabels.map((label, dayIdx) => {
                          const active = weeklyDays.includes(dayIdx);
                          return (
                            <Button
                              key={label}
                              size="slim"
                              pressed={active}
                              onClick={() => toggleWeekday(dayIdx)}
                            >
                              {label}
                            </Button>
                          );
                        })}
                      </InlineStack>
                      {weeklyDays.length === 0 && (
                        <Text as="p" variant="bodyXs" tone="critical">
                          {t('Select at least one weekday.', '최소 1개 이상의 요일을 선택하세요.')}
                        </Text>
                      )}
                    </BlockStack>

                    <InlineGrid columns={2} gap="200">
                      <TextField
                        id="sale-weekly-start"
                        label={t('Start time', '시작 시각')}
                        type="time"
                        autoComplete="off"
                        error={weeklyTimeError}
                        value={weeklyStartTime}
                        onChange={setWeeklyStartTime}
                      />
                      <TextField
                        id="sale-weekly-end"
                        label={t('End time', '종료 시각')}
                        type="time"
                        autoComplete="off"
                        error={weeklyTimeError}
                        value={weeklyEndTime}
                        onChange={setWeeklyEndTime}
                      />
                    </InlineGrid>

                    <SearchableSelect
                      id="sale-tz"
                      label={t('Timezone', '시간대')}
                      value={timezone}
                      options={timezoneOptions.map((tz) => ({ value: tz, label: tz }))}
                      onChange={setTimezone}
                    />
                  </>
                )}

                <Checkbox
                  label={t(
                    'Auto-revert prices & compare-at when sale ends',
                    '종료 시 가격 및 비교 가격 자동 복원',
                  )}
                  checked={autoRevert}
                  onChange={setAutoRevert}
                />

                <InlineStack align="space-between" blockAlign="center" gap="200">
                  <Checkbox
                    label={t(
                      'Auto-apply to new matching products while active',
                      '진행 중 조건에 맞는 신규 상품 자동 적용',
                    )}
                    disabled={!limits.allowNewProductSync}
                    checked={limits.allowNewProductSync && syncNewProducts}
                    onChange={setSyncNewProducts}
                  />
                  {!limits.allowNewProductSync && (
                    <Button variant="plain" size="micro" onClick={onOpenPlans}>
                      {t('Pro+', 'Pro+')}
                    </Button>
                  )}
                </InlineStack>

                <Button
                  variant="primary"
                  fullWidth
                  icon={CalendarTimeIcon}
                  loading={busy}
                  disabled={
                    busy ||
                    schedulesBlocked ||
                    !name.trim() ||
                    targets.length === 0 ||
                    !isWindowValid ||
                    weeklyBlocked ||
                    syncBlocked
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
                </Button>
              </FormLayout>
            </BlockStack>
        </div>

        <div className="ink-split-main ink-split-main--padded">
          <BlockStack gap="400">
              <BlockStack gap="200">
                <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                  <BlockStack gap="050">
                    <Text as="h2" variant="headingSm">
                      {t('Draft Sale Price Preview', '예약 가격 미리보기')}
                    </Text>
                    <Text as="p" variant="bodySm" tone="subdued">
                      <span className="tabular">
                        {summarizePriceRule(rule, currencyCode, lang)} ·{' '}
                        {t(`${targets.length} target variants`, `대상 옵션 ${targets.length}개`)}
                      </span>
                    </Text>
                  </BlockStack>
                  <InlineStack gap="150" wrap>
                    {protectedCount > 0 && (
                      <Badge tone="success" icon={ShieldCheckMarkIcon}>
                        {t(`${protectedCount} protected`, `${protectedCount}건 보호`)}
                      </Badge>
                    )}
                    {negativeMarginCount > 0 && (
                      <Badge tone="critical" icon={AlertTriangleIcon}>
                        {t(`${negativeMarginCount} negative margin`, `역마진 ${negativeMarginCount}건`)}
                      </Badge>
                    )}
                  </InlineStack>
                </InlineStack>

                {marginFloorEnabled && missingCostCount > 0 && (
                  <Banner tone="warning">
                    <p>
                      {t(
                        `${missingCostCount} target variant(s) have no unit cost set in Shopify and cannot be protected by the margin floor.`,
                        `대상 옵션 중 ${missingCostCount}개에 원가가 설정되어 있지 않아 마진 하한 가드레일이 적용되지 않습니다.`,
                      )}
                    </p>
                  </Banner>
                )}

                {previewItems.length > 0 && (
                  <Box
                    borderWidth="025"
                    borderColor="border"
                    borderRadius="200"
                    overflowX="clip"
                  >
                    <IndexTable
                      selectable={false}
                      resourceName={{
                        singular: t('variant', '옵션'),
                        plural: t('variants', '옵션'),
                      }}
                      itemCount={Math.min(previewItems.length, 15)}
                      headings={[
                        { title: t('Product / Variant', '상품 / 옵션') },
                        { title: t('Current', '현재가'), alignment: 'end' },
                        { title: t('Sale Price', '세일가'), alignment: 'end' },
                        { title: t('Margin %', '마진율 %'), alignment: 'end' },
                        { title: t('Guardrail', '가드레일') },
                      ]}
                    >
                      {previewItems.slice(0, 15).map(({ variant, diff, mAfter }, idx) => (
                        <IndexTable.Row id={variant.id} key={variant.id} position={idx}>
                          <IndexTable.Cell>
                            <Text as="span" variant="bodySm" fontWeight="semibold">
                              {variant.productTitle}
                            </Text>{' '}
                            <Text as="span" variant="bodySm" tone="subdued">
                              ({variant.variantTitle})
                            </Text>
                          </IndexTable.Cell>
                          <IndexTable.Cell>
                            <Text as="span" variant="bodySm" alignment="end" numeric>
                              {formatMoney(diff.prevPrice, currencyCode)}
                            </Text>
                          </IndexTable.Cell>
                          <IndexTable.Cell>
                            <Text as="span" variant="bodySm" fontWeight="semibold" alignment="end" numeric>
                              {formatMoney(diff.newPrice, currencyCode)}
                            </Text>
                          </IndexTable.Cell>
                          <IndexTable.Cell>
                            <Text
                              as="span"
                              variant="bodySm"
                              alignment="end"
                              numeric
                              tone={mAfter !== null && mAfter < 0 ? 'critical' : undefined}
                            >
                              {mAfter !== null ? `${mAfter.toFixed(1)}%` : '—'}
                            </Text>
                          </IndexTable.Cell>
                          <IndexTable.Cell>
                            {diff.guardrail === 'clamped' ? (
                              <Badge tone="success">{t('Clamped', '하한 보호')}</Badge>
                            ) : diff.guardrail === 'skipped' ? (
                              <Badge tone="warning">{t('Skipped', '건너뜀')}</Badge>
                            ) : diff.newCost === null ? (
                              <Text as="span" variant="bodyXs" tone="subdued">
                                {t('No cost', '원가 없음')}
                              </Text>
                            ) : (
                              <Text as="span" variant="bodyXs" tone="subdued">
                                {t('OK', '정상')}
                              </Text>
                            )}
                          </IndexTable.Cell>
                        </IndexTable.Row>
                      ))}
                    </IndexTable>
                    {previewItems.length > 15 && (
                      <Box padding="200" borderBlockStartWidth="025" borderColor="border">
                        <Text as="p" variant="bodyXs" tone="subdued">
                          {t(
                            `Showing first 15 of ${previewItems.length} target variants.`,
                            `전체 ${previewItems.length}개 대상 옵션 중 상위 15개를 표시합니다.`,
                          )}
                        </Text>
                      </Box>
                    )}
                  </Box>
                )}
              </BlockStack>

              <Divider />

              <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                <BlockStack gap="100">
                  <Text as="h2" variant="headingMd">
                    {t('Scheduled & Active Flash Sales', '예약 및 진행 중 타임세일')}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    {mode === 'sandbox'
                      ? t(
                          'Use Simulate Start / End & Auto-Revert to watch live price drop and rollback',
                          '즉시 시작 / 종료 및 복원 버튼으로 가격 인하와 자동 복원을 테스트할 수 있습니다',
                        )
                      : t(
                          'Background scheduler ticks every 60s on connected stores',
                          '연결된 스토어에서 백그라운드 스케줄러가 60초마다 자동 실행됩니다',
                        )}
                  </Text>
                </BlockStack>
                <Badge tone="info">{t(`${schedules.length} total`, `총 ${schedules.length}개`)}</Badge>
              </InlineStack>

              <Divider />

              {schedules.length === 0 ? (
                <Box padding="600">
                  <BlockStack gap="200" inlineAlign="center">
                    <Text as="h3" variant="headingSm">
                      {t('No flash sales scheduled', '예약된 타임세일이 없습니다')}
                    </Text>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {t(
                        'Create a campaign on the left to queue automated price drops and rollbacks.',
                        '왼쪽에서 캠페인을 만들어 자동 가격 인하와 복원을 예약하세요.',
                      )}
                    </Text>
                  </BlockStack>
                </Box>
              ) : (
                <BlockStack gap="300">
                  {schedules.map((sale) => (
                    <Box
                      key={sale.id}
                      padding="400"
                      borderWidth="025"
                      borderColor="border"
                      borderRadius="200"
                    >
                      <InlineStack align="space-between" blockAlign="start" gap="300" wrap>
                        <BlockStack gap="150">
                          <InlineStack align="start" gap="200" blockAlign="center" wrap>
                            <Text as="h3" variant="headingSm">
                              {sale.name}
                            </Text>
                            {sale.status === 'scheduled' && (
                              <Badge tone="attention">{t('Scheduled', '예약됨')}</Badge>
                            )}
                            {sale.status === 'active' && (
                              <Badge tone="success">{t('Active', '진행 중')}</Badge>
                            )}
                            {sale.status === 'reverted' && (
                              <Badge>{t('Completed / Reverted', '완료 / 복원됨')}</Badge>
                            )}
                            {sale.scheduleType === 'weekly' && (
                              <Badge tone="info">{t('Weekly', '매주')}</Badge>
                            )}
                            {sale.autoRevert && <Badge>{t('Auto-revert', '자동 복원')}</Badge>}
                            {sale.syncNewProducts && (
                              <Badge>{t('Auto-sync new', '신규 자동 반영')}</Badge>
                            )}
                          </InlineStack>

                          <Text as="p" variant="bodySm" tone="subdued">
                            {sale.filterSummary || summarizeFilter(sale.filter, undefined, lang)} ·{' '}
                            {summarizePriceRule(sale.rule, currencyCode, lang)}
                          </Text>

                          <Text as="p" variant="bodySm" tone="subdued">
                            <span className="mono">
                              {sale.scheduleType === 'weekly'
                                ? `${t('Weekly', '매주')}: ${(sale.weeklyDays ?? []).map((d) => weekdayLabels[d] ?? d).join(', ')} · ${sale.weeklyStartTime ?? ''}–${sale.weeklyEndTime ?? ''} (${sale.timezone || 'UTC'})`
                                : `${formatDateTime(sale.startsAt, lang)} → ${formatDateTime(sale.endsAt, lang)}`}
                            </span>
                          </Text>
                        </BlockStack>

                        <ButtonGroup>
                          {sale.status === 'scheduled' && (
                            <Button
                              variant="primary"
                              size="slim"
                              icon={PlayIcon}
                              disabled={busy}
                              onClick={() => setPendingAction({ sale, action: 'start' })}
                            >
                              {mode === 'sandbox'
                                ? t('Simulate Start', '시작 시뮬레이션')
                                : t('Start now', '지금 시작')}
                            </Button>
                          )}
                          {sale.status === 'active' && (
                            <Button
                              size="slim"
                              icon={UndoIcon}
                              disabled={busy}
                              onClick={() => setPendingAction({ sale, action: 'revert' })}
                            >
                              {mode === 'sandbox'
                                ? t('Simulate End & Auto-Revert', '종료 및 복원 시뮬레이션')
                                : t('End & Auto-Revert', '종료 및 자동 복원')}
                            </Button>
                          )}
                          <Button
                            size="slim"
                            tone="critical"
                            icon={DeleteIcon}
                            disabled={busy}
                            accessibilityLabel={t(`Delete ${sale.name}`, `${sale.name} 삭제`)}
                            onClick={() => setPendingAction({ sale, action: 'delete' })}
                          />
                        </ButtonGroup>
                      </InlineStack>
                    </Box>
                  ))}
                </BlockStack>
              )}
            </BlockStack>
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
    </BlockStack>
  );
}
