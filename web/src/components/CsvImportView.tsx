import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '../lib/i18n';
import { downloadCsv, formatMoney, isZeroDecimalCurrency } from '../lib/priceEngine';
import { previewCsvImport } from '../lib/storeClient';
import type {
  CsvGuardrailOptions,
  CsvPreviewResult,
  MarginFloorMode,
  PlanLimits,
  ProductVariant,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import {
  PolarisBanner,
  PolarisNumberField,
  PolarisTextField,
  ProductThumb,
} from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  currencyCode: string;
  limits: PlanLimits;
  monthlyVariantCount: number;
  busy: boolean;
  onApply: (params: {
    title: string;
    csv: string;
    guardrail: CsvGuardrailOptions;
  }) => Promise<void>;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

export function CsvImportView({
  variants,
  currencyCode,
  limits,
  monthlyVariantCount,
  busy,
  onApply,
  onOpenPlans,
}: Props) {
  const { intlLocale, t } = useLocale();
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState<string>('');
  const [csvText, setCsvText] = useState<string>('');
  const [jobTitle, setJobTitle] = useState<string>('');
  const [marginFloorInput, setMarginFloorInput] = useState<string>('');
  const [marginFloorMode, setMarginFloorMode] = useState<MarginFloorMode>('clamp');
  const [showNetCosts, setShowNetCosts] = useState(false);
  const [paymentFeePct, setPaymentFeePct] = useState<string>('');
  const [paymentFeeFixed, setPaymentFeeFixed] = useState<string>('');
  const [shippingCost, setShippingCost] = useState<string>('');

  const [preview, setPreview] = useState<CsvPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [resultTab, setResultTab] = useState<'matched' | 'unmatched'>('matched');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [unmatchedVisibleCount, setUnmatchedVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const guardrail = useMemo<CsvGuardrailOptions>(() => {
    const floorNum = Number(marginFloorInput);
    const feePctNum = Number(paymentFeePct);
    const feeFixedNum = Number(paymentFeeFixed);
    const shipNum = Number(shippingCost);
    return {
      marginFloorPct:
        marginFloorInput.trim() !== '' && Number.isFinite(floorNum) && floorNum > 0
          ? floorNum
          : null,
      marginFloorMode,
      paymentFeePct:
        paymentFeePct.trim() !== '' && Number.isFinite(feePctNum) && feePctNum > 0
          ? feePctNum
          : 0,
      paymentFeeFixed:
        paymentFeeFixed.trim() !== '' && Number.isFinite(feeFixedNum) && feeFixedNum > 0
          ? feeFixedNum
          : 0,
      shippingCost:
        shippingCost.trim() !== '' && Number.isFinite(shipNum) && shipNum > 0 ? shipNum : 0,
    };
  }, [marginFloorInput, marginFloorMode, paymentFeePct, paymentFeeFixed, shippingCost]);

  const variantImageMap = useMemo(() => {
    const byId = new Map<string, string | null>();
    for (const v of variants) byId.set(v.id, v.imageUrl ?? null);
    return byId;
  }, [variants]);

  useEffect(() => {
    if (!csvText.trim()) {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setPreviewLoading(true);
      setPreviewError(null);
      void previewCsvImport({ csv: csvText, guardrail })
        .then((res) => {
          if (cancelled) return;
          setPreview(res);
          setVisibleCount(PREVIEW_PAGE_SIZE);
          setUnmatchedVisibleCount(PREVIEW_PAGE_SIZE);
          if (res.matchedCount === 0 && res.unmatchedCount > 0) {
            setResultTab('unmatched');
          }
        })
        .catch((err: Error) => {
          if (cancelled) return;
          setPreview(null);
          setPreviewError(err.message);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [csvText, guardrail, variants]);

  function handleFileChange(file: File | null) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setPreviewError(
        t('CSV file exceeds the 4 MB limit.', 'CSV 파일 크기가 최대 4 MB를 초과했습니다.'),
      );
      return;
    }
    setFileName(file.name);
    if (!jobTitle.trim()) {
      setJobTitle(`CSV Import: ${file.name.replace(/\.csv$/i, '')}`);
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setCsvText(content);
      setResultTab('matched');
    };
    reader.onerror = () => {
      setPreviewError(t('Failed to read selected CSV file.', '선택한 CSV 파일을 읽을 수 없습니다.'));
    };
    reader.readAsText(file);
  }

  function handleDownloadSampleCsv() {
    const sampleVariants = variants.slice(0, 6);
    const headers = [
      'Variant ID',
      'SKU',
      'Handle',
      'Option1 Value',
      'Title',
      'Status',
      'Price',
      'Compare At Price',
      'Cost per item',
      'Tags',
    ];
    const rows = sampleVariants.map((v) => {
      const samplePrice = Number((v.price * 0.9).toFixed(2));
      return [
        v.id,
        v.sku,
        v.handle ?? v.productTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        v.variantTitle,
        v.productTitle,
        v.status ?? 'ACTIVE',
        samplePrice,
        v.price,
        v.unitCost ?? '',
        v.tags.join(', '),
      ];
    });
    downloadCsv('inkbevel-csv-import-template.csv', headers, rows);
  }

  function handleLoadSampleIntoPreview() {
    const sampleVariants = variants.slice(0, 6);
    if (sampleVariants.length === 0) return;
    const headers = [
      'Variant ID',
      'SKU',
      'Handle',
      'Option1 Value',
      'Price',
      'Compare At Price',
      'Tags',
    ];
    const esc = (val: string | number | null | undefined) => {
      const s = val === null || val === undefined ? '' : String(val);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      headers.join(','),
      ...sampleVariants.map((v, idx) =>
        [
          v.id,
          v.sku,
          v.handle ?? '',
          v.variantTitle,
          idx === 0 && v.unitCost ? Number((v.unitCost * 1.1).toFixed(2)) : Number((v.price * 0.88).toFixed(2)),
          v.price,
          [...v.tags, 'csv-promo'].join(', '),
        ]
          .map(esc)
          .join(','),
      ),
    ];
    setFileName('sample-catalog-update.csv');
    setJobTitle('Sample CSV Price & Tag Import');
    if (!marginFloorInput) setMarginFloorInput('25');
    setCsvText(lines.join('\r\n'));
    setResultTab('matched');
  }

  function handleClearCsv() {
    setFileName('');
    setCsvText('');
    setJobTitle('');
    setPreview(null);
    setPreviewError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const changedCount = preview?.changedCount ?? 0;
  const touchesCost = Boolean(
    preview?.matched.some((m) => m.changed && m.snapshot.newCost !== m.snapshot.prevCost),
  );
  const costLocked = touchesCost && !limits.allowCostEditor;
  const exceedsJobCap = limits.maxVariantsPerJob > 0 && changedCount > limits.maxVariantsPerJob;
  const exceedsMonthlyCap =
    limits.monthlyVariantLimit !== null && monthlyVariantCount >= limits.monthlyVariantLimit;

  const visibleMatched = preview ? preview.matched.slice(0, visibleCount) : [];
  const remainingMatched = preview ? Math.max(0, preview.matched.length - visibleMatched.length) : 0;
  const visibleUnmatched = preview ? preview.unmatched.slice(0, unmatchedVisibleCount) : [];
  const remainingUnmatched = preview
    ? Math.max(0, preview.unmatched.length - visibleUnmatched.length)
    : 0;

  return (
    <div className="ink-split">
      <div className="ink-split-panel">
        <s-section accessibilityLabel={t('CSV import controls', 'CSV 가져오기 설정')}>
          <div className="form-stack">
            <div className="table-toolbar-row">
              <s-heading>{t('CSV Bulk Import', 'CSV 대량 가져오기')}</s-heading>
              <s-button
                variant="secondary"
                icon="export"
                onClick={handleDownloadSampleCsv}
              >
                {t('Template CSV', '샘플 CSV')}
              </s-button>
            </div>

            <s-paragraph color="subdued">
              {t(
                'Match variants by Variant ID, SKU, or Handle + Option values. Update Price, Compare At Price, Cost, Tags, Title, or Status with 1-Click Rollback.',
                'Variant ID, SKU 또는 Handle + 옵션 값으로 매칭해 가격, 비교가, 원가, 태그, 제목, 상태를 일괄 수정하고 1-클릭 복원을 기록합니다.',
              )}
            </s-paragraph>

            <div className="csv-upload-box">
              <input
                ref={fileInputRef}
                id="csv-file-input"
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
              />
              <s-stack direction="block" gap="small-200">
                <s-button
                  variant="secondary"
                  inlineSize="fill"
                  icon="upload"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {fileName
                    ? t('Replace CSV file', '다른 CSV 파일 선택')
                    : t('Upload CSV file', 'CSV 파일 업로드')}
                </s-button>

                {!csvText && variants.length > 0 && (
                  <s-button
                    variant="tertiary"
                    inlineSize="fill"
                    onClick={handleLoadSampleIntoPreview}
                  >
                    {t('Load sample CSV from catalog', '카탈로그 샘플 CSV 바로 불러오기')}
                  </s-button>
                )}

                {fileName && (
                  <div className="table-toolbar-row">
                    <s-text color="subdued">{fileName}</s-text>
                    <s-button variant="tertiary" onClick={handleClearCsv}>
                      {t('Clear', '비우기')}
                    </s-button>
                  </div>
                )}
              </s-stack>
            </div>

            <PolarisTextField
              id="csv-job-title"
              label={t('Job title', '작업 이름')}
              placeholder={t('CSV Bulk Import', 'CSV 대량 가져오기')}
              value={jobTitle}
              onChange={setJobTitle}
            />

            <s-divider />

            <s-heading>{t('Net-Margin Guardrail (optional)', '순마진 가드레일 (선택)')}</s-heading>

            <div className="form-grid-2">
              <PolarisNumberField
                id="csv-margin-floor"
                label={t('Min margin %', '최소 마진율 %')}
                min={0}
                max={98}
                placeholder="25"
                suffix="%"
                value={marginFloorInput}
                onChange={setMarginFloorInput}
              />

              <SearchableSelect
                id="csv-margin-mode"
                label={t('If below floor', '하한 미달 시')}
                value={marginFloorMode}
                options={[
                  { value: 'clamp', label: t('Clamp to floor', '하한가로 보정') },
                  { value: 'skip', label: t('Keep old price', '기존 가격 유지') },
                ]}
                onChange={(val) => setMarginFloorMode(val as MarginFloorMode)}
              />
            </div>

            <s-button
              variant="tertiary"
              icon={showNetCosts ? 'chevron-down' : 'chevron-right'}
              onClick={() => setShowNetCosts((prev) => !prev)}
            >
              {t('Payment fees & shipping assumptions', '결제 수수료·배송비 가정')}
            </s-button>

            {showNetCosts && (
              <div className="form-grid-3">
                <PolarisNumberField
                  id="csv-fee-pct"
                  label={t('Fee %', '수수료 %')}
                  min={0}
                  max={95}
                  step={0.1}
                  placeholder="2.9"
                  value={paymentFeePct}
                  onChange={setPaymentFeePct}
                />
                <PolarisNumberField
                  id="csv-fee-fixed"
                  label={t('Fixed fee', '고정 수수료')}
                  min={0}
                  step={amountStep}
                  placeholder={isZeroDecimal ? '0' : '0.30'}
                  value={paymentFeeFixed}
                  onChange={setPaymentFeeFixed}
                />
                <PolarisNumberField
                  id="csv-ship"
                  label={t('Shipping', '배송비')}
                  min={0}
                  step={amountStep}
                  placeholder={isZeroDecimal ? '0' : '5.00'}
                  value={shippingCost}
                  onChange={setShippingCost}
                />
              </div>
            )}

            {(exceedsJobCap || exceedsMonthlyCap || costLocked) && (
              <PolarisBanner
                tone="warning"
                action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
              >
                <s-paragraph>
                  {costLocked
                    ? t(
                        'Editing Cost per item via CSV requires Inkbevel Bulk Editor Scale.',
                        'CSV로 품목당 원가를 수정하려면 Inkbevel Bulk Editor Scale 플랜이 필요합니다.',
                      )
                    : exceedsJobCap
                      ? t(
                          `Your ${limits.name} plan allows up to ${limits.maxVariantsPerJob.toLocaleString(intlLocale)} variants per job (${changedCount.toLocaleString(intlLocale)} changed rows).`,
                          `현재 ${limits.name} 플랜은 작업당 최대 ${limits.maxVariantsPerJob.toLocaleString(intlLocale)}개 옵션까지 적용할 수 있습니다 (변경 ${changedCount.toLocaleString(intlLocale)}건).`,
                        )
                      : t(
                          `Monthly edit limit reached (${monthlyVariantCount}/${limits.monthlyVariantLimit}). Upgrade for unlimited monthly edits.`,
                          `월간 수정 한도에 도달했습니다 (${monthlyVariantCount}/${limits.monthlyVariantLimit}). 업그레이드하여 무제한으로 수정하세요.`,
                        )}
                </s-paragraph>
              </PolarisBanner>
            )}

            <s-button
              variant="primary"
              inlineSize="fill"
              icon="check"
              loading={busy || undefined}
              disabled={
                (busy ||
                  previewLoading ||
                  !preview ||
                  changedCount === 0 ||
                  exceedsJobCap ||
                  exceedsMonthlyCap ||
                  costLocked) ||
                undefined
              }
              onClick={() => setConfirmOpen(true)}
            >
              {t(
                `Apply ${changedCount.toLocaleString(intlLocale)} changes`,
                `${changedCount.toLocaleString(intlLocale)}건 변경 적용`,
              )}
            </s-button>
          </div>
        </s-section>
      </div>

      <div className="ink-split-main">
        <s-section
          padding="none"
          accessibilityLabel={t('CSV live diff preview', 'CSV 실시간 변경 미리보기')}
        >
          {previewLoading ? (
            <s-box padding="large">
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-spinner
                  size="base"
                  accessibilityLabel={t('Parsing CSV preview', 'CSV 미리보기 분석 중')}
                />
                <s-text color="subdued">
                  {t('Matching CSV rows against catalog…', 'CSV 행을 카탈로그와 매칭하는 중…')}
                </s-text>
              </s-stack>
            </s-box>
          ) : previewError ? (
            <s-box padding="base">
              <PolarisBanner tone="critical">
                <s-paragraph>{previewError}</s-paragraph>
              </PolarisBanner>
            </s-box>
          ) : !preview ? (
            <s-box padding="large">
              <s-stack direction="block" gap="small-200" alignItems="center">
                <s-heading>
                  {t('Upload a CSV file to preview exact changes', 'CSV 파일을 업로드해 변경 내역을 미리 확인하세요')}
                </s-heading>
                <s-paragraph color="subdued">
                  {t(
                    'Download the pre-filled Template CSV to inspect supported columns, or load a sample directly from your catalog.',
                    '지원 컬럼이 채워진 샘플 CSV를 다운로드하거나 카탈로그 샘플을 바로 불러와 테스트할 수 있습니다.',
                  )}
                </s-paragraph>
              </s-stack>
            </s-box>
          ) : (
            <>
              <div className="table-meta-bar">
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-badge tone="success">
                    {t(
                      `${preview.matchedCount.toLocaleString(intlLocale)} matched (${preview.changedCount.toLocaleString(intlLocale)} changed)`,
                      `매칭 ${preview.matchedCount.toLocaleString(intlLocale)}건 (변경 ${preview.changedCount.toLocaleString(intlLocale)}건)`,
                    )}
                  </s-badge>
                  <s-badge tone={preview.unmatchedCount > 0 ? 'warning' : 'neutral'}>
                    {t(
                      `${preview.unmatchedCount.toLocaleString(intlLocale)} unmatched`,
                      `미매칭 ${preview.unmatchedCount.toLocaleString(intlLocale)}건`,
                    )}
                  </s-badge>
                  {preview.clampedCount > 0 && (
                    <s-badge tone="info">
                      {t(
                        `${preview.clampedCount.toLocaleString(intlLocale)} clamped`,
                        `하한 보정 ${preview.clampedCount.toLocaleString(intlLocale)}건`,
                      )}
                    </s-badge>
                  )}
                  {preview.skippedCount > 0 && (
                    <s-badge tone="caution">
                      {t(
                        `${preview.skippedCount.toLocaleString(intlLocale)} skipped`,
                        `하한 건너뜀 ${preview.skippedCount.toLocaleString(intlLocale)}건`,
                      )}
                    </s-badge>
                  )}
                </s-stack>

                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-press-button
                    variant="secondary"
                    pressed={resultTab === 'matched' || undefined}
                    onClick={() => setResultTab('matched')}
                  >
                    {t(`Matched (${preview.matchedCount})`, `매칭됨 (${preview.matchedCount})`)}
                  </s-press-button>
                  <s-press-button
                    variant="secondary"
                    pressed={resultTab === 'unmatched' || undefined}
                    onClick={() => setResultTab('unmatched')}
                  >
                    {t(`Unmatched (${preview.unmatchedCount})`, `미매칭 (${preview.unmatchedCount})`)}
                  </s-press-button>
                </s-stack>
              </div>

              {resultTab === 'unmatched' ? (
                preview.unmatched.length === 0 ? (
                  <s-box padding="large">
                    <s-paragraph color="subdued">
                      {t('Every row in your CSV matched a catalog variant cleanly.', 'CSV의 모든 행이 카탈로그 옵션과 정상 매칭되었습니다.')}
                    </s-paragraph>
                  </s-box>
                ) : (
                  <>
                    <s-table variant="auto">
                      <s-table-header-row>
                        <s-table-header>{t('Row', '행')}</s-table-header>
                        <s-table-header listSlot="primary">{t('Identifier', '식별자')}</s-table-header>
                        <s-table-header>{t('Reason', '사유')}</s-table-header>
                      </s-table-header-row>
                      <s-table-body>
                        {visibleUnmatched.map((row) => (
                          <s-table-row key={`${row.rowNumber}:${row.identifier}`}>
                            <s-table-cell>
                              <s-text fontVariantNumeric="tabular-nums">#{row.rowNumber}</s-text>
                            </s-table-cell>
                            <s-table-cell>
                              <s-text type="strong">{row.identifier}</s-text>
                            </s-table-cell>
                            <s-table-cell>
                              <s-text tone="critical">{row.reason}</s-text>
                            </s-table-cell>
                          </s-table-row>
                        ))}
                      </s-table-body>
                    </s-table>

                    {preview.unmatched.length > PREVIEW_PAGE_SIZE && (
                      <div className="table-footer-bar">
                        <s-text color="subdued" fontVariantNumeric="tabular-nums">
                          {t(
                            `Showing ${visibleUnmatched.length} of ${preview.unmatched.length} loaded rows`,
                            `로드된 ${preview.unmatched.length}개 중 ${visibleUnmatched.length}개 표시`,
                          )}
                        </s-text>
                        {remainingUnmatched > 0 && (
                          <s-button
                            variant="secondary"
                            onClick={() => setUnmatchedVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                          >
                            {t(
                              `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingUnmatched)})`,
                              `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingUnmatched)})`,
                            )}
                          </s-button>
                        )}
                      </div>
                    )}
                  </>
                )
              ) : (
                <>
                  <s-table variant="auto">
                    <s-table-header-row>
                      <s-table-header listSlot="primary">{t('Product / Variant', '상품 / 옵션')}</s-table-header>
                      <s-table-header>{t('Price', '가격')}</s-table-header>
                      <s-table-header>{t('Compare-At', '비교가')}</s-table-header>
                      <s-table-header>{t('Other Fields', '기타 변경')}</s-table-header>
                      <s-table-header>{t('Guardrail', '가드레일')}</s-table-header>
                    </s-table-header-row>
                    <s-table-body>
                      {visibleMatched.map((row) => {
                        const s = row.snapshot;
                        const curr = preview.currencyCode || currencyCode;
                        const priceChanged = s.newPrice !== s.prevPrice;
                        const compareChanged = s.newCompareAt !== s.prevCompareAt;
                        const costChanged = s.newCost !== s.prevCost;
                        const titleChanged = s.newTitle !== undefined && s.newTitle !== s.prevTitle;
                        const statusChanged = s.newStatus !== undefined && s.newStatus !== s.prevStatus;
                        const tagsChanged = s.newTags.join('|') !== s.prevTags.join('|');
                        return (
                          <s-table-row key={`${row.rowNumber}:${s.variantId}`}>
                            <s-table-cell>
                              <div className="product-cell">
                                <ProductThumb
                                  src={variantImageMap.get(s.variantId)}
                                  alt={s.productTitle}
                                />
                                <div className="product-cell-text">
                                  <s-text type="strong">{s.productTitle}</s-text>
                                  <s-text color="subdued">
                                    {s.variantTitle}
                                    {row.sku ? ` · ${row.sku}` : ''}
                                  </s-text>
                                </div>
                              </div>
                            </s-table-cell>

                            <s-table-cell>
                              {priceChanged ? (
                                <s-text fontVariantNumeric="tabular-nums">
                                  <span className="strike">{formatMoney(s.prevPrice, curr)}</span> →{' '}
                                  <strong>{formatMoney(s.newPrice, curr)}</strong>
                                </s-text>
                              ) : (
                                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                  {formatMoney(s.prevPrice, curr)}
                                </s-text>
                              )}
                            </s-table-cell>

                            <s-table-cell>
                              {compareChanged ? (
                                <s-text fontVariantNumeric="tabular-nums">
                                  <span className="strike">
                                    {s.prevCompareAt !== null ? formatMoney(s.prevCompareAt, curr) : '—'}
                                  </span>{' '}
                                  →{' '}
                                  <strong>
                                    {s.newCompareAt !== null ? formatMoney(s.newCompareAt, curr) : '—'}
                                  </strong>
                                </s-text>
                              ) : (
                                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                  {s.prevCompareAt !== null ? formatMoney(s.prevCompareAt, curr) : '—'}
                                </s-text>
                              )}
                            </s-table-cell>

                            <s-table-cell>
                              <s-stack direction="block" gap="small-300">
                                {costChanged && (
                                  <s-text fontVariantNumeric="tabular-nums">
                                    {t('Cost', '원가')}:{' '}
                                    {s.prevCost !== null ? formatMoney(s.prevCost, curr) : '—'} →{' '}
                                    <strong>{s.newCost !== null ? formatMoney(s.newCost, curr) : '—'}</strong>
                                  </s-text>
                                )}
                                {titleChanged && (
                                  <s-text>
                                    {t('Title', '제목')}: <strong>{s.newTitle}</strong>
                                  </s-text>
                                )}
                                {statusChanged && (
                                  <s-text>
                                    {t('Status', '상태')}: {s.prevStatus} → <strong>{s.newStatus}</strong>
                                  </s-text>
                                )}
                                {tagsChanged && (
                                  <s-text>
                                    {t('Tags', '태그')}: <strong>{s.newTags.join(', ') || '—'}</strong>
                                  </s-text>
                                )}
                                {!costChanged && !titleChanged && !statusChanged && !tagsChanged && (
                                  <s-text color="subdued">
                                    {row.changed ? '—' : t('No change', '변경 없음')}
                                  </s-text>
                                )}
                              </s-stack>
                            </s-table-cell>

                            <s-table-cell>
                              {s.guardrail === 'clamped' ? (
                                <s-badge tone="info">{t('Clamped', '하한 보정')}</s-badge>
                              ) : s.guardrail === 'skipped' ? (
                                <s-badge tone="warning">{t('Skipped', '건너뜀')}</s-badge>
                              ) : row.compareAtCleared ? (
                                <s-badge tone="caution">{t('Compare-at cleared', '비교가 정리')}</s-badge>
                              ) : (
                                <s-badge tone={row.changed ? 'success' : 'neutral'}>
                                  {row.changed ? t('Ready', '준비됨') : t('Unchanged', '동일')}
                                </s-badge>
                              )}
                            </s-table-cell>
                          </s-table-row>
                        );
                      })}
                    </s-table-body>
                  </s-table>

                  {remainingMatched > 0 && (
                    <div className="table-footer-bar">
                      <s-text color="subdued" fontVariantNumeric="tabular-nums">
                        {t(
                          `Showing ${visibleMatched.length} of ${preview.matched.length} matched rows`,
                          `매칭된 ${preview.matched.length}건 중 ${visibleMatched.length}건 표시`,
                        )}
                      </s-text>
                      <s-button
                        variant="secondary"
                        onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                      >
                        {t(
                          `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingMatched)})`,
                          `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingMatched)})`,
                        )}
                      </s-button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </s-section>
      </div>

      <ConfirmModal
        id="csv-import-confirm-modal"
        open={confirmOpen}
        title={t('Confirm CSV Bulk Import', 'CSV 대량 가져오기 확인')}
        confirmLabel={t(
          `Apply ${changedCount.toLocaleString(intlLocale)} changes`,
          `${changedCount.toLocaleString(intlLocale)}건 변경 적용`,
        )}
        loading={busy}
        summaryLines={[
          `${t('Matched changes', '적용 대상')}: ${changedCount.toLocaleString(intlLocale)} ${t('variants', '옵션')}`,
          preview && preview.unmatchedCount > 0
            ? t(
                `${preview.unmatchedCount} unmatched row(s) will be ignored.`,
                `미매칭 ${preview.unmatchedCount}개 행은 건너뜁니다.`,
              )
            : t('All CSV rows matched cleanly.', '모든 CSV 행이 정상 매칭되었습니다.'),
          t(
            'A full pre-change snapshot will be recorded automatically for 1-Click Rollback.',
            '모든 수정 필드의 변경 전 스냅샷이 1-클릭 복원용으로 자동 저장됩니다.',
          ),
        ]}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async () => {
          setConfirmOpen(false);
          await onApply({
            title: jobTitle.trim() || `CSV Import (${changedCount} variants)`,
            csv: csvText,
            guardrail,
          });
        }}
      />
    </div>
  );
}
