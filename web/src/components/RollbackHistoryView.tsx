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
          <Badge tone="info">{t(`${jobs.length} jobs`, `총 ${jobs.length}건`)}</Badge>
        </InlineStack>

        <Divider />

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

              const tableRows: ReactNode[][] = previewSnapshots.slice(0, 25).map((s) => {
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

              const revertTooltip = snapshotAvailable
                ? t('Restore all variants to pre-job values', '모든 옵션을 작업 전 값으로 복원')
                : t(
                    'Snapshot expired and can no longer be reverted',
                    '스냅샷이 만료되어 복원할 수 없습니다',
                  );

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
                              disabled={busy || !snapshotAvailable}
                              onClick={() => void onRevert(job.id)}
                            >
                              {t('1-Click Revert', '1-클릭 복원')}
                            </Button>
                          </Tooltip>
                        )}
                      </ButtonGroup>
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
                            {job.snapshotCount > previewSnapshots.length && (
                              <Text as="p" variant="bodySm" tone="subdued">
                                <span className="tabular">
                                  {t(
                                    `Showing first ${previewSnapshots.length} of ${job.snapshotCount.toLocaleString(intlLocale)} variants (1-Click Revert restores all ${job.snapshotCount.toLocaleString(intlLocale)}).`,
                                    `총 ${job.snapshotCount.toLocaleString(intlLocale)}개 중 처음 ${previewSnapshots.length}개 옵션만 표시됩니다 (1-클릭 복원은 전체 ${job.snapshotCount.toLocaleString(intlLocale)}개를 복원합니다).`,
                                  )}
                                </span>
                              </Text>
                            )}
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
    </Card>
  );
}
