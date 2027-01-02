import { useState, type ReactNode } from 'react';
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Card,
  Collapsible,
  DataTable,
  Divider,
  InlineStack,
  Spinner,
  Text,
  Tooltip,
} from '@shopify/polaris';
import { ChevronDownIcon, ChevronRightIcon, UndoIcon } from '@shopify/polaris-icons';
import { formatDateTime, formatTime, useLocale } from '../lib/i18n';
import { downloadCsv, formatMoney } from '../lib/priceEngine';
import type { PlanLimits, PriceJob } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  jobs: PriceJob[];
  currencyCode: string;
  limits: PlanLimits;
  monthlyRevertCount: number;
  busy: boolean;
  onRevert: (jobId: string) => Promise<void>;
  onLoadJobDetail: (
    jobId: string,
    opts?: number | { limit?: number; all?: boolean },
  ) => Promise<PriceJob | null>;
  onOpenPlans: () => void;
}

export function RollbackHistoryView({
  jobs,
  currencyCode,
  limits,
  monthlyRevertCount,
  busy,
  onRevert,
  onLoadJobDetail,
  onOpenPlans,
}: Props) {
  const revertLimit = limits.maxMonthlyReverts;
  const revertQuotaExhausted = revertLimit !== null && monthlyRevertCount >= revertLimit;
  const { lang, intlLocale, t } = useLocale();
  const SNAPSHOT_PAGE_SIZE = 50;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailsById, setDetailsById] = useState<Record<string, PriceJob>>({});
  const [visibleRowsById, setVisibleRowsById] = useState<Record<string, number>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [pendingRevertJob, setPendingRevertJob] = useState<PriceJob | null>(null);

  async function handleExportSnapshotCsv(
    job: PriceJob,
    previewSnapshots: PriceJob['snapshots'],
    currency: string,
  ) {
    let snapshots = previewSnapshots;
    if (job.snapshotCount > previewSnapshots.length) {
      setExportingId(job.id);
      setErrorById((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
      try {
        const fullDetail = await onLoadJobDetail(job.id, { all: true });
        if (!fullDetail || fullDetail.snapshots.length === 0) {
          setErrorById((prev) => ({
            ...prev,
            [job.id]: t(
              'Unable to load full snapshot rows for CSV export.',
              'CSV 내보내기용 전체 스냅샷을 불러올 수 없습니다.',
            ),
          }));
          return;
        }
        setDetailsById((prev) => ({ ...prev, [job.id]: fullDetail }));
        snapshots = fullDetail.snapshots;
      } catch (err) {
        setErrorById((prev) => ({
          ...prev,
          [job.id]: t(
            `Unable to export full snapshot CSV: ${(err as Error).message}`,
            `전체 스냅샷 CSV를 내보낼 수 없습니다: ${(err as Error).message}`,
          ),
        }));
        return;
      } finally {
        setExportingId((current) => (current === job.id ? null : current));
      }
    }
    const safeSlug = job.id.replace(/[^a-zA-Z0-9_-]/g, '');
    if (job.kind === 'tags') {
      downloadCsv(
        `inkbevel-snapshot-${safeSlug}.csv`,
        ['Product', 'Variant', 'Previous Tags', 'Applied Tags'],
        snapshots.map((s) => [
          s.productTitle,
          s.variantTitle,
          s.prevTags.join('; '),
          s.newTags.join('; '),
        ]),
      );
      return;
    }
    if (job.kind === 'market_price') {
      downloadCsv(
        `inkbevel-snapshot-${safeSlug}.csv`,
        ['Product', 'Variant', 'Currency', 'Prev Price', 'Applied Price', 'Prev Compare-At', 'Applied Compare-At', 'Prev Mode', 'Applied Mode'],
        snapshots.map((s) => [
          s.productTitle,
          s.variantTitle,
          currency,
          s.prevPrice,
          s.newPrice,
          s.prevCompareAt ?? '',
          s.newCompareAt ?? '',
          s.prevMarketFixed ? 'FIXED' : 'AUTO',
          s.newMarketFixed ? 'FIXED' : 'AUTO',
        ]),
      );
      return;
    }
    downloadCsv(
      `inkbevel-snapshot-${safeSlug}.csv`,
      ['Product', 'Variant', 'Currency', 'Prev Price', 'Applied Price', 'Prev Compare-At', 'Applied Compare-At', 'Prev Cost', 'Applied Cost', 'Guardrail'],
      snapshots.map((s) => [
        s.productTitle,
        s.variantTitle,
        currency,
        s.prevPrice,
        s.newPrice,
        s.prevCompareAt ?? '',
        s.newCompareAt ?? '',
        s.prevCost ?? '',
        s.newCost ?? '',
        s.guardrail ?? '',
      ]),
    );
  }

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
    <Card>
      <BlockStack gap="400">
        <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
          <BlockStack gap="100">
            <Text as="h2" variant="headingMd">
              {t('1-Click Rollback & Job History', '1-클릭 복원 및 작업 이력')}
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              {t(
                'Every price change, flash sale, and tag edit writes a compressed pre-change snapshot',
                '모든 가격 변경, 타임세일, 태그 수정 전 원본 스냅샷이 자동 기록됩니다',
              )}
            </Text>
          </BlockStack>
          <InlineStack gap="200" blockAlign="center" wrap>
            {revertLimit !== null && (
              <Badge tone={revertQuotaExhausted ? 'warning' : 'success'}>
                {t(
                  `Free rollbacks: ${Math.min(monthlyRevertCount, revertLimit)}/${revertLimit} this month`,
                  `무료 복원: 이번 달 ${Math.min(monthlyRevertCount, revertLimit)}/${revertLimit}회`,
                )}
              </Badge>
            )}
            <Badge tone="info">{t(`${jobs.length} jobs`, `총 ${jobs.length}건`)}</Badge>
          </InlineStack>
        </InlineStack>

        <Divider />

        {revertQuotaExhausted && (
          <div className="ink-rollback-lock-banner">
            <Banner
              tone="warning"
              action={{
                content: t('Upgrade to Growth', 'Growth로 업그레이드'),
                onAction: onOpenPlans,
              }}
            >
              <p className="tabular">
                {t(
                  `Monthly free rollback used (${monthlyRevertCount}/${revertLimit}) — Upgrade to Growth ($9.99/mo) for unlimited rollbacks & 30-day retention`,
                  `월간 무료 복원 한도 사용 완료 (${monthlyRevertCount}/${revertLimit}) — Growth ($9.99/월) 업그레이드 시 무제한 복원 및 30일 보관`,
                )}
              </p>
            </Banner>
          </div>
        )}

        {jobs.length === 0 ? (
          <Box padding="600">
            <BlockStack gap="200" inlineAlign="center">
              <Text as="h3" variant="headingSm">
                {t('No jobs applied yet', '아직 실행된 작업이 없습니다')}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                {t(
                  'Apply a bulk price edit, start a flash sale, or edit product tags to create a reversible snapshot.',
                  '대량 가격 수정, 타임세일 시작, 태그 편집을 실행하면 복원 가능한 스냅샷이 생성됩니다.',
                )}
              </Text>
            </BlockStack>
          </Box>
        ) : (
          <BlockStack gap="300">
            {jobs.map((job) => {
              const isOpen = expandedId === job.id;
              const detail = detailsById[job.id];
              const previewSnapshots = detail?.snapshots ?? job.snapshots;
              const isLoading = loadingId === job.id;
              const loadError = errorById[job.id];
              const snapshotAvailable = job.hasSnapshot && (detail ? detail.hasSnapshot : true);
              const currency = job.marketMeta?.currencyCode ?? currencyCode;

              const tableHeadings: string[] =
                job.kind === 'tags'
                  ? [
                      t('Product / Variant', '상품 / 옵션'),
                      t('Previous Tags', '이전 태그'),
                      t('Applied Tags', '적용된 태그'),
                    ]
                  : job.kind === 'market_price'
                    ? [
                        t('Product / Variant', '상품 / 옵션'),
                        t('Prev Price', '이전 가격'),
                        t('Applied Price', '적용 가격'),
                        t('Prev Compare-At', '이전 비교가'),
                        t('Applied Compare-At', '적용 비교가'),
                        t('Mode', '모드'),
                      ]
                    : [
                        t('Product / Variant', '상품 / 옵션'),
                        t('Prev Price', '이전 가격'),
                        t('Applied Price', '적용 가격'),
                        t('Prev Compare-At', '이전 비교가'),
                        t('Applied Compare-At', '적용 비교가'),
                      ];

              const columnContentTypes: Array<'text' | 'numeric'> =
                job.kind === 'tags'
                  ? ['text', 'text', 'text']
                  : job.kind === 'market_price'
                    ? ['text', 'numeric', 'numeric', 'numeric', 'numeric', 'text']
                    : ['text', 'numeric', 'numeric', 'numeric', 'numeric'];

              const visibleRowLimit = visibleRowsById[job.id] ?? SNAPSHOT_PAGE_SIZE;
              const shownSnapshots = previewSnapshots.slice(0, visibleRowLimit);
              const remainingLoadedRows = Math.max(0, previewSnapshots.length - shownSnapshots.length);
              const tableRows: ReactNode[][] = shownSnapshots.map((s) => {
                const productCell = (
                  <BlockStack gap="050">
                    <Text as="span" variant="bodyMd" fontWeight="semibold">
                      {s.productTitle}
                    </Text>
                    <Text as="span" variant="bodySm" tone="subdued">
                      {s.variantTitle}
                    </Text>
                  </BlockStack>
                );

                if (job.kind === 'tags') {
                  return [
                    productCell,
                    <InlineStack gap="100" wrap key="prev">
                      {s.prevTags.length > 0 ? (
                        s.prevTags.map((tag) => <Badge key={tag}>{tag}</Badge>)
                      ) : (
                        <Text as="span" variant="bodySm" tone="subdued">
                          —
                        </Text>
                      )}
                    </InlineStack>,
                    <InlineStack gap="100" wrap key="new">
                      {s.newTags.length > 0 ? (
                        s.newTags.map((tag) => <Badge key={tag}>{tag}</Badge>)
                      ) : (
                        <Text as="span" variant="bodySm" tone="subdued">
                          —
                        </Text>
                      )}
                    </InlineStack>,
                  ];
                }

                const baseCells: ReactNode[] = [
                  productCell,
                  <span className="tabular" key="pp">
                    {formatMoney(s.prevPrice, currency)}
                  </span>,
                  <Text as="span" variant="bodyMd" fontWeight="semibold" numeric key="np">
                    {formatMoney(s.newPrice, currency)}
                  </Text>,
                  <span className="tabular" key="pc">
                    {s.prevCompareAt !== null ? formatMoney(s.prevCompareAt, currency) : '—'}
                  </span>,
                  <span className="tabular" key="nc">
                    {s.newCompareAt !== null ? formatMoney(s.newCompareAt, currency) : '—'}
                  </span>,
                ];

                if (job.kind === 'market_price') {
                  baseCells.push(
                    <Badge tone={s.newMarketFixed ? 'success' : undefined} key="mode">
                      {`${s.prevMarketFixed ? t('Fixed', '고정가') : t('Auto rate', '자동 환율')} → ${s.newMarketFixed ? t('Fixed', '고정가') : t('Auto rate', '자동 환율')}`}
                    </Badge>,
                  );
                }

                return baseCells;
              });

              const revertDisabled = busy || !snapshotAvailable || revertQuotaExhausted;
              const revertTooltip = !snapshotAvailable
                ? t(
                    'Snapshot expired and can no longer be reverted',
                    '스냅샷이 만료되어 복원할 수 없습니다',
                  )
                : revertQuotaExhausted
                  ? t(
                      `Monthly free rollback used (${monthlyRevertCount}/${revertLimit}) — Upgrade to Growth ($9.99/mo) for unlimited rollbacks`,
                      `월간 무료 복원 한도 사용 완료 (${monthlyRevertCount}/${revertLimit}) — Growth($9.99/월) 업그레이드 시 무제한 복원`,
                    )
                  : t('Restore all variants to pre-job values', '모든 옵션을 작업 전 값으로 복원');

              return (
                <Box
                  key={job.id}
                  padding="400"
                  borderWidth="025"
                  borderColor="border"
                  borderRadius="200"
                >
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="start" gap="300" wrap>
                      <BlockStack gap="150">
                        <InlineStack align="start" gap="200" blockAlign="center" wrap>
                          <Text as="h3" variant="headingSm">
                            {job.title}
                          </Text>
                          <Badge>
                            {job.kind === 'flash_sale'
                              ? t('Flash sale', '타임세일')
                              : job.kind === 'tags'
                                ? t('Bulk tags', '대량 태그')
                                : job.kind === 'market_price'
                                  ? t('Market prices', '마켓 가격')
                                  : t('Bulk price', '대량 가격')}
                          </Badge>
                          {job.status === 'applied' ? (
                            <Badge tone="success">{t('Applied', '적용됨')}</Badge>
                          ) : (
                            <Badge>{t('Reverted', '복원됨')}</Badge>
                          )}
                          {!snapshotAvailable && (
                            <Badge tone="warning">
                              {t('Snapshot expired', '스냅샷 만료')}
                            </Badge>
                          )}
                        </InlineStack>

                        <Text as="p" variant="bodySm" tone="subdued">
                          <span className="tabular">
                            {t(`${job.affectedCount} variants`, `${job.affectedCount}개 옵션`)} ·{' '}
                            {job.ruleSummary} · {formatDateTime(job.createdAt, lang)}
                            {job.revertedAt &&
                              ` · ${t('Reverted', '복원됨')} ${formatTime(job.revertedAt, lang)}`}
                          </span>
                        </Text>
                      </BlockStack>

                      <div className="ink-rollback-actions">
                        <ButtonGroup>
                          <Button
                            size="slim"
                            icon={isOpen ? ChevronDownIcon : ChevronRightIcon}
                            disabled={!snapshotAvailable}
                            ariaExpanded={isOpen}
                            onClick={() => handleToggleInspect(job)}
                          >
                            {t(`Inspect (${job.snapshotCount})`, `상세 보기 (${job.snapshotCount})`)}
                          </Button>

                          {job.status === 'applied' && (
                            <Tooltip content={revertTooltip}>
                              <Button
                                size="slim"
                                tone="critical"
                                icon={UndoIcon}
                                disabled={revertDisabled}
                                onClick={() => setPendingRevertJob(job)}
                              >
                                {t('1-Click Revert', '1-클릭 복원')}
                              </Button>
                            </Tooltip>
                          )}
                        </ButtonGroup>
                      </div>
                    </InlineStack>

                    <Collapsible
                      open={isOpen && snapshotAvailable}
                      id={`snapshot-detail-${job.id}`}
                      transition={{ duration: '150ms', timingFunction: 'ease-in-out' }}
                    >
                      <Box paddingBlockStart="200">
                        {isLoading ? (
                          <InlineStack gap="200" blockAlign="center">
                            <Spinner size="small" />
                            <Text as="span" variant="bodySm" tone="subdued">
                              {t('Loading snapshot preview…', '스냅샷 미리보기를 불러오는 중…')}
                            </Text>
                          </InlineStack>
                        ) : loadError ? (
                          <Banner
                            tone="critical"
                            action={{
                              content: t('Retry', '다시 시도'),
                              onAction: () => void loadDetail(job),
                            }}
                          >
                            <p>{loadError}</p>
                          </Banner>
                        ) : previewSnapshots.length > 0 ? (
                          <BlockStack gap="200">
                            <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                              <Text as="p" variant="bodySm" tone="subdued">
                                <span className="tabular">
                                  {t(
                                    `Showing ${shownSnapshots.length} of ${job.snapshotCount.toLocaleString(intlLocale)} variants`,
                                    `총 ${job.snapshotCount.toLocaleString(intlLocale)}개 중 ${shownSnapshots.length}개 옵션 표시`,
                                  )}
                                  {job.snapshotCount > previewSnapshots.length
                                    ? t(
                                        ` (${previewSnapshots.length} loaded in preview; 1-Click Revert restores all ${job.snapshotCount.toLocaleString(intlLocale)})`,
                                        ` (미리보기 ${previewSnapshots.length}건 로드됨 · 1-클릭 복원은 전체 ${job.snapshotCount.toLocaleString(intlLocale)}건 복원)`,
                                      )
                                    : ''}
                                </span>
                              </Text>
                              <Button
                                size="micro"
                                loading={exportingId === job.id}
                                onClick={() => void handleExportSnapshotCsv(job, previewSnapshots, currency)}
                              >
                                {t('Export CSV', 'CSV 내보내기')}
                              </Button>
                            </InlineStack>
                            <Box
                              borderWidth="025"
                              borderColor="border"
                              borderRadius="200"
                              overflowX="clip"
                            >
                              <DataTable
                                columnContentTypes={columnContentTypes}
                                headings={tableHeadings}
                                rows={tableRows}
                                verticalAlign="middle"
                              />
                            </Box>
                            {remainingLoadedRows > 0 && (
                              <InlineStack align="end">
                                <Button
                                  size="slim"
                                  onClick={() =>
                                    setVisibleRowsById((prev) => ({
                                      ...prev,
                                      [job.id]: visibleRowLimit + SNAPSHOT_PAGE_SIZE,
                                    }))
                                  }
                                >
                                  {t(
                                    `Show more (+${Math.min(SNAPSHOT_PAGE_SIZE, remainingLoadedRows)})`,
                                    `더 보기 (+${Math.min(SNAPSHOT_PAGE_SIZE, remainingLoadedRows)})`,
                                  )}
                                </Button>
                              </InlineStack>
                            )}
                          </BlockStack>
                        ) : (
                          <Text as="p" variant="bodySm" tone="subdued">
                            {t('No snapshot rows available.', '스냅샷 행 데이터가 없습니다.')}
                          </Text>
                        )}
                      </Box>
                    </Collapsible>
                  </BlockStack>
                </Box>
              );
            })}
          </BlockStack>
        )}
      </BlockStack>

      <ConfirmModal
        open={pendingRevertJob !== null}
        title={t('Confirm 1-Click Rollback', '1-클릭 복원 확인')}
        confirmLabel={t('Revert to pre-job snapshot', '작업 전 스냅샷으로 복원')}
        destructive
        loading={busy}
        warningText={t(
          'This will overwrite current Shopify prices or tags for all variants in this job with their pre-job snapshot values.',
          '이 작업에 포함된 모든 옵션의 현재 Shopify 가격 또는 태그를 작업 전 스냅샷 값으로 덮어씁니다.',
        )}
        summaryLines={
          pendingRevertJob
            ? [
                `${t('Job', '작업')}: ${pendingRevertJob.title}`,
                `${t('Affected variants', '복원 대상 옵션')}: ${pendingRevertJob.affectedCount.toLocaleString(intlLocale)}`,
                `${t('Rule', '규칙')}: ${pendingRevertJob.ruleSummary}`,
                `${t('Applied at', '적용 시각')}: ${formatDateTime(pendingRevertJob.createdAt, lang)}`,
              ]
            : []
        }
        onCancel={() => setPendingRevertJob(null)}
        onConfirm={async () => {
          if (!pendingRevertJob) return;
          const id = pendingRevertJob.id;
          setPendingRevertJob(null);
          await onRevert(id);
        }}
      />
    </Card>
  );
}
