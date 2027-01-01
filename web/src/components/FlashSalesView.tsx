import { useMemo, useState } from 'react';
import { CalendarClock, Play, RotateCcw, Trash2 } from 'lucide-react';
import { formatDateTime, toLocalDatetimeValue, useLocale } from '../lib/i18n';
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

  const isWindowValid =
    scheduleType === 'weekly'
      ? weeklyDays.length > 0 &&
        Boolean(weeklyStartTime) &&
        Boolean(weeklyEndTime) &&
        weeklyStartTime !== weeklyEndTime
      : Boolean(startsAt) &&
        Boolean(endsAt) &&
        new Date(endsAt).getTime() > new Date(startsAt).getTime();

  function toggleWeekday(day: number) {
    setWeeklyDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  return (
    <div>
      <FilterBar
        variants={variants}
        filtered={filtered}
        selectedIds={selectedIds}
        filter={filter}
        onChange={setFilter}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="workspace-grid">
        <aside className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">{t('Schedule Flash Sale', '타임세일 예약')}</h2>
              <p className="panel-subtitle">{t('Captures pre-sale snapshot before dropping prices', '가격 인하 전 원본 스냅샷을 자동 저장합니다')}</p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="sale-name">
                {t('Campaign name', '캠페인 이름')}
              </label>
              <input
                id="sale-name"
                className="input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="inline-pair">
              <div className="field">
                <label className="field-label" htmlFor="sale-op">
                  {t('Discount rule', '할인 방식')}
                </label>
                <SearchableSelect
                  id="sale-op"
                  value={rule.op}
                  options={[
                    { value: 'decrease_pct', label: t('Decrease %', '정률 인하 (%)') },
                    { value: 'decrease_amt', label: t('Decrease amount', '정액 인하') },
                    { value: 'fixed', label: t('Fixed price', '고정 가격') },
                  ]}
                  onChange={(op) => setRule({ ...rule, op: op as PriceRule['op'] })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sale-val">
                  {t('Value', '값')}
                </label>
                <input
                  id="sale-val"
                  className="input tabular"
                  type="number"
                  min="0"
                  step="0.01"
                  value={rule.value}
                  onChange={(e) => setRule({ ...rule, value: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="inline-pair">
              <div className="field">
                <label className="field-label" htmlFor="sale-round">
                  {t('Charm rounding', '끝자리 반올림')}
                </label>
                <SearchableSelect
                  id="sale-round"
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
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sale-floor">
                  {hasNetCosts(rule)
                    ? t('Min net margin %', '최소 순마진 %')
                    : t('Min margin %', '최소 마진 %')}
                </label>
                <input
                  id="sale-floor"
                  className="input tabular"
                  type="number"
                  min="0"
                  max="95"
                  placeholder={t('Off', '끄기')}
                  value={rule.marginFloorPct ?? ''}
                  onChange={(e) =>
                    setRule({
                      ...rule,
                      marginFloorPct: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
            </div>

            <div className="net-cost-box">
              <div className="field-label-row">
                <span className="product-meta">
                  {t('Net-margin costs (optional)', '순마진 비용 반영 (선택)')}
                </span>
                <div className="net-cost-presets">
                  <button
                    type="button"
                    className={`tier-link-btn ${
                      rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3 ? 'active' : ''
                    }`}
                    onClick={() =>
                      setRule({ ...rule, paymentFeePct: 2.9, paymentFeeFixed: 0.3 })
                    }
                  >
                    {t('Shopify 2.9%+$0.30', 'Shopify 2.9%+$0.30')}
                  </button>
                  {hasNetCosts(rule) && (
                    <button
                      type="button"
                      className="tier-link-btn"
                      onClick={() =>
                        setRule({ ...rule, paymentFeePct: 0, paymentFeeFixed: 0, shippingCost: 0 })
                      }
                    >
                      {t('Clear', '초기화')}
                    </button>
                  )}
                </div>
              </div>
              <div className="net-cost-grid">
                <div className="field">
                  <label className="field-label-xs" htmlFor="sale-fee-pct">
                    {t('Fee %', '결제 수수료 %')}
                  </label>
                  <input
                    id="sale-fee-pct"
                    className="input input-sm tabular"
                    type="number"
                    min="0"
                    max="95"
                    step="0.1"
                    placeholder="0"
                    value={rule.paymentFeePct || ''}
                    onChange={(e) =>
                      setRule({
                        ...rule,
                        paymentFeePct: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label className="field-label-xs" htmlFor="sale-fee-fixed">
                    {t('Fixed fee', '고정 수수료')}
                  </label>
                  <input
                    id="sale-fee-fixed"
                    className="input input-sm tabular"
                    type="number"
                    min="0"
                    step="0.05"
                    placeholder="0.00"
                    value={rule.paymentFeeFixed || ''}
                    onChange={(e) =>
                      setRule({
                        ...rule,
                        paymentFeeFixed: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label className="field-label-xs" htmlFor="sale-ship-cost">
                    {t('Shipping', '배송비')}
                  </label>
                  <input
                    id="sale-ship-cost"
                    className="input input-sm tabular"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="0.00"
                    value={rule.shippingCost || ''}
                    onChange={(e) =>
                      setRule({
                        ...rule,
                        shippingCost: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)),
                      })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="field">
              <div className="field-label-row">
                <span className="field-label">{t('Cadence', '반복 주기')}</span>
                {!limits.allowWeeklySchedule && (
                  <button
                    type="button"
                    className="tier-link-btn"
                    onClick={onOpenPlans}
                  >
                    {t('Weekly: Pro+', '매주 반복: Pro+')}
                  </button>
                )}
              </div>
              <div className="interval-toggle" role="group" aria-label={t('Schedule cadence', '예약 주기')}>
                <button
                  type="button"
                  className={`interval-btn ${scheduleType === 'once' ? 'active' : ''}`}
                  aria-pressed={scheduleType === 'once'}
                  onClick={() => setScheduleType('once')}
                >
                  {t('One-time', '1회 실행')}
                </button>
                <button
                  type="button"
                  className={`interval-btn ${scheduleType === 'weekly' ? 'active' : ''}`}
                  aria-pressed={scheduleType === 'weekly'}
                  onClick={() => setScheduleType('weekly')}
                >
                  {t('Weekly recurring', '매주 반복')}
                </button>
              </div>
            </div>

            {scheduleType === 'once' ? (
              <>
                <div className="field">
                  <label className="field-label" htmlFor="sale-start">
                    {t('Starts at', '시작 일시')}
                  </label>
                  <input
                    id="sale-start"
                    className="input mono"
                    type="datetime-local"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="sale-end">
                    {t('Ends at', '종료 일시')}
                  </label>
                  <input
                    id="sale-end"
                    className="input mono"
                    type="datetime-local"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="field">
                  <span className="field-label">{t('Days of week', '요일 선택')}</span>
                  <div className="weekday-group" role="group" aria-label={t('Days of week', '요일 선택')}>
                    {weekdayLabels.map((label, dayIdx) => {
                      const active = weeklyDays.includes(dayIdx);
                      return (
                        <button
                          key={label}
                          type="button"
                          className={`weekday-btn ${active ? 'active' : ''}`}
                          aria-pressed={active}
                          onClick={() => toggleWeekday(dayIdx)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="inline-pair">
                  <div className="field">
                    <label className="field-label" htmlFor="sale-weekly-start">
                      {t('Start time', '시작 시각')}
                    </label>
                    <input
                      id="sale-weekly-start"
                      className="input mono"
                      type="time"
                      value={weeklyStartTime}
                      onChange={(e) => setWeeklyStartTime(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="sale-weekly-end">
                      {t('End time', '종료 시각')}
                    </label>
                    <input
                      id="sale-weekly-end"
                      className="input mono"
                      type="time"
                      value={weeklyEndTime}
                      onChange={(e) => setWeeklyEndTime(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="sale-tz">
                    {t('Timezone', '시간대')}
                  </label>
                  <SearchableSelect
                    id="sale-tz"
                    value={timezone}
                    options={timezoneOptions.map((tz) => ({ value: tz, label: tz }))}
                    onChange={setTimezone}
                  />
                </div>
              </>
            )}

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={autoRevert}
                onChange={(e) => setAutoRevert(e.target.checked)}
              />
              {t('Auto-revert prices & compare-at when sale ends', '종료 시 가격 및 비교 가격 자동 복원')}
            </label>

            <div className="field-label-row">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={syncNewProducts}
                  onChange={(e) => setSyncNewProducts(e.target.checked)}
                />
                {t('Auto-apply to new matching products while active', '진행 중 조건에 맞는 신규 상품 자동 적용')}
              </label>
              {!limits.allowNewProductSync && (
                <button
                  type="button"
                  className="tier-link-btn"
                  onClick={onOpenPlans}
                >
                  {t('Pro+', 'Pro+')}
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !name.trim() || targets.length === 0 || !isWindowValid}
              onClick={() =>
                onCreate({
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
                  startsAt: scheduleType === 'once' ? new Date(startsAt).toISOString() : '',
                  endsAt: scheduleType === 'once' ? new Date(endsAt).toISOString() : '',
                  autoRevert,
                })
              }
            >
              <CalendarClock size={14} aria-hidden="true" />
              {t(`Schedule (${targets.length} variants)`, `예약 생성 (${targets.length}개 옵션)`)}
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">{t('Scheduled & Active Flash Sales', '예약 및 진행 중 타임세일')}</h2>
              <p className="panel-subtitle">
                {mode === 'sandbox'
                  ? t(
                      'Use Simulate Start / End & Auto-Revert to watch live price drop and rollback',
                      '즉시 시작 / 종료 및 복원 버튼으로 가격 인하와 자동 복원을 테스트할 수 있습니다',
                    )
                  : t(
                      'Background scheduler ticks every 60s on connected stores',
                      '연결된 스토어에서 백그라운드 스케줄러가 60초마다 자동 실행됩니다',
                    )}
              </p>
            </div>
          </div>

          <div className="panel-body">
            {schedules.length === 0 ? (
              <div className="empty-state">
                <h3>{t('No flash sales scheduled', '예약된 타임세일이 없습니다')}</h3>
                <p>{t('Create a campaign on the left to queue automated price drops and rollbacks.', '왼쪽에서 캠페인을 만들어 자동 가격 인하와 복원을 예약하세요.')}</p>
              </div>
            ) : (
              <div className="list-stack">
                {schedules.map((sale) => (
                  <div className="row-card" key={sale.id}>
                    <div className="row-card-top">
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14 }}>{sale.name}</strong>
                          {sale.status === 'scheduled' && (
                            <span className="badge badge-warning">{t('Scheduled', '예약됨')}</span>
                          )}
                          {sale.status === 'active' && (
                            <span className="badge badge-success">{t('Active', '진행 중')}</span>
                          )}
                          {sale.status === 'reverted' && (
                            <span className="badge badge-neutral">{t('Completed / Reverted', '완료 / 복원됨')}</span>
                          )}
                          {sale.scheduleType === 'weekly' && (
                            <span className="badge badge-neutral">{t('Weekly', '매주')}</span>
                          )}
                          {sale.autoRevert && (
                            <span className="badge badge-neutral">{t('Auto-revert', '자동 복원')}</span>
                          )}
                          {sale.syncNewProducts && (
                            <span className="badge badge-neutral">{t('Auto-sync new', '신규 자동 반영')}</span>
                          )}
                        </div>
                        <div className="product-meta" style={{ marginTop: 4 }}>
                          {sale.filterSummary || summarizeFilter(sale.filter)} ·{' '}
                          {summarizePriceRule(sale.rule, currencyCode)}
                        </div>
                        <div className="product-meta mono" style={{ marginTop: 4 }}>
                          {sale.scheduleType === 'weekly'
                            ? `${t('Weekly', '매주')}: ${(sale.weeklyDays ?? []).map((d) => weekdayLabels[d] ?? d).join(', ')} · ${sale.weeklyStartTime ?? ''}–${sale.weeklyEndTime ?? ''} (${sale.timezone || 'UTC'})`
                            : `${formatDateTime(sale.startsAt, lang)} → ${formatDateTime(sale.endsAt, lang)}`}
                        </div>
                      </div>

                      <div className="row-card-actions">
                        {sale.status === 'scheduled' && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy}
                            onClick={() => onAction(sale.id, 'start')}
                          >
                            <Play size={12} aria-hidden="true" />
                            {mode === 'sandbox' ? t('Simulate Start', '시작 시뮬레이션') : t('Start now', '지금 시작')}
                          </button>
                        )}
                        {sale.status === 'active' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => onAction(sale.id, 'revert')}
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                            {mode === 'sandbox'
                              ? t('Simulate End & Auto-Revert', '종료 및 복원 시뮬레이션')
                              : t('End & Auto-Revert', '종료 및 자동 복원')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy}
                          aria-label={`Delete ${sale.name}`}
                          onClick={() => onAction(sale.id, 'delete')}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
