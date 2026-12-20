import { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { formatMoney } from '../lib/priceEngine';
import type { PriceJob } from '../types';

interface Props {
  jobs: PriceJob[];
  busy: boolean;
  onRevert: (jobId: string) => Promise<void>;
  onLoadJobDetail: (jobId: string) => Promise<PriceJob | null>;
}

export function RollbackHistoryView({ jobs, busy, onRevert, onLoadJobDetail }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailsById, setDetailsById] = useState<Record<string, PriceJob>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  async function loadDetail(job: PriceJob) {
    setLoadingId(job.id);
    setErrorById((prev) => {
      const next = { ...prev };
      delete next[job.id];
      return next;
    });
    try {
      const detail = await onLoadJobDetail(job.id);
      if (detail) {
        setDetailsById((prev) => ({ ...prev, [job.id]: detail }));
      } else {
        setErrorById((prev) => ({
          ...prev,
          [job.id]: 'Snapshot details could not be found for this job.',
        }));
      }
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [job.id]: `Unable to load snapshot preview: ${(err as Error).message}`,
      }));
    } finally {
      setLoadingId((current) => (current === job.id ? null : current));
    }
  }

  function handleToggleInspect(job: PriceJob) {
    if (expandedId === job.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(job.id);
    if (!job.hasSnapshot) return;
    if (detailsById[job.id]) return;
    if (job.snapshots.length > 0) {
      setDetailsById((prev) => ({ ...prev, [job.id]: job }));
      return;
    }
    void loadDetail(job);
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">1-Click Rollback &amp; Job History</h2>
          <p className="panel-subtitle">
            Every price change, flash sale, and tag edit writes a compressed pre-change snapshot
          </p>
        </div>
      </div>

      <div className="panel-body">
        {jobs.length === 0 ? (
          <div className="empty-state">
            <h3>No jobs applied yet</h3>
            <p>
              Apply a bulk price edit, start a flash sale, or edit product tags to create a
              reversible snapshot.
            </p>
          </div>
        ) : (
          <div className="list-stack">
            {jobs.map((job) => {
              const isOpen = expandedId === job.id;
              const detail = detailsById[job.id];
              const previewSnapshots = detail?.snapshots ?? job.snapshots;
              const isLoading = loadingId === job.id;
              const loadError = errorById[job.id];
              const snapshotAvailable = job.hasSnapshot && (detail ? detail.hasSnapshot : true);

              return (
                <div className="row-card" key={job.id}>
                  <div className="row-card-top">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 14 }}>{job.title}</strong>
                        <span className="badge badge-neutral">
                          {job.kind === 'flash_sale'
                            ? 'Flash sale'
                            : job.kind === 'tags'
                              ? 'Bulk tags'
                              : job.kind === 'market_price'
                                ? 'Market prices'
                                : 'Bulk price'}
                        </span>
                        {job.status === 'applied' ? (
                          <span className="badge badge-success">Applied</span>
                        ) : (
                          <span className="badge badge-neutral">Reverted</span>
                        )}
                        {!snapshotAvailable && (
                          <span className="badge badge-warning">Snapshot expired</span>
                        )}
                      </div>
                      <div className="product-meta tabular" style={{ marginTop: 4 }}>
                        {job.affectedCount} variants · {job.ruleSummary} ·{' '}
                        {new Date(job.createdAt).toLocaleString()}
                        {job.revertedAt && ` · Reverted ${new Date(job.revertedAt).toLocaleTimeString()}`}
                      </div>
                    </div>

                    <div className="row-card-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!snapshotAvailable}
                        onClick={() => handleToggleInspect(job)}
                      >
                        {isOpen ? (
                          <ChevronDown size={13} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={13} aria-hidden="true" />
                        )}
                        Inspect ({job.snapshotCount})
                      </button>

                      {job.status === 'applied' && (
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy || !snapshotAvailable}
                          title={
                            snapshotAvailable
                              ? 'Restore all variants to pre-job values'
                              : 'Snapshot expired and can no longer be reverted'
                          }
                          onClick={() => void onRevert(job.id)}
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                          1-Click Revert
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && snapshotAvailable && (
                    <div style={{ marginTop: 12 }}>
                      {isLoading ? (
                        <div className="snapshot-status" role="status">
                          Loading snapshot preview…
                        </div>
                      ) : loadError ? (
                        <div className="snapshot-status error" role="alert">
                          <span>{loadError}</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void loadDetail(job)}
                          >
                            Retry
                          </button>
                        </div>
                      ) : previewSnapshots.length > 0 ? (
                        <>
                          {job.snapshotCount > previewSnapshots.length && (
                            <p className="product-meta tabular" style={{ margin: '0 0 8px' }}>
                              Showing first {previewSnapshots.length} of{' '}
                              {job.snapshotCount.toLocaleString()} variants (1-Click Revert restores
                              all {job.snapshotCount.toLocaleString()}).
                            </p>
                          )}
                          <div className="table-wrap">
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Product / Variant</th>
                                  {job.kind === 'tags' ? (
                                    <>
                                      <th>Previous Tags</th>
                                      <th>Applied Tags</th>
                                    </>
                                  ) : (
                                    <>
                                      <th className="num-col">Prev Price</th>
                                      <th className="num-col">Applied Price</th>
                                      <th className="num-col">Prev Compare-At</th>
                                      <th className="num-col">Applied Compare-At</th>
                                      {job.kind === 'market_price' && <th>Mode</th>}
                                    </>
                                  )}
                                </tr>
                              </thead>
                              <tbody>
                                {previewSnapshots.slice(0, 25).map((s) => {
                                  const currency = job.marketMeta?.currencyCode;
                                  return (
                                    <tr key={s.variantId}>
                                      <td>
                                        <span className="product-name">{s.productTitle}</span>{' '}
                                        <span className="product-meta">({s.variantTitle})</span>
                                      </td>
                                      {job.kind === 'tags' ? (
                                        <>
                                          <td>
                                            <div className="tag-list">
                                              {s.prevTags.map((t) => (
                                                <span className="tag-chip" key={t}>
                                                  {t}
                                                </span>
                                              ))}
                                            </div>
                                          </td>
                                          <td>
                                            <div className="tag-list">
                                              {s.newTags.map((t) => (
                                                <span className="tag-chip" key={t}>
                                                  {t}
                                                </span>
                                              ))}
                                            </div>
                                          </td>
                                        </>
                                      ) : (
                                        <>
                                          <td className="num-col tabular">
                                            {formatMoney(s.prevPrice, currency)}
                                          </td>
                                          <td className="num-col tabular">
                                            <strong>{formatMoney(s.newPrice, currency)}</strong>
                                          </td>
                                          <td className="num-col tabular">
                                            {s.prevCompareAt !== null
                                              ? formatMoney(s.prevCompareAt, currency)
                                              : '—'}
                                          </td>
                                          <td className="num-col tabular">
                                            {s.newCompareAt !== null
                                              ? formatMoney(s.newCompareAt, currency)
                                              : '—'}
                                          </td>
                                          {job.kind === 'market_price' && (
                                            <td>
                                              <span
                                                className={`badge ${s.newMarketFixed ? 'badge-success' : 'badge-neutral'}`}
                                              >
                                                {s.prevMarketFixed ? 'Fixed' : 'Auto rate'} →{' '}
                                                {s.newMarketFixed ? 'Fixed' : 'Auto rate'}
                                              </span>
                                            </td>
                                          )}
                                        </>
                                      )}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      ) : (
                        <div className="snapshot-status">No snapshot rows available.</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
