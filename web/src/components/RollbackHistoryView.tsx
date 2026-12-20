import { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { formatMoney } from '../lib/priceEngine';
import type { PriceJob } from '../types';

interface Props {
  jobs: PriceJob[];
  busy: boolean;
  onRevert: (jobId: string) => Promise<void>;
}

export function RollbackHistoryView({ jobs, busy, onRevert }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">1-Click Rollback &amp; Job History</h2>
          <p className="panel-subtitle">
            Every price change, flash sale, and tag edit writes an immutable pre-change snapshot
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
                              : 'Bulk price'}
                        </span>
                        {job.status === 'applied' ? (
                          <span className="badge badge-success">Applied</span>
                        ) : (
                          <span className="badge badge-neutral">Reverted</span>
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
                        onClick={() => setExpandedId(isOpen ? null : job.id)}
                      >
                        {isOpen ? (
                          <ChevronDown size={13} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={13} aria-hidden="true" />
                        )}
                        Inspect ({job.snapshots.length})
                      </button>

                      {job.status === 'applied' && (
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy}
                          onClick={() => onRevert(job.id)}
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                          1-Click Revert
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && job.snapshots.length > 0 && (
                    <div className="table-wrap" style={{ marginTop: 12 }}>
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
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {job.snapshots.slice(0, 25).map((s) => (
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
                                  <td className="num-col tabular">{formatMoney(s.prevPrice)}</td>
                                  <td className="num-col tabular">
                                    <strong>{formatMoney(s.newPrice)}</strong>
                                  </td>
                                  <td className="num-col tabular">
                                    {s.prevCompareAt !== null ? formatMoney(s.prevCompareAt) : '—'}
                                  </td>
                                  <td className="num-col tabular">
                                    {s.newCompareAt !== null ? formatMoney(s.newCompareAt) : '—'}
                                  </td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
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
