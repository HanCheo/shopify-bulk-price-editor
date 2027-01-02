import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatDateTime,
  parseLocalDatetime,
  toDatetimeLocalInputValue,
  useLocale,
} from '../lib/i18n';
import { formatMoney, isZeroDecimalCurrency } from '../lib/priceEngine';
import {
  ApiError,
  buildDiscountShareUrl,
  simulateDiscountDraft,
  type WorkspaceSnapshot,
} from '../lib/storeClient';
import type {
  AutoDiscount,
  DiscountDeliveryMethod,
  DiscountDraftInput,
  DiscountScope,
  DiscountSimulationResult,
  DiscountStudioType,
  PlanKey,
  PlanLimits,
  ProductVariant,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisSearchField,
  PolarisTextField,
} from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  shop: string;
  workspace: WorkspaceSnapshot;
  variants: ProductVariant[];
  discounts: AutoDiscount[];
  currencyCode: string;
  plan: PlanKey;
  limits: PlanLimits;
  mode: 'live' | 'sandbox';
  busy: boolean;
  onCreateDiscount: (
    draft: DiscountDraftInput,
  ) => Promise<{ discount: AutoDiscount; shareUrl: string | null } | null>;
  onAction: (
    id: string,
    action: 'activate' | 'deactivate' | 'delete',
    method?: DiscountDeliveryMethod,
  ) => Promise<void>;
  onOpenPlans: () => void;
}

interface ProductOption {
  productId: string;
  productTitle: string;
  vendor: string;
}

interface CollectionOption {
  name: string;
  productCount: number;
}

type StatusFilter = 'all' | 'active' | 'scheduled' | 'inactive';

