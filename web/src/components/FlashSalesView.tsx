import { useMemo, useState } from 'react';
import {
  Badge,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Divider,
  FormLayout,
  InlineGrid,
  InlineStack,
  Text,
  TextField,
} from '@shopify/polaris';
import { CalendarTimeIcon, DeleteIcon, PlayIcon, UndoIcon } from '@shopify/polaris-icons';
import { formatDateTime, parseLocalDatetime, toLocalDatetimeValue, useLocale } from '../lib/i18n';
import { filterVariants, hasNetCosts, summarizeFilter, summarizePriceRule } from '../lib/priceEngine';
import type { FilterSpec, PlanLimits, PriceRule, ProductVariant, ScheduledSale } from '../types';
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
    start: toLocalDatetimeValue(new Date(now + 3600 * 1000)),
    end: toLocalDatetimeValue(new Date(now + 48 * 3600 * 1000)),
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

  const [name, setName] = useState('Weekend Flash Sale -25%');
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

  const parsedStart = parseLocalDatetime(startsAt);
  const parsedEnd = parseLocalDatetime(endsAt);
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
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
                    step={0.01}
                    autoComplete="off"
                    value={String(rule.value)}
                    onChange={(val) => setRule({ ...rule, value: Number(val) })}
                  />
                </InlineGrid>

                <InlineGrid columns={2} gap="200">
                  <SearchableSelect
                    id="sale-round"
                    label={t('Charm rounding', '끝자리 반올림')}
                    value={rule.rounding}
                    options={[
                      { value: 'none', label: t('None', '없음') },
                      { value: '99', label: '.99' },
                      { value: '95', label: '.95' },
                      { value: '00', label: '.00' },
                    ]}
                    onChange={(rounding) =>
                      setRule({ ...rule, rounding: rounding as PriceRule['rounding'] })
                    }
                  />
                  <TextField
                    id="sale-floor"
                    label={
                      hasNetCosts(rule)
                        ? t('Min net margin %', '최소 순마진 %')
                        : t('Min margin %', '최소 마진 %')
                    }
                    type="number"
                    min={0}
                    max={95}
                    autoComplete="off"
                    placeholder={t('Off', '끄기')}
                    value={rule.marginFloorPct === null ? '' : String(rule.marginFloorPct)}
                    onChange={(val) =>
                      setRule({
                        ...rule,
                        marginFloorPct: val === '' ? null : Number(val),
                      })
                    }
                  />
                </InlineGrid>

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
                        <Button
                          size="micro"
                          pressed={rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3}
                          onClick={() =>
                            setRule({ ...rule, paymentFeePct: 2.9, paymentFeeFixed: 0.3 })
                          }
                        >
                          {t('Shopify 2.9%+$0.30', 'Shopify 2.9%+$0.30')}
                        </Button>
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
                        step={0.05}
                        autoComplete="off"
                        placeholder="0.00"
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
                        step={0.5}
                        autoComplete="off"
                        placeholder="0.00"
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
                      label={t('Starts at (YYYY-MM-DD HH:mm)', '시작 일시 (YYYY-MM-DD HH:mm)')}
                      type="text"
                      monospaced
                      autoComplete="off"
                      placeholder="2027-01-01 18:00"
                      value={startsAt}
                      onChange={setStartsAt}
                    />
                    <TextField
                      id="sale-end"
                      label={t('Ends at (YYYY-MM-DD HH:mm)', '종료 일시 (YYYY-MM-DD HH:mm)')}
                      type="text"
                      monospaced
                      autoComplete="off"
                      placeholder="2027-01-03 23:59"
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
                    </BlockStack>

                    <InlineGrid columns={2} gap="200">
                      <TextField
                        id="sale-weekly-start"
                        label={t('Start time (HH:mm)', '시작 시각 (HH:mm)')}
                        type="text"
                        monospaced
                        autoComplete="off"
                        placeholder="18:00"
                        value={weeklyStartTime}
                        onChange={setWeeklyStartTime}
                      />
                      <TextField
                        id="sale-weekly-end"
                        label={t('End time (HH:mm)', '종료 시각 (HH:mm)')}
                        type="text"
                        monospaced
                        autoComplete="off"
                        placeholder="23:59"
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
                    checked={syncNewProducts}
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
                  disabled={busy || !name.trim() || targets.length === 0 || !isWindowValid}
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
          <BlockStack gap="300">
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
                            {sale.filterSummary || summarizeFilter(sale.filter)} ·{' '}
                            {summarizePriceRule(sale.rule, currencyCode)}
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
                              onClick={() => void onAction(sale.id, 'start')}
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
                              onClick={() => void onAction(sale.id, 'revert')}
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
                            accessibilityLabel={`Delete ${sale.name}`}
                            onClick={() => void onAction(sale.id, 'delete')}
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
    </BlockStack>
  );
}
