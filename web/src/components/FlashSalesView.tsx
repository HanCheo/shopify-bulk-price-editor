import { useState } from 'react';
import { CalendarClock, Play, RotateCcw, Trash2 } from 'lucide-react';
import { filterVariants, summarizeFilter, summarizePriceRule } from '../lib/priceEngine';
import type { FilterSpec, PriceRule, ProductVariant, ScheduledSale } from '../types';
import { EMPTY_FILTER, FilterBar } from './FilterBar';

interface Props {
  variants: ProductVariant[];
  schedules: ScheduledSale[];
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
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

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

function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultWindow() {
  const now = Date.now();
  return {
    start: toLocalDatetimeValue(new Date(now + 3600 * 1000)),
    end: toLocalDatetimeValue(new Date(now + 48 * 3600 * 1000)),
  };
}

function formatSaleTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function FlashSalesView({ variants, schedules, mode, busy, onCreate, onAction }: Props) {
  const [win] = useState(defaultWindow);
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const timezoneOptions = Array.from(new Set([localTz, ...COMMON_TIMEZONES]));

  const [name, setName] = useState('Weekend Flash Sale -25%');
  const [filter, setFilter] = useState<FilterSpec>({ ...EMPTY_FILTER, collection: 'Winter Edit' });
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

  const filtered = filterVariants(variants, filter);
  const targets = selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered;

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
              <h2 className="panel-title">Schedule Flash Sale</h2>
              <p className="panel-subtitle">Captures pre-sale snapshot before dropping prices</p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="sale-name">
                Campaign name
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
                  Discount rule
                </label>
                <select
                  id="sale-op"
                  className="select"
                  value={rule.op}
                  onChange={(e) => setRule({ ...rule, op: e.target.value as PriceRule['op'] })}
                >
                  <option value="decrease_pct">Decrease %</option>
                  <option value="decrease_amt">Decrease $</option>
                  <option value="fixed">Fixed price $</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sale-val">
                  Value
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
                  Charm rounding
                </label>
                <select
                  id="sale-round"
                  className="select"
                  value={rule.rounding}
                  onChange={(e) =>
                    setRule({ ...rule, rounding: e.target.value as PriceRule['rounding'] })
                  }
                >
                  <option value="none">None</option>
                  <option value="99">.99</option>
                  <option value="95">.95</option>
                  <option value="00">.00</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sale-floor">
                  Min margin %
                </label>
                <input
                  id="sale-floor"
                  className="input tabular"
                  type="number"
                  min="0"
                  max="95"
                  placeholder="Off"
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

            <div className="field">
              <span className="field-label">Cadence</span>
              <div className="interval-toggle" role="group" aria-label="Schedule cadence">
                <button
                  type="button"
                  className={`interval-btn ${scheduleType === 'once' ? 'active' : ''}`}
                  aria-pressed={scheduleType === 'once'}
                  onClick={() => setScheduleType('once')}
                >
                  One-time
                </button>
                <button
                  type="button"
                  className={`interval-btn ${scheduleType === 'weekly' ? 'active' : ''}`}
                  aria-pressed={scheduleType === 'weekly'}
                  onClick={() => setScheduleType('weekly')}
                >
                  Weekly recurring
                </button>
              </div>
            </div>

            {scheduleType === 'once' ? (
              <>
                <div className="field">
                  <label className="field-label" htmlFor="sale-start">
                    Starts at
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
                    Ends at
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
                  <span className="field-label">Days of week</span>
                  <div className="weekday-group" role="group" aria-label="Days of week">
                    {WEEKDAY_LABELS.map((label, dayIdx) => {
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
                      Start time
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
                      End time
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
                    Timezone
                  </label>
                  <select
                    id="sale-tz"
                    className="select"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={autoRevert}
                onChange={(e) => setAutoRevert(e.target.checked)}
              />
              Auto-revert prices &amp; compare-at when sale ends
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={syncNewProducts}
                onChange={(e) => setSyncNewProducts(e.target.checked)}
              />
              Auto-apply to new matching products while active
            </label>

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
              Schedule ({targets.length} variants)
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Scheduled &amp; Active Flash Sales</h2>
              <p className="panel-subtitle">
                {mode === 'sandbox'
                  ? 'Use Simulate Start / End & Auto-Revert to watch live price drop and rollback'
                  : 'Background scheduler ticks every 60s on connected stores'}
              </p>
            </div>
          </div>

          <div className="panel-body">
            {schedules.length === 0 ? (
              <div className="empty-state">
                <h3>No flash sales scheduled</h3>
                <p>Create a campaign on the left to queue automated price drops and rollbacks.</p>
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
                            <span className="badge badge-warning">Scheduled</span>
                          )}
                          {sale.status === 'active' && (
                            <span className="badge badge-success">Active</span>
                          )}
                          {sale.status === 'reverted' && (
                            <span className="badge badge-neutral">Completed / Reverted</span>
                          )}
                          {sale.scheduleType === 'weekly' && (
                            <span className="badge badge-neutral">Weekly</span>
                          )}
                          {sale.autoRevert && (
                            <span className="badge badge-neutral">Auto-revert</span>
                          )}
                          {sale.syncNewProducts && (
                            <span className="badge badge-neutral">Auto-sync new</span>
                          )}
                        </div>
                        <div className="product-meta" style={{ marginTop: 4 }}>
                          {sale.filterSummary || summarizeFilter(sale.filter)} ·{' '}
                          {summarizePriceRule(sale.rule)}
                        </div>
                        <div className="product-meta mono" style={{ marginTop: 4 }}>
                          {sale.scheduleType === 'weekly'
                            ? `Weekly: ${(sale.weeklyDays ?? []).map((d) => WEEKDAY_LABELS[d] ?? d).join(', ')} · ${sale.weeklyStartTime ?? ''}–${sale.weeklyEndTime ?? ''} (${sale.timezone || 'UTC'})`
                            : `${formatSaleTime(sale.startsAt)} → ${formatSaleTime(sale.endsAt)}`}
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
                            Simulate Start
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
                            Simulate End &amp; Auto-Revert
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