const MAX_DISCOUNT_PRODUCTS = 250;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRandomCode(type: DiscountStudioType): string {
  const prefix = type === 'bxgy' ? 'BUNDLE' : 'SAVE';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return `${prefix}-${suffix}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for restricted embedded iframes.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function AutoDiscountsView({
  shop,
  workspace,
  variants,
  discounts,
  currencyCode,
  plan,
  limits,
  mode,
  busy,
  onCreateDiscount,
  onAction,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;

  const [discountType, setDiscountType] = useState<DiscountStudioType>('code');
  const [bxgyMethod, setBxgyMethod] = useState<DiscountDeliveryMethod>('code');
  const [title, setTitle] = useState(() =>
    mode === 'sandbox' ? t('Weekend Safe Promo 25% Off', '주말 안전 프로모션 25% 할인') : '',
  );
  const [code, setCode] = useState(() => (mode === 'sandbox' ? 'WEEKEND25' : ''));
  const [valueType, setValueType] = useState<'percentage' | 'amount'>('percentage');
  const [value, setValue] = useState(mode === 'sandbox' ? 25 : 15);
  const [buyQuantity, setBuyQuantity] = useState(2);
  const [getQuantity, setGetQuantity] = useState(1);
  const [getDiscountPct, setGetDiscountPct] = useState(100);

  const [scope, setScope] = useState<DiscountScope>('all');
  const [productQuery, setProductQuery] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [selectedCollections, setSelectedCollections] = useState<Set<string>>(new Set());
  const [startsAt, setStartsAt] = useState(() => toDatetimeLocalInputValue(new Date()));
  const [endsAt, setEndsAt] = useState('');
  const [combinesWith, setCombinesWith] = useState({
    productDiscounts: false,
    orderDiscounts: true,
    shippingDiscounts: true,
  });
  const [blockIfLoss, setBlockIfLoss] = useState(true);

  const [showAssumptions, setShowAssumptions] = useState(false);
  const [feePct, setFeePct] = useState('2.9');
  const [fixedFee, setFixedFee] = useState(isZeroDecimal ? '0' : '0.30');
  const [shippingCost, setShippingCost] = useState('0');

  const [simulation, setSimulation] = useState<DiscountSimulationResult | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [permissionNotice, setPermissionNotice] = useState(false);
  const [createdBanner, setCreatedBanner] = useState<{
    title: string;
    code: string;
    shareUrl: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [pendingDelete, setPendingDelete] = useState<AutoDiscount | null>(null);

  const simReqRef = useRef(0);

  const resolvedMethod: DiscountDeliveryMethod =
    discountType === 'code'
      ? 'code'
      : discountType === 'automatic'
        ? 'automatic'
        : bxgyMethod;
  const usesCode = resolvedMethod === 'code';

  const productOptions = useMemo<ProductOption[]>(() => {
    const seen = new Map<string, ProductOption>();
    for (const v of variants) {
      if (!seen.has(v.productId)) {
        seen.set(v.productId, {
          productId: v.productId,
          productTitle: v.productTitle,
          vendor: v.vendor,
        });
      }
    }
    return Array.from(seen.values()).sort((a, b) =>
      a.productTitle.localeCompare(b.productTitle),
    );
  }, [variants]);

  const collectionOptions = useMemo<CollectionOption[]>(() => {
    const byName = new Map<string, Set<string>>();
    for (const v of variants) {
      for (const col of v.collections) {
        const clean = col.trim();
        if (!clean) continue;
        let set = byName.get(clean);
        if (!set) {
          set = new Set<string>();
          byName.set(clean, set);
        }
        set.add(v.productId);
      }
    }
    return Array.from(byName.entries())
      .map(([name, set]) => ({ name, productCount: set.size }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [variants]);

  const visibleProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return productOptions;
    return productOptions.filter(
      (p) => p.productTitle.toLowerCase().includes(q) || p.vendor.toLowerCase().includes(q),
    );
  }, [productOptions, productQuery]);

  function toggleProduct(productId: string) {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else if (next.size < MAX_DISCOUNT_PRODUCTS) {
        next.add(productId);
      }
      return next;
    });
  }

  function toggleCollection(name: string) {
    setSelectedCollections((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function selectVisibleProducts() {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      for (const p of visibleProducts) {
        if (next.size >= MAX_DISCOUNT_PRODUCTS) break;
        next.add(p.productId);
      }
      return next;
    });
  }

  const productIds = useMemo(
    () => (scope === 'products' ? Array.from(selectedProductIds) : []),
    [scope, selectedProductIds],
  );
  const collections = useMemo(
    () => (scope === 'collections' ? Array.from(selectedCollections) : []),
    [scope, selectedCollections],
  );

  const parsedFeePct = feePct === '' ? 0 : Math.max(0, Math.min(95, Number(feePct) || 0));
  const parsedFixedFee = fixedFee === '' ? 0 : Math.max(0, Number(fixedFee) || 0);
  const parsedShippingCost = shippingCost === '' ? 0 : Math.max(0, Number(shippingCost) || 0);

  const parsedStart = parseLocalDatetime(startsAt);
  const parsedEnd = endsAt.trim() ? parseLocalDatetime(endsAt) : null;
  const parsedStartIso = parsedStart ? parsedStart.toISOString() : '';
  const parsedEndIso = parsedEnd ? parsedEnd.toISOString() : null;

  const isBxgyValid =
    Number.isInteger(buyQuantity) &&
    buyQuantity >= 1 &&
    Number.isInteger(getQuantity) &&
    getQuantity >= 1 &&
    Number.isFinite(getDiscountPct) &&
    getDiscountPct >= 1 &&
    getDiscountPct <= 100;

  const isBasicValueValid =
    Number.isFinite(value) && value > 0 && (valueType !== 'percentage' || value <= 100);

  const isValueValid = discountType === 'bxgy' ? isBxgyValid : isBasicValueValid;
  const cleanCode = code.trim().toUpperCase();
  const isCodeValid = !usesCode || (cleanCode.length >= 2 && cleanCode.length <= 64 && !/\s/.test(cleanCode));
  const isEndValid =
    !endsAt.trim() ||
    (parsedEnd !== null && parsedStart !== null && parsedEnd.getTime() > parsedStart.getTime());

  const startError =
    parsedStart === null
      ? t('Choose a valid start date & time.', '올바른 시작 일시를 선택하세요.')
      : undefined;
  const endError = !isEndValid
    ? t('End date must be after start date.', '종료 일시는 시작 일시보다 나중이어야 합니다.')
    : undefined;
  const valueError =
    discountType !== 'bxgy' && !isBasicValueValid
      ? valueType === 'percentage'
        ? t('Enter a percentage between 0.01 and 100.', '0.01~100 사이의 할인율을 입력하세요.')
        : t('Enter an amount greater than 0.', '0보다 큰 할인 금액을 입력하세요.')
      : undefined;
  const codeError =
    usesCode && cleanCode.length > 0 && !isCodeValid
      ? t('Use 2–64 characters with no spaces.', '공백 없이 2~64자로 입력하세요.')
      : undefined;

  const activeCampaignCount = useMemo(
    () => discounts.filter((d) => d.status !== 'EXPIRED').length,
    [discounts],
  );

  // Plan gating: Free supports unlimited margin simulation + 1 basic discount code campaign.
  // Sandbox lets merchants try all discount types end-to-end.
  const isLiveFree = mode === 'live' && plan === 'free';
  const freeTypeBlocked = isLiveFree && discountType !== 'code';
  const freeQuotaReached = isLiveFree && discountType === 'code' && activeCampaignCount >= 1;
  const paidQuotaReached =
    mode === 'live' &&
    plan !== 'free' &&
    limits.maxAutoDiscounts !== null &&
    activeCampaignCount >= limits.maxAutoDiscounts;
  const planBlocked = freeTypeBlocked || freeQuotaReached || paidQuotaReached;

  const scopeReady =
    scope === 'all' ||
    (scope === 'products' && productIds.length > 0) ||
    (scope === 'collections' && collections.length > 0);

  const draftPayload = useMemo<DiscountDraftInput>(
    () => ({
      title: title.trim() || 'Draft discount',
      type: discountType,
      method: resolvedMethod,
      code: usesCode ? cleanCode : undefined,
      valueType,
      value: Number.isFinite(value) ? value : 0,
      buyQuantity,
      getQuantity,
      getDiscountPct,
      scope,
      productIds,
      collections,
      startsAt: parsedStartIso,
      endsAt: parsedEndIso,
      combinesWith,
      feePct: parsedFeePct,
      fixedFee: parsedFixedFee,
      shippingCost: parsedShippingCost,
      minMarginPct: 20,
      includeScheduled: false,
      blockIfLoss,
    }),
    [
      title,
      discountType,
      resolvedMethod,
      usesCode,
      cleanCode,
      valueType,
      value,
      buyQuantity,
      getQuantity,
      getDiscountPct,
      scope,
      productIds,
      collections,
      parsedStartIso,
      parsedEndIso,
      combinesWith,
      parsedFeePct,
      parsedFixedFee,
      parsedShippingCost,
      blockIfLoss,
    ],
  );

  // Primitive signatures keep the simulation effect immune to object/Date reference churn.
  const discountsSignature = useMemo(
    () =>
      discounts
        .map(
          (d) =>
            `${d.id}:${d.status}:${d.valueType}:${d.value}:${d.scope}:${d.productCount}:${d.combinesWith.productDiscounts ? 1 : 0}${d.combinesWith.orderDiscounts ? 1 : 0}${d.combinesWith.shippingDiscounts ? 1 : 0}`,
        )
        .join('|'),
    [discounts],
  );

  const variantsSignature = useMemo(
    () =>
      `${variants.length}:${variants.map((v) => `${v.id}:${v.price}:${v.unitCost ?? ''}`).join(',')}`,
    [variants],
  );

  const simulationKey = useMemo(
    () =>
      JSON.stringify({
        type: discountType,
        method: resolvedMethod,
        valueType,
        value: Number.isFinite(value) ? value : 0,
        buyQuantity,
        getQuantity,
        getDiscountPct,
        scope,
        productIds: [...productIds].sort(),
        collections: [...collections].sort(),
        combinesWith: [
          combinesWith.productDiscounts,
          combinesWith.orderDiscounts,
          combinesWith.shippingDiscounts,
        ],
        feePct: parsedFeePct,
        fixedFee: parsedFixedFee,
        shippingCost: parsedShippingCost,
        currencyCode,
        discountsSignature,
        variantsSignature,
      }),
    [
      discountType,
      resolvedMethod,
      valueType,
      value,
      buyQuantity,
      getQuantity,
      getDiscountPct,
      scope,
      productIds,
      collections,
      combinesWith.productDiscounts,
      combinesWith.orderDiscounts,
      combinesWith.shippingDiscounts,
      parsedFeePct,
      parsedFixedFee,
      parsedShippingCost,
      currencyCode,
      discountsSignature,
      variantsSignature,
    ],
  );

  const draftPayloadRef = useRef(draftPayload);
  draftPayloadRef.current = draftPayload;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  // Instant margin safety simulation as the merchant edits the draft discount
  useEffect(() => {
    if (!scopeReady || !isValueValid) {
      simReqRef.current += 1;
      setSimulation(null);
      setSimError(null);
      setSimulating(false);
      return;
    }
    let cancelled = false;
    const reqId = ++simReqRef.current;
    const delayMs = mode === 'sandbox' ? 40 : 300;
    const timer = window.setTimeout(() => {
      if (cancelled || reqId !== simReqRef.current) return;
      setSimulating(true);
      setSimError(null);
      void simulateDiscountDraft(draftPayloadRef.current, workspaceRef.current)
        .then((res) => {
          if (cancelled || reqId !== simReqRef.current) return;
          setSimulation(res);
        })
        .catch((err: unknown) => {
          if (cancelled || reqId !== simReqRef.current) return;
          if (err instanceof ApiError && err.status === 403 && err.missingScope) {
            setPermissionNotice(true);
            return;
          }
          setSimError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled && reqId === simReqRef.current) setSimulating(false);
        });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [simulationKey, scopeReady, isValueValid, mode]);

  const hasLossRisk = (simulation?.lossMakingItemCount ?? 0) > 0;
  const blockedLocallyByGuard = blockIfLoss && hasLossRisk;

  const canCreate =
    !busy &&
    !planBlocked &&
    !permissionNotice &&
    !blockedLocallyByGuard &&
    title.trim().length > 0 &&
    isValueValid &&
    isCodeValid &&
    (!usesCode || cleanCode.length >= 2) &&
    parsedStart !== null &&
    isEndValid &&
    scopeReady;

  const bxgyEffectivePct =
    buyQuantity >= 1 && getQuantity >= 1
      ? Number((((getQuantity * (Math.min(100, Math.max(0, getDiscountPct)) / 100)) / (buyQuantity + getQuantity)) * 100).toFixed(1))
      : 0;

  function handleApplySafeMax() {
    if (!simulation) return;
    if (discountType === 'bxgy') {
      if (simulation.recommendedSafeMaxPct !== null && simulation.recommendedSafeMaxPct > 0) {
        setGetDiscountPct(simulation.recommendedSafeMaxPct);
      }
      return;
    }
    if (valueType === 'amount') {
      if (simulation.recommendedSafeMaxAmount !== null && simulation.recommendedSafeMaxAmount > 0) {
        setValue(simulation.recommendedSafeMaxAmount);
      }
      return;
    }
    if (simulation.recommendedSafeMaxPct !== null && simulation.recommendedSafeMaxPct > 0) {
      setValue(simulation.recommendedSafeMaxPct);
    }
  }

  async function handleCopyLink(url: string, key: string) {
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    }
  }

  async function handleSubmit() {
    if (!canCreate || !parsedStart) return;
    try {
      const created = await onCreateDiscount({
        ...draftPayload,
        title: title.trim(),
        startsAt: parsedStart.toISOString(),
        endsAt: parsedEnd ? parsedEnd.toISOString() : null,
      });
      if (created?.discount?.code && created.shareUrl) {
        setCreatedBanner({
          title: created.discount.title,
          code: created.discount.code,
          shareUrl: created.shareUrl,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.missingScope) {
        setPermissionNotice(true);
      }
    }
  }

  async function handleRowAction(
    id: string,
    action: 'activate' | 'deactivate' | 'delete',
    method?: DiscountDeliveryMethod,
  ) {
    try {
      await onAction(id, action, method);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.missingScope) {
        setPermissionNotice(true);
      }
    }
  }

  const filteredDiscounts = useMemo(() => {
    if (statusFilter === 'all') return discounts;
    if (statusFilter === 'active') return discounts.filter((d) => d.status === 'ACTIVE');
    if (statusFilter === 'scheduled') return discounts.filter((d) => d.status === 'SCHEDULED');
    return discounts.filter((d) => d.status === 'EXPIRED');
  }, [discounts, statusFilter]);

  const canApplySafeMax =
    discountType === 'bxgy'
      ? (simulation?.recommendedSafeMaxPct ?? 0) > 0
      : valueType === 'amount'
        ? (simulation?.recommendedSafeMaxAmount ?? 0) > 0
        : (simulation?.recommendedSafeMaxPct ?? 0) > 0;

  const safeMaxButtonLabel =
    discountType !== 'bxgy' && valueType === 'amount' && simulation?.recommendedSafeMaxAmount !== null && simulation?.recommendedSafeMaxAmount !== undefined
      ? t(
          `Apply Safe Max (${formatMoney(simulation.recommendedSafeMaxAmount, currencyCode)})`,
          `안전 최대치 적용 (${formatMoney(simulation.recommendedSafeMaxAmount, currencyCode)})`,
        )
      : t(
          `Apply Safe Max (${simulation?.recommendedSafeMaxPct ?? 0}%)`,
          `안전 최대치 적용 (${simulation?.recommendedSafeMaxPct ?? 0}%)`,
        );

  const createButtonLabel =
    discountType === 'code'
      ? t('Create Discount Code', '할인 코드 생성')
      : discountType === 'automatic'
        ? t('Create Automatic Discount', '자동 할인 생성')
        : t('Create Buy X Get Y', 'Buy X Get Y 생성');

  return (
    <s-stack direction="block" gap="base">
      {permissionNotice && (
        <PolarisBanner tone="warning">
          <s-paragraph>
            {t(
              'Store discount permissions need to be refreshed after the next app update. Re-approve Inkbevel Bulk Editor in Shopify Admin to create or pause discounts. Margin simulation remains available now.',
              '다음 앱 업데이트 후 스토어 할인 권한을 다시 승인해야 합니다. Shopify 관리자에서 Inkbevel Bulk Editor 권한을 재승인하면 할인 생성과 일시중지를 사용할 수 있습니다. 마진 시뮬레이션은 지금도 사용할 수 있습니다.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      {createdBanner && (
        <PolarisBanner
          tone="success"
          onDismiss={() => setCreatedBanner(null)}
        >
          <s-stack direction="block" gap="small-200">
            <s-text type="strong">
              {t(
                `"${createdBanner.title}" is ready — share your auto-apply discount link`,
                `"${createdBanner.title}" 할인이 준비되었습니다 — 자동 적용 링크를 공유하세요`,
              )}
            </s-text>
            <div className="discount-share-bar">
              <span className="mono discount-share-url">{createdBanner.shareUrl}</span>
              <s-button
                variant="secondary"
                icon="clipboard"
                onClick={() => void handleCopyLink(createdBanner.shareUrl, 'created-banner')}
              >
                {copiedKey === 'created-banner'
                  ? t('Copied', '복사됨')
                  : t('Copy link', '링크 복사')}
              </s-button>
            </div>
          </s-stack>
        </PolarisBanner>
      )}

      <div className="discount-studio-split">
        <div className="ink-split-panel">
          <s-section accessibilityLabel={t('Margin-Safe Discount Studio', '마진 안전 할인 스튜디오')}>
            <div className="form-stack">
              <s-stack direction="block" gap="small-300">
                <s-heading>{t('Margin-Safe Discount Studio', '마진 안전 할인 스튜디오')}</s-heading>
                <s-text color="subdued">
                  {t(
                    'Preview worst-case margin after discount stacking before launching a promotion',
                    '할인 중복 적용 후 최악의 순마진을 미리 확인하고 안전하게 프로모션을 생성하세요',
                  )}
                </s-text>
              </s-stack>

              <s-stack direction="block" gap="small-200">
                <s-text type="strong">{t('Discount type', '할인 유형')}</s-text>
                <div className="discount-type-group" role="group" aria-label={t('Discount type', '할인 유형')}>
                  <s-press-button
                    variant="secondary"
                    pressed={discountType === 'code' || undefined}
                    onClick={() => setDiscountType('code')}
                  >
                    {t('Discount Code', '할인 코드')}
                  </s-press-button>
                  <s-press-button
                    variant="secondary"
                    pressed={discountType === 'automatic' || undefined}
                    onClick={() => setDiscountType('automatic')}
                  >
                    {t('Automatic', '자동 할인')}
                  </s-press-button>
                  <s-press-button
                    variant="secondary"
                    pressed={discountType === 'bxgy' || undefined}
                    onClick={() => setDiscountType('bxgy')}
                  >
                    {t('Buy X Get Y', 'Buy X Get Y')}
                  </s-press-button>
                </div>
              </s-stack>

              {freeTypeBlocked && (
                <PolarisBanner
                  tone="info"
                  action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                >
                  <s-paragraph>
                    {t(
                      'Free includes unlimited margin simulation and 1 basic discount code campaign. Upgrade to Growth or higher for automatic discounts and Buy X Get Y.',
                      '무료 플랜은 무제한 마진 시뮬레이션과 기본 할인 코드 1개를 포함합니다. 자동 할인과 Buy X Get Y는 Growth 이상에서 사용할 수 있습니다.',
                    )}
                  </s-paragraph>
                </PolarisBanner>
              )}

              {freeQuotaReached && (
                <PolarisBanner
                  tone="info"
                  action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                >
                  <s-paragraph>
                    {t(
                      'Free supports 1 active discount campaign at a time. Deactivate your existing discount or upgrade to Growth for more campaigns.',
                      '무료 플랜에서는 활성 할인을 동시에 1개까지 운영할 수 있습니다. 기존 할인을 비활성화하거나 Growth 플랜으로 업그레이드하세요.',
                    )}
                  </s-paragraph>
                </PolarisBanner>
              )}

              {paidQuotaReached && (
                <PolarisBanner
                  tone="info"
                  action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                >
                  <s-paragraph>
                    {t(
                      `Your current plan reached its active discount limit (${limits.maxAutoDiscounts}). Deactivate an existing discount or upgrade your plan.`,
                      `현재 플랜의 활성 할인 한도(${limits.maxAutoDiscounts}개)에 도달했습니다. 기존 할인을 비활성화하거나 플랜을 업그레이드하세요.`,
                    )}
                  </s-paragraph>
                </PolarisBanner>
              )}

              {discountType === 'bxgy' && (
                <s-stack direction="block" gap="small-200">
                  <s-text type="strong">{t('Delivery method', '적용 방식')}</s-text>
                  <s-stack direction="inline" gap="small-200">
                    <s-press-button
                      variant="secondary"
                      pressed={bxgyMethod === 'code' || undefined}
                      onClick={() => setBxgyMethod('code')}
                    >
                      {t('Discount Code', '할인 코드')}
                    </s-press-button>
                    <s-press-button
                      variant="secondary"
                      pressed={bxgyMethod === 'automatic' || undefined}
                      onClick={() => setBxgyMethod('automatic')}
                    >
                      {t('Automatic', '자동 할인')}
                    </s-press-button>
                  </s-stack>
                </s-stack>
              )}

              <PolarisTextField
                id="disc-title"
                label={t('Discount title', '할인 이름')}
                placeholder={t('e.g. Weekend Safe Promo 15% Off', '예: 주말 안전 프로모션 15% 할인')}
                value={title}
                onChange={setTitle}
              />

              {usesCode && (
                <div className="discount-code-row">
                  <PolarisTextField
                    id="disc-code"
                    label={t('Discount code', '할인 코드')}
                    placeholder={t('e.g. SAVE15', '예: SAVE15')}
                    error={codeError}
                    value={code}
                    onChange={(val) => setCode(val.toUpperCase())}
                  />
                  <s-button
                    variant="secondary"
                    onClick={() => setCode(generateRandomCode(discountType))}
                  >
                    {t('Generate', '자동 생성')}
                  </s-button>
                </div>
              )}

              {discountType === 'bxgy' ? (
                <s-stack direction="block" gap="small-200">
                  <div className="form-grid-3">
                    <PolarisNumberField
                      id="disc-buy-qty"
                      label={t('Buy qty', '구매 수량')}
                      min={1}
                      step={1}
                      value={String(buyQuantity)}
                      onChange={(val) => setBuyQuantity(Math.max(1, Math.round(Number(val) || 1)))}
                    />
                    <PolarisNumberField
                      id="disc-get-qty"
                      label={t('Get qty', '증정/할인 수량')}
                      min={1}
                      step={1}
                      value={String(getQuantity)}
                      onChange={(val) => setGetQuantity(Math.max(1, Math.round(Number(val) || 1)))}
                    />
                    <PolarisNumberField
                      id="disc-get-pct"
                      label={t('Get % off', '할인율 (%)')}
                      min={1}
                      max={100}
                      step={1}
                      value={String(getDiscountPct)}
                      onChange={(val) =>
                        setGetDiscountPct(Math.max(1, Math.min(100, Number(val) || 100)))
                      }
                    />
                  </div>
                  <s-text color="subdued" fontVariantNumeric="tabular-nums">
                    {t(
                      `Effective per-item discount: ${bxgyEffectivePct}% off (100% = Free item)`,
                      `개당 실질 할인율: ${bxgyEffectivePct}% (100% = 무료 증정)`,
                    )}
                  </s-text>
                </s-stack>
              ) : (
                <div className="form-grid-2">
                  <SearchableSelect
                    id="disc-value-type"
                    label={t('Value type', '할인 방식')}
                    value={valueType}
                    options={[
                      { value: 'percentage', label: t('Percentage (%)', '정률 (%)') },
                      { value: 'amount', label: t('Fixed amount (/item)', '정액 (개당)') },
                    ]}
                    onChange={(val) => setValueType(val as 'percentage' | 'amount')}
                  />
                  <PolarisNumberField
                    id="disc-value"
                    label={
                      valueType === 'percentage'
                        ? t('Percent off (%)', '할인율 (%)')
                        : t('Amount off', '할인 금액')
                    }
                    min={valueType === 'percentage' ? 0.01 : amountStep}
                    max={valueType === 'percentage' ? 100 : undefined}
                    step={valueType === 'percentage' ? 1 : amountStep}
                    error={valueError}
                    value={String(value)}
                    onChange={(val) => setValue(val === '' ? 0 : Number(val))}
                  />
                </div>
              )}

              <SearchableSelect
                id="disc-scope"
                label={t('Applies to', '적용 대상')}
                value={scope}
                options={[
                  { value: 'all', label: t('All products', '전체 상품') },
                  {
                    value: 'collections',
                    label: t('Specific collections', '특정 컬렉션'),
                  },
                  {
                    value: 'products',
                    label: t('Specific products (max 250)', '특정 상품 (최대 250개)'),
                  },
                ]}
                onChange={(val) => setScope(val as DiscountScope)}
              />

              {scope === 'collections' && (
                <s-stack direction="block" gap="small-200">
                  <div className="table-toolbar-row">
                    <s-text type="strong">
                      {t(
                        `Target collections (${selectedCollections.size})`,
                        `대상 컬렉션 (${selectedCollections.size}개)`,
                      )}
                    </s-text>
                    <s-button
                      variant="tertiary"
                      disabled={selectedCollections.size === 0 || undefined}
                      onClick={() => setSelectedCollections(new Set())}
                    >
                      {t('Clear', '초기화')}
                    </s-button>
                  </div>
                  <div className="scroll-picker">
                    {collectionOptions.length === 0 ? (
                      <s-text color="subdued">
                        {t('No collections found in catalog', '카탈로그에 컬렉션이 없습니다')}
                      </s-text>
                    ) : (
                      <s-stack direction="block" gap="small-200">
                        {collectionOptions.map((col) => (
                          <PolarisCheckbox
                            key={col.name}
                            label={`${col.name} (${col.productCount})`}
                            checked={selectedCollections.has(col.name)}
                            onChange={() => toggleCollection(col.name)}
                          />
                        ))}
                      </s-stack>
                    )}
                  </div>
                </s-stack>
              )}

              {scope === 'products' && (
                <s-stack direction="block" gap="small-200">
                  <div className="table-toolbar-row">
                    <s-text type="strong">
                      {t(
                        `Target products (${selectedProductIds.size}/${MAX_DISCOUNT_PRODUCTS})`,
                        `대상 상품 (${selectedProductIds.size}/${MAX_DISCOUNT_PRODUCTS})`,
                      )}
                    </s-text>
                    <s-stack direction="inline" gap="small-200">
                      <s-button
                        variant="tertiary"
                        disabled={visibleProducts.length === 0 || undefined}
                        onClick={selectVisibleProducts}
                      >
                        {t('Select visible', '표시 항목 선택')}
                      </s-button>
                      <s-button
                        variant="tertiary"
                        disabled={selectedProductIds.size === 0 || undefined}
                        onClick={() => setSelectedProductIds(new Set())}
                      >
                        {t('Clear', '초기화')}
                      </s-button>
                    </s-stack>
                  </div>

                  <PolarisSearchField
                    id="disc-prod-search"
                    label={t('Filter products or vendors', '상품 또는 공급업체 검색')}
                    labelHidden
                    placeholder={t('Filter products or vendors…', '상품 또는 공급업체 검색…')}
                    value={productQuery}
                    onChange={setProductQuery}
                  />

                  <div className="scroll-picker">
                    {visibleProducts.length === 0 ? (
                      <s-text color="subdued">
                        {t('No matching products', '일치하는 상품이 없습니다')}
                      </s-text>
                    ) : (
                      <s-stack direction="block" gap="small-200">
                        {visibleProducts.map((p) => (
                          <PolarisCheckbox
                            key={p.productId}
                            label={`${p.productTitle} (${p.vendor})`}
                            checked={selectedProductIds.has(p.productId)}
                            onChange={() => toggleProduct(p.productId)}
                          />
                        ))}
                      </s-stack>
                    )}
                  </div>
                </s-stack>
              )}

              <div className="form-grid-2">
                <div className="native-field">
                  <label htmlFor="disc-start" className="native-field-label">
                    {t('Starts at', '시작 일시')}
                  </label>
                  <input
                    id="disc-start"
                    type="datetime-local"
                    className="native-field-input"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                  />
                  {startError && <span className="native-field-error">{startError}</span>}
                </div>

                <div className="native-field">
                  <label htmlFor="disc-end" className="native-field-label">
                    {t('Ends at (optional)', '종료 일시 (선택)')}
                  </label>
                  <input
                    id="disc-end"
                    type="datetime-local"
                    className="native-field-input"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                  />
                  {endError && <span className="native-field-error">{endError}</span>}
                </div>
              </div>

              <s-stack direction="block" gap="small-200">
                <s-text type="strong">
                  {t('Combine with other discounts', '다른 할인과 중복 적용')}
                </s-text>
                <PolarisCheckbox
                  label={t('Other product discounts', '다른 상품 할인')}
                  checked={combinesWith.productDiscounts}
                  onChange={(checked) =>
                    setCombinesWith({ ...combinesWith, productDiscounts: checked })
                  }
                />
                <PolarisCheckbox
                  label={t('Order discounts', '주문 할인')}
                  checked={combinesWith.orderDiscounts}
                  onChange={(checked) =>
                    setCombinesWith({ ...combinesWith, orderDiscounts: checked })
                  }
                />
                <PolarisCheckbox
                  label={t('Shipping discounts', '배송비 할인')}
                  checked={combinesWith.shippingDiscounts}
                  onChange={(checked) =>
                    setCombinesWith({ ...combinesWith, shippingDiscounts: checked })
                  }
                />
              </s-stack>

              <s-divider />

              <PolarisCheckbox
                label={t(
                  'Block creation if any product loses money',
                  '적자 상품이 발생하면 할인 생성 차단',
                )}
                checked={blockIfLoss}
                onChange={setBlockIfLoss}
              />

              <s-button
                variant="primary"
                inlineSize="fill"
                icon="discount"
                loading={busy || undefined}
                disabled={!canCreate || undefined}
                onClick={() => void handleSubmit()}
              >
                {createButtonLabel}
              </s-button>
            </div>
          </s-section>
        </div>

        <div className="ink-split-main">
          <s-stack direction="block" gap="base">
            <s-section accessibilityLabel={t('Margin Safety Check', '마진 안전 점검')}>
              <s-stack direction="block" gap="base">
                <div className="table-toolbar-row">
                  <s-stack direction="block" gap="small-300">
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-heading>{t('Margin Safety Check', '마진 안전 점검')}</s-heading>
                      {simulating ? (
                        <s-badge tone="info">{t('Checking…', '점검 중…')}</s-badge>
                      ) : !simulation ? (
                        <s-badge tone="neutral">{t('Select targets', '대상 선택')}</s-badge>
                      ) : simulation.costedItemCount === 0 ? (
                        <s-badge tone="neutral">{t('No cost data', '원가 미입력')}</s-badge>
                      ) : simulation.lossMakingItemCount > 0 ? (
                        <s-badge tone="critical">{t('Loss risk', '적자 위험')}</s-badge>
                      ) : (
                        <s-badge tone="success">{t('Margin safe', '마진 안전')}</s-badge>
                      )}
                    </s-stack>
                    <s-text color="subdued">
                      {t(
                        'Live worst-case simulation combining this draft with your active store discounts',
                        '이 할인 초안과 현재 활성화된 스토어 할인의 중복 적용 결과를 실시간으로 계산합니다',
                      )}
                    </s-text>
                  </s-stack>

                  <s-button
                    variant="tertiary"
                    onClick={() => setShowAssumptions((prev) => !prev)}
                  >
                    {showAssumptions
                      ? t('Hide fees', '수수료 숨기기')
                      : t('Cost assumptions', '수수료·배송비 설정')}
                  </s-button>
                </div>

                {showAssumptions && (
                  <div className="discount-assumptions-bar">
                    <PolarisNumberField
                      id="disc-fee-pct"
                      label={t('Payment fee (%)', '결제 수수료 (%)')}
                      min={0}
                      max={50}
                      step={0.1}
                      value={feePct}
                      onChange={setFeePct}
                    />
                    <PolarisNumberField
                      id="disc-fixed-fee"
                      label={t('Fixed fee', '고정 수수료')}
                      min={0}
                      step={amountStep}
                      value={fixedFee}
                      onChange={setFixedFee}
                    />
                    <PolarisNumberField
                      id="disc-ship-cost"
                      label={t('Shipping cost', '배송 원가')}
                      min={0}
                      step={amountStep}
                      value={shippingCost}
                      onChange={setShippingCost}
                    />
                  </div>
                )}

                {simError && (
                  <PolarisBanner tone="critical">
                    <s-paragraph>{simError}</s-paragraph>
                  </PolarisBanner>
                )}

                {simulation && (
                  <div className="audit-kpi-grid">
                    <div className="audit-kpi-card">
                      <span className="audit-kpi-label">
                        {t('Affected items', '적용 대상')}
                      </span>
                      <span className="audit-kpi-value tabular">
                        {simulation.affectedItemCount.toLocaleString()}
                      </span>
                      <span className="audit-kpi-meta tabular">
                        {t(
                          `${simulation.costedItemCount} with cost · ${simulation.missingCostCount} uncosted`,
                          `원가 ${simulation.costedItemCount}개 · 미입력 ${simulation.missingCostCount}개`,
                        )}
                      </span>
                    </div>

                    <div className="audit-kpi-card">
                      <span className="audit-kpi-label">
                        {t('Safe vs. Loss-making', '안전 / 적자 상품')}
                      </span>
                      <span
                        className={`audit-kpi-value tabular ${
                          simulation.lossMakingItemCount > 0
                            ? 'audit-tone-critical'
                            : 'audit-tone-success'
                        }`}
                      >
                        {simulation.safeItemCount} / {simulation.lossMakingItemCount}
                      </span>
                      <span className="audit-kpi-meta">
                        {simulation.lossMakingItemCount > 0
                          ? t(
                              `${simulation.lossMakingItemCount} item(s) lose money`,
                              `${simulation.lossMakingItemCount}개 상품 적자 발생`,
                            )
                          : t('Zero negative-margin items', '적자 상품 없음')}
                      </span>
                    </div>

                    <div className="audit-kpi-card">
                      <span className="audit-kpi-label">
                        {t('Worst-case margin', '최악의 순마진')}
                      </span>
                      <span
                        className={`audit-kpi-value tabular ${
                          simulation.worstCaseMarginPct !== null && simulation.worstCaseMarginPct < 0
                            ? 'audit-tone-critical'
                            : simulation.worstCaseMarginPct !== null &&
                                simulation.worstCaseMarginPct < 15
                              ? 'audit-tone-warning'
                              : 'audit-tone-success'
                        }`}
                      >
                        {simulation.worstCaseMarginPct !== null
                          ? `${simulation.worstCaseMarginPct.toFixed(1)}%`
                          : '—'}
                      </span>
                      <span className="audit-kpi-meta tabular">
                        {simulation.worstUnitLoss > 0
                          ? t(
                              `Worst loss: -${formatMoney(simulation.worstUnitLoss, currencyCode)}/unit`,
                              `최대 손실: -${formatMoney(simulation.worstUnitLoss, currencyCode)}/개`,
                            )
                          : t('After active discount stack', '활성 할인 중복 반영')}
                      </span>
                    </div>

                    <div className="audit-kpi-card">
                      <span className="audit-kpi-label">
                        {t('Safe max discount', '권장 안전 최대치')}
                      </span>
                      <span className="audit-kpi-value tabular">
                        {discountType !== 'bxgy' &&
                        valueType === 'amount' &&
                        simulation.recommendedSafeMaxAmount !== null
                          ? formatMoney(simulation.recommendedSafeMaxAmount, currencyCode)
                          : simulation.recommendedSafeMaxPct !== null
                            ? `${simulation.recommendedSafeMaxPct}%`
                            : '—'}
                      </span>
                      <span className="audit-kpi-meta">
                        {t('Keeps every costed item profitable', '모든 원가 상품 흑자 유지')}
                      </span>
                    </div>
                  </div>
                )}

                {simulation && simulation.lossMakingItemCount > 0 && (
                  <PolarisBanner
                    tone="critical"
                    action={
                      canApplySafeMax
                        ? {
                            content: safeMaxButtonLabel,
                            onAction: handleApplySafeMax,
                          }
                        : undefined
                    }
                  >
                    <s-paragraph>
                      {canApplySafeMax
                        ? t(
                            `${simulation.lossMakingItemCount} item(s) would sell at a loss after discount stacking. Click "${safeMaxButtonLabel}" to cap this promotion at a profitable level.`,
                            `할인 중복 적용 시 ${simulation.lossMakingItemCount}개 상품에서 적자가 발생합니다. "${safeMaxButtonLabel}" 버튼을 눌러 수익이 유지되는 최대치로 조정하세요.`,
                          )
                        : t(
                            `${simulation.lossMakingItemCount} item(s) already lose money with active stacked discounts. Turn off discount stacking or raise base prices before launching.`,
                            `현재 활성 할인과 중복되면 ${simulation.lossMakingItemCount}개 상품이 적자가 됩니다. 할인 중복 허용을 끄거나 기본 판매가를 먼저 인상하세요.`,
                          )}
                    </s-paragraph>
                  </PolarisBanner>
                )}

                {simulation && simulation.sampleAtRiskItems.length > 0 && (
                  <s-stack direction="block" gap="small-200">
                    <s-text type="strong">
                      {t('At-risk products preview', '위험 상품 미리보기')}
                    </s-text>
                    <s-table>
                      <s-table-header-row>
                        <s-table-header>{t('Product', '상품')}</s-table-header>
                        <s-table-header format="numeric">{t('Price', '판매가')}</s-table-header>
                        <s-table-header format="numeric">
                          {t('After stack', '중복 후 가격')}
                        </s-table-header>
                        <s-table-header format="numeric">
                          {t('Net margin', '순마진')}
                        </s-table-header>
                        <s-table-header>{t('Stacked with', '중복 할인')}</s-table-header>
                      </s-table-header-row>
                      <s-table-body>
                        {simulation.sampleAtRiskItems.slice(0, 6).map((item) => (
                          <s-table-row key={item.variantId}>
                            <s-table-cell>
                              <div className="product-cell-text">
                                <s-text type="strong">{item.title}</s-text>
                                {item.variantTitle !== 'Default Title' && (
                                  <s-text color="subdued">{item.variantTitle}</s-text>
                                )}
                              </div>
                            </s-table-cell>
                            <s-table-cell>
                              <span className="tabular">
                                {formatMoney(item.price, currencyCode)}
                              </span>
                            </s-table-cell>
                            <s-table-cell>
                              <span className="tabular">
                                {formatMoney(item.effectiveCheckoutPrice, currencyCode)}
                              </span>
                            </s-table-cell>
                            <s-table-cell>
                              <span
                                className={`tabular ${
                                  item.netProfit < 0 ? 'audit-tone-critical' : 'audit-tone-warning'
                                }`}
                              >
                                {item.netMarginPct.toFixed(1)}% (
                                {item.netProfit < 0 ? '-' : ''}
                                {formatMoney(Math.abs(item.netProfit), currencyCode)})
                              </span>
                            </s-table-cell>
                            <s-table-cell>
                              {item.stackedWith.length > 0 ? (
                                <div className="audit-badge-row">
                                  {item.stackedWith.map((label) => (
                                    <s-badge key={label} tone="neutral">
                                      {label}
                                    </s-badge>
                                  ))}
                                </div>
                              ) : (
                                <s-text color="subdued">{t('Draft only', '이 할인 단독')}</s-text>
                              )}
                            </s-table-cell>
                          </s-table-row>
                        ))}
                      </s-table-body>
                    </s-table>
                  </s-stack>
                )}
              </s-stack>
            </s-section>

            <s-section accessibilityLabel={t('Store Discounts', '스토어 할인 목록')}>
              <s-stack direction="block" gap="base">
                <div className="table-toolbar-row">
                  <s-stack direction="block" gap="small-300">
                    <s-heading>{t('Store Discounts', '스토어 할인')}</s-heading>
                    <s-text color="subdued">
                      {t(
                        'Copy auto-apply links for discount codes or pause active campaigns in one click',
                        '할인 코드의 자동 적용 링크를 복사하거나 진행 중인 할인을 1클릭으로 일시중지합니다',
                      )}
                    </s-text>
                  </s-stack>

                  <div className="audit-filter-pills" role="group" aria-label={t('Filter status', '상태 필터')}>
                    {(
                      [
                        ['all', t(`All (${discounts.length})`, `전체 (${discounts.length})`)],
                        [
                          'active',
                          t(
                            `Active (${discounts.filter((d) => d.status === 'ACTIVE').length})`,
                            `활성 (${discounts.filter((d) => d.status === 'ACTIVE').length})`,
                          ),
                        ],
                        [
                          'scheduled',
                          t(
                            `Scheduled (${discounts.filter((d) => d.status === 'SCHEDULED').length})`,
                            `예약 (${discounts.filter((d) => d.status === 'SCHEDULED').length})`,
                          ),
                        ],
                        [
                          'inactive',
                          t(
                            `Inactive (${discounts.filter((d) => d.status === 'EXPIRED').length})`,
                            `비활성 (${discounts.filter((d) => d.status === 'EXPIRED').length})`,
                          ),
                        ],
                      ] as const
                    ).map(([key, label]) => (
                      <s-press-button
                        key={key}
                        variant="tertiary"
                        pressed={statusFilter === key || undefined}
                        onClick={() => setStatusFilter(key)}
                      >
                        {label}
                      </s-press-button>
                    ))}
                  </div>
                </div>

                <s-divider />

                {filteredDiscounts.length === 0 ? (
                  <s-box padding="large" background="subdued" borderRadius="base">
                    <s-stack direction="block" gap="small-200" alignItems="center">
                      <s-heading>
                        {t('No discounts match this filter', '해당 조건의 할인이 없습니다')}
                      </s-heading>
                      <s-paragraph color="subdued">
                        {t(
                          'Create a margin-safe discount code, automatic discount, or Buy X Get Y campaign on the left.',
                          '왼쪽에서 마진이 검증된 할인 코드, 자동 할인 또는 Buy X Get Y 프로모션을 만들어 보세요.',
                        )}
                      </s-paragraph>
                    </s-stack>
                  </s-box>
                ) : (
                  <div className="entity-list">
                    {filteredDiscounts.map((d) => {
                      const comboLabels = [
                        d.combinesWith.productDiscounts ? t('Product', '상품') : null,
                        d.combinesWith.orderDiscounts ? t('Order', '주문') : null,
                        d.combinesWith.shippingDiscounts ? t('Shipping', '배송비') : null,
                      ].filter((x): x is string => x !== null);
                      const rowMethod: DiscountDeliveryMethod =
                        d.method === 'code' || d.code || d.id.includes('DiscountCodeNode')
                          ? 'code'
                          : 'automatic';
                      const shareUrl =
                        d.shareUrl ?? (d.code ? buildDiscountShareUrl(shop, d.code) : null);

                      return (
                        <div key={d.id} className="entity-row">
                          <div className="entity-row-head">
                            <s-stack direction="block" gap="small-200">
                              <s-stack direction="inline" gap="small-200" alignItems="center">
                                <s-text type="strong">{d.title}</s-text>
                                {d.status === 'ACTIVE' && (
                                  <s-badge tone="success">{t('Active', '활성')}</s-badge>
                                )}
                                {d.status === 'SCHEDULED' && (
                                  <s-badge tone="caution">{t('Scheduled', '예약됨')}</s-badge>
                                )}
                                {d.status === 'EXPIRED' && (
                                  <s-badge tone="neutral">{t('Inactive', '비활성')}</s-badge>
                                )}
                                {rowMethod === 'code' && d.code ? (
                                  <span className="audit-code-tag mono">{d.code}</span>
                                ) : (
                                  <s-badge tone="info">{t('Automatic', '자동 할인')}</s-badge>
                                )}
                                {(d.category === 'bxgy' || d.valueType === 'bxgy') && (
                                  <s-badge tone="warning">{t('Buy X Get Y', 'Buy X Get Y')}</s-badge>
                                )}
                                <s-badge tone="neutral">
                                  {comboLabels.length > 0
                                    ? t(
                                        `Combines: ${comboLabels.join(', ')}`,
                                        `중복: ${comboLabels.join(', ')}`,
                                      )
                                    : t('No combinations', '중복 불가')}
                                </s-badge>
                              </s-stack>

                              <s-text color="subdued">{d.summary}</s-text>

                              <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                {formatDateTime(d.startsAt, lang)}
                                {d.endsAt
                                  ? ` → ${formatDateTime(d.endsAt, lang)}`
                                  : t(' · No end date', ' · 종료일 없음')}
                              </s-text>
                            </s-stack>

                            <s-stack direction="inline" gap="small-200">
                              {shareUrl && (
                                <s-button
                                  variant="secondary"
                                  icon="clipboard"
                                  onClick={() => void handleCopyLink(shareUrl, d.id)}
                                >
                                  {copiedKey === d.id
                                    ? t('Copied', '복사됨')
                                    : t('Copy link', '링크 복사')}
                                </s-button>
                              )}
                              {d.status === 'EXPIRED' ? (
                                <s-button
                                  variant="primary"
                                  icon="play"
                                  disabled={busy || permissionNotice || undefined}
                                  onClick={() => void handleRowAction(d.id, 'activate', rowMethod)}
                                >
                                  {t('Activate', '활성화')}
                                </s-button>
                              ) : (
                                <s-button
                                  variant="secondary"
                                  icon="pause-circle"
                                  disabled={busy || permissionNotice || undefined}
                                  onClick={() =>
                                    void handleRowAction(d.id, 'deactivate', rowMethod)
                                  }
                                >
                                  {t('Deactivate', '비활성화')}
                                </s-button>
                              )}
                              <s-button
                                variant="secondary"
                                tone="critical"
                                icon="delete"
                                disabled={busy || permissionNotice || undefined}
                                accessibilityLabel={t(`Delete ${d.title}`, `${d.title} 삭제`)}
                                onClick={() => setPendingDelete(d)}
                              />
                            </s-stack>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </s-stack>
            </s-section>
          </s-stack>
        </div>
      </div>

      <ConfirmModal
        open={pendingDelete !== null}
        title={t('Delete Discount', '할인 삭제 확인')}
        confirmLabel={t('Delete discount', '할인 삭제')}
        destructive
        loading={busy}
        warningText={t(
          'Deleting this discount immediately removes it from Shopify checkout.',
          '이 할인을 삭제하면 Shopify 결제 단계에서 즉시 제거됩니다.',
        )}
        summaryLines={
          pendingDelete
            ? [
                `${t('Discount', '할인')}: ${pendingDelete.title}`,
                `${t('Summary', '요약')}: ${pendingDelete.summary}`,
              ]
            : []
        }
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          const method: DiscountDeliveryMethod =
            target.method === 'code' || target.code || target.id.includes('DiscountCodeNode')
              ? 'code'
              : 'automatic';
          await handleRowAction(target.id, 'delete', method);
        }}
      />
    </s-stack>
  );
}
