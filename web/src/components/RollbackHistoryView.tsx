import { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { formatDateTime, formatTime, useLocale } from '../lib/i18n';
import { formatMoney } from '../lib/priceEngine';
import type { PriceJob } from '../types';

interface Props {
  jobs: PriceJob[];
  currencyCode: string;
  busy: boolean;
  onRevert: (jobId: string) => Promise<void>;
  onLoadJobDetail: (jobId: string) => Promise<PriceJob | null>;
}

export function RollbackHistoryView({
  jobs,
  currencyCode,
  busy,
  onRevert,
  onLoadJobDetail,
}: Props) {
  const { lang, intlLocale, t } = useLocale();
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
          [job.id]: t(
            'Snapshot details could not be found for this job.',
            '이 작업의 스냅샷 상세 내역을 찾을 수 없습니다.',
          ),
        }));
      }
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [job.id]: t(
          `Unable to load snapshot preview: ${(err as Error).message}`,
          `스냅샷 미리보기를 불러올 수 없습니다: ${(err as Error).message}`,
        ),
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
          <h2 className="panel-title">{t('1-Click Rollback & Job History', '1-클릭 복원 및 작업 이력')}</h2>
          <p className="panel-subtitle">
            {t(
              'Every price change, flash sale, and tag edit writes a compressed pre-change snapshot',
              '모든 가격 변경, 타임세일, 태그 수정 전 원본 스냅샷이 자동 기록됩니다',
            )}
          </p>
        </div>
      </div>

      <div className="panel-body">
        {jobs.length === 0 ? (
          <div className="empty-state">
            <h3>{t('No jobs applied yet', '아직 실행된 작업이 없습니다')}</h3>
            <p>
              {t(
                'Apply a bulk price edit, start a flash sale, or edit product tags to create a reversible snapshot.',
                '대량 가격 수정, 타임세일 시작, 태그 편집을 실행하면 복원 가능한 스냅샷이 생성됩니다.',
              )}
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
                            ? t('Flash sale', '타임세일')
                            : job.kind === 'tags'
                              ? t('Bulk tags', '대량 태그')
                              : job.kind === 'market_price'
                                ? t('Market prices', '마켓 가격')
                                : t('Bulk price', '대량 가격')}
                        </span>
                        {job.status === 'applied' ? (
                          <span className="badge badge-success">{t('Applied', '적용됨')}</span>
                        ) : (
                          <span className="badge badge-neutral">{t('Reverted', '복원됨')}</span>
                        )}
                        {!snapshotAvailable && (
                          <span className="badge badge-warning">{t('Snapshot expired', '스냅샷 만료')}</span>
                        )}
                      </div>
                      <div className="product-meta tabular" style={{ marginTop: 4 }}>
                        {t(`${job.affectedCount} variants`, `${job.affectedCount}개 옵션`)} · {job.ruleSummary} ·{' '}
                        {formatDateTime(job.createdAt, lang)}
                        {job.revertedAt &&
                          ` · ${t('Reverted', '복원됨')} ${formatTime(job.revertedAt, lang)}`}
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
                        {t(`Inspect (${job.snapshotCount})`, `상세 보기 (${job.snapshotCount})`)}
                      </button>

                      {job.status === 'applied' && (
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy || !snapshotAvailable}
                          title={
                            snapshotAvailable
                              ? t('Restore all variants to pre-job values', '모든 옵션을 작업 전 값으로 복원')
                              : t('Snapshot expired and can no longer be reverted', '스냅샷이 만료되어 복원할 수 없습니다')
                          }
                          onClick={() => void onRevert(job.id)}
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                          {t('1-Click Revert', '1-클릭 복원')}
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && snapshotAvailable && (
                    <div style={{ marginTop: 12 }}>
                      {isLoading ? (
                        <div className="snapshot-status" role="status">
                          {t('Loading snapshot preview…', '스냅샷 미리보기를 불러오는 중…')}
                        </div>
                      ) : loadError ? (
                        <div className="snapshot-status error" role="alert">
                          <span>{loadError}</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void loadDetail(job)}
                          >
                            {t('Retry', '다시 시도')}
                          </button>
                        </div>
                      ) : previewSnapshots.length > 0 ? (
                        <>
                          {job.snapshotCount > previewSnapshots.length && (
                            <p className="product-meta tabular" style={{ margin: '0 0 8px' }}>
                              {t(
                                `Showing first ${previewSnapshots.length} of ${job.snapshotCount.toLocaleString(intlLocale)} variants (1-Click Revert restores all ${job.snapshotCount.toLocaleString(intlLocale)}).`,
                                `총 ${job.snapshotCount.toLocaleString(intlLocale)}개 중 처음 ${previewSnapshots.length}개 옵션만 표시됩니다 (1-클릭 복원은 전체 ${job.snapshotCount.toLocaleString(intlLocale)}개를 복원합니다).`,
                              )}
                            </p>
                          )}
                          <div className="table-wrap">
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>{t('Product / Variant', '상품 / 옵션')}</th>
                                  {job.kind === 'tags' ? (
                                    <>
                                      <th>{t('Previous Tags', '이전 태그')}</th>
                                      <th>{t('Applied Tags', '적용된 태그')}</th>
                                    </>
                                  ) : (
                                    <>
                                      <th className="num-col">{t('Prev Price', '이전 가격')}</th>
                                      <th className="num-col">{t('Applied Price', '적용 가격')}</th>
                                      <th className="num-col">{t('Prev Compare-At', '이전 비교가')}</th>
                                      <th className="num-col">{t('Applied Compare-At', '적용 비교가')}</th>
                                      {job.kind === 'market_price' && <th>{t('Mode', '모드')}</th>}
                                    </>
                                  )}
                                </tr>
                              </thead>
                              <tbody>
                                {previewSnapshots.slice(0, 25).map((s) => {
                                  const currency = job.marketMeta?.currencyCode ?? currencyCode;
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
                                                {s.prevMarketFixed ? t('Fixed', '고정가') : t('Auto rate', '자동 환율')} →{' '}
                                                {s.newMarketFixed ? t('Fixed', '고정가') : t('Auto rate', '자동 환율')}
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
                        <div className="snapshot-status">
                          {t('No snapshot rows available.', '스냅샷 행 데이터가 없습니다.')}
                        </div>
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
