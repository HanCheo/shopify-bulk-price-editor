import {
  computeAutoMarketPrice,
  getCurrencyDecimals,
  roundMoney,
  roundNonNegativeMoney,
} from './priceEngine';
import type {
  MarginDriftAlert,
  MarginDriftConfig,
  MarginDriftRiskItem,
  MarginDriftStatus,
  MarketCatalogInfo,
  MarketRoundingMode,
  MarketsMarginLockInput,
  MarketsMarginLockItem,
  MarketsMarginLockSummary,
  ProductVariant,
} from '../types';

export interface MarketPreset {
  fxRate: number;
  vatPct: number;
  taxInclusive: boolean;
  intlShippingCost: number;
  paymentFeePct: number;
  fixedFeeLocal: number;
  targetNetMarginPct: number;
  rounding: MarketRoundingMode;
}

export function getDefaultMarketLockPreset(currencyCode: string): MarketPreset {
  const code = (currencyCode || 'USD').toUpperCase();
  if (code === 'EUR') {
    return {
      fxRate: 0.92,
      vatPct: 20,
      taxInclusive: true,
      intlShippingCost: 9,
      paymentFeePct: 2.9,
      fixedFeeLocal: 0.3,
      targetNetMarginPct: 30,
      rounding: 'dot99',
    };
  }
  if (code === 'GBP') {
    return {
      fxRate: 0.79,
      vatPct: 20,
      taxInclusive: true,
      intlShippingCost: 8,
      paymentFeePct: 2.9,
      fixedFeeLocal: 0.25,
      targetNetMarginPct: 30,
      rounding: 'dot99',
    };
  }
  if (code === 'JPY') {
    return {
      fxRate: 155,
      vatPct: 10,
      taxInclusive: true,
      intlShippingCost: 1400,
      paymentFeePct: 3.4,
      fixedFeeLocal: 0,
      targetNetMarginPct: 30,
      rounding: 'jpy980',
    };
  }
  if (code === 'KRW') {
    return {
      fxRate: 1380,
      vatPct: 10,
      taxInclusive: true,
      intlShippingCost: 12000,
      paymentFeePct: 3.2,
      fixedFeeLocal: 0,
      targetNetMarginPct: 30,
      rounding: 'krw900',
    };
  }
  if (code === 'CAD') {
    return {
      fxRate: 1.38,
      vatPct: 5,
      taxInclusive: false,
      intlShippingCost: 12,
      paymentFeePct: 2.9,
      fixedFeeLocal: 0.3,
      targetNetMarginPct: 30,
      rounding: 'dot99',
    };
  }
  return {
    fxRate: 1,
    vatPct: 0,
    taxInclusive: false,
    intlShippingCost: 10,
    paymentFeePct: 2.9,
    fixedFeeLocal: 0.3,
    targetNetMarginPct: 30,
    rounding: 'dot99',
  };
}

export function roundUpPsychological(
  rawPrice: number,
  rounding: MarketRoundingMode,
  currencyCode: string,
): number {
  const safeRaw = Math.max(0, rawPrice);
  const eps = 1e-9;

  switch (rounding) {
    case 'none': {
      const decimals = getCurrencyDecimals(currencyCode);
      const factor = 10 ** decimals;
      const minVal = 1 / factor;
      return Math.max(minVal, Math.ceil((safeRaw - eps) * factor) / factor);
    }
    case 'dot99': {
      const whole = Math.floor(Math.max(0, safeRaw - eps));
      const candidate = whole + 0.99;
      return Number((candidate + eps >= safeRaw ? candidate : whole + 1.99).toFixed(2));
    }
    case 'dot95': {
      const whole = Math.floor(Math.max(0, safeRaw - eps));
      const candidate = whole + 0.95;
      return Number((candidate + eps >= safeRaw ? candidate : whole + 1.95).toFixed(2));
    }
    case 'dot00': {
      return Math.max(1, Math.ceil(safeRaw - eps));
    }
    case 'krw900': {
      const base = Math.floor(Math.max(0, safeRaw - eps) / 1000) * 1000;
      const candidate = base + 900;
      return candidate + eps >= safeRaw ? candidate : base + 1900;
    }
    case 'jpy980': {
      const base = Math.floor(Math.max(0, safeRaw - eps) / 1000) * 1000;
      const candidate = base + 980;
      return candidate + eps >= safeRaw ? candidate : base + 1980;
    }
  }
}

export function validateMarginLockParams(input: MarketsMarginLockInput): string | null {
  if (!Number.isFinite(input.fxRate) || input.fxRate <= 0) {
    return 'FX rate must be greater than 0.';
  }
  if (!Number.isFinite(input.vatPct) || input.vatPct < 0 || input.vatPct >= 100) {
    return 'VAT % must be between 0 and 99.99.';
  }
  if (!Number.isFinite(input.intlShippingCost) || input.intlShippingCost < 0) {
    return 'International shipping cost must be 0 or higher.';
  }
  const feePct = input.paymentFeePct ?? 2.9;
  if (!Number.isFinite(feePct) || feePct < 0 || feePct >= 100) {
    return 'Payment fee % must be between 0 and 99.99.';
  }
  const fixedFee = input.fixedFeeLocal ?? 0;
  if (!Number.isFinite(fixedFee) || fixedFee < 0) {
    return 'Fixed fee must be 0 or higher.';
  }
  if (
    !Number.isFinite(input.targetNetMarginPct) ||
    input.targetNetMarginPct < 0 ||
    input.targetNetMarginPct >= 100
  ) {
    return 'Target net margin % must be between 0 and 99.99.';
  }
  const v = input.vatPct / 100;
  const f = feePct / 100;
  const m = input.targetNetMarginPct / 100;
  const denom = input.taxInclusive ? (1 - m) / (1 + v) - f : 1 - m - f * (1 + v);
  if (denom <= 1e-6) {
    return `Impossible margin target: ${input.targetNetMarginPct}% margin + ${feePct}% fee + ${input.vatPct}% VAT leaves no feasible selling price.`;
  }
  return null;
}

export function computeMarketsMarginLockPreview(
  variants: ProductVariant[],
  input: MarketsMarginLockInput,
  market: MarketCatalogInfo,
  storeCurrencyCode = 'USD',
): {
  error: string | null;
  items: MarketsMarginLockItem[];
  summary: MarketsMarginLockSummary;
} {
  const currency = (input.currency || market.currencyCode || storeCurrencyCode).toUpperCase();
  const error = validateMarginLockParams(input);
  if (error) {
    return {
      error,
      items: [],
      summary: {
        totalVariants: variants.length,
        lockableCount: 0,
        missingCostCount: 0,
        avgNetMarginPct: null,
        minNetMarginPct: null,
        currency,
        fxRate: input.fxRate,
        vatPct: input.vatPct,
        taxInclusive: input.taxInclusive,
        rounding: input.rounding,
      },
    };
  }

  const feePct = input.paymentFeePct ?? 2.9;
  const fixedFeeLocal = input.fixedFeeLocal ?? 0;
  const intlShippingLocal = input.intlShippingInBase
    ? input.intlShippingCost * input.fxRate
    : input.intlShippingCost;
  const v = input.vatPct / 100;
  const f = feePct / 100;
  const m = input.targetNetMarginPct / 100;
  const denom = input.taxInclusive ? (1 - m) / (1 + v) - f : 1 - m - f * (1 + v);
  const decimals = getCurrencyDecimals(currency);
  const factor = 10 ** decimals;
  const minUnit = 1 / factor;
  const isCrossCurrency = currency !== storeCurrencyCode.toUpperCase();

  const items: MarketsMarginLockItem[] = variants.map((variant) => {
    const existingFixed = market.fixedPrices[variant.id];
    const prevMarketFixed = existingFixed?.originType === 'FIXED';
    const currentMarketPrice = existingFixed
      ? existingFixed.price
      : !isCrossCurrency
        ? computeAutoMarketPrice(variant.price, market)
        : null;

    if (variant.unitCost === null || !Number.isFinite(variant.unitCost)) {
      return {
        variantId: variant.id,
        productId: variant.productId,
        productTitle: variant.productTitle,
        variantTitle: variant.variantTitle,
        sku: variant.sku,
        basePrice: variant.price,
        unitCostBase: null,
        unitCostLocal: null,
        currentMarketPrice,
        prevMarketFixed,
        rawMinPrice: null,
        lockedPrice: null,
        netRevenueLocal: null,
        vatAmountLocal: null,
        paymentFeeLocal: null,
        intlShippingLocal: roundNonNegativeMoney(intlShippingLocal, currency),
        netProfitLocal: null,
        netMarginPct: null,
        meetsTarget: false,
        missingCost: true,
      };
    }

    const cogsLocal = variant.unitCost * input.fxRate;
    const rawMinExact = (cogsLocal + intlShippingLocal + fixedFeeLocal) / denom;
    const rawMinPrice = Math.max(minUnit, Math.ceil((rawMinExact - 1e-9) * factor) / factor);
    const lockedPrice = roundUpPsychological(
      Math.max(minUnit, rawMinExact),
      input.rounding,
      currency,
    );

    const customerCharged = input.taxInclusive ? lockedPrice : lockedPrice * (1 + v);
    const netRevenueLocal = input.taxInclusive ? lockedPrice / (1 + v) : lockedPrice;
    const vatAmountLocal = customerCharged - netRevenueLocal;
    const paymentFeeLocal = customerCharged * f + fixedFeeLocal;
    const netProfitLocal = netRevenueLocal - cogsLocal - paymentFeeLocal - intlShippingLocal;
    const netMarginPct = netRevenueLocal > 0 ? (netProfitLocal / netRevenueLocal) * 100 : -100;

    return {
      variantId: variant.id,
      productId: variant.productId,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      sku: variant.sku,
      basePrice: variant.price,
      unitCostBase: variant.unitCost,
      unitCostLocal: roundNonNegativeMoney(cogsLocal, currency),
      currentMarketPrice,
      prevMarketFixed,
      rawMinPrice: roundMoney(rawMinPrice, currency),
      lockedPrice,
      netRevenueLocal: Number(netRevenueLocal.toFixed(Math.max(2, decimals))),
      vatAmountLocal: Number(vatAmountLocal.toFixed(Math.max(2, decimals))),
      paymentFeeLocal: Number(paymentFeeLocal.toFixed(Math.max(2, decimals))),
      intlShippingLocal: roundNonNegativeMoney(intlShippingLocal, currency),
      netProfitLocal: Number(netProfitLocal.toFixed(Math.max(2, decimals))),
      netMarginPct: Number(netMarginPct.toFixed(2)),
      meetsTarget: netMarginPct >= input.targetNetMarginPct - 1e-4,
      missingCost: false,
    };
  });

  const lockable = items.filter((item) => !item.missingCost && item.netMarginPct !== null);
  const avgNetMarginPct =
    lockable.length > 0
      ? Number(
          (
            lockable.reduce((acc, item) => acc + (item.netMarginPct ?? 0), 0) / lockable.length
          ).toFixed(2),
        )
      : null;
  const minNetMarginPct =
    lockable.length > 0
      ? Math.min(...lockable.map((item) => item.netMarginPct ?? Infinity))
      : null;

  return {
    error: null,
    items,
    summary: {
      totalVariants: items.length,
      lockableCount: lockable.length,
      missingCostCount: items.length - lockable.length,
      avgNetMarginPct,
      minNetMarginPct,
      currency,
      fxRate: input.fxRate,
      vatPct: input.vatPct,
      taxInclusive: input.taxInclusive,
      rounding: input.rounding,
    },
  };
}

export function validateClientWebhookUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid HTTPS webhook URL.';
  }
  if (parsed.protocol !== 'https:') {
    return 'Webhook URL must start with https://.';
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return 'Webhook URL cannot contain embedded username or password.';
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.')
  ) {
    return 'Webhook URL must target a public HTTPS domain (localhost and internal hosts are blocked).';
  }
  if (
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
      host,
    ) ||
    host === '::1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80')
  ) {
    return 'Private, loopback, and link-local IP addresses are blocked for security.';
  }
  return null;
}

export function evaluateSandboxMarginDrift(
  variants: ProductVariant[],
  config: MarginDriftConfig,
  nowIso = new Date().toISOString(),
): {
  checkedAt: string;
  lossCount: number;
  belowFloorCount: number;
  missingCostCount: number;
  worstUnitLoss: number;
  topRisks: MarginDriftRiskItem[];
} {
  let lossCount = 0;
  let belowFloorCount = 0;
  let missingCostCount = 0;
  let worstUnitLoss = 0;
  const risks: MarginDriftRiskItem[] = [];

  for (const v of variants) {
    if (v.unitCost === null || !Number.isFinite(v.unitCost)) {
      missingCostCount += 1;
      continue;
    }
    const fee = v.price * (config.feePct / 100) + config.fixedFee;
    const netProfit = v.price - v.unitCost - fee - config.shippingCost;
    const netMarginPct = v.price > 0 ? (netProfit / v.price) * 100 : -100;
    if (netProfit < 0) {
      lossCount += 1;
      worstUnitLoss = Math.max(worstUnitLoss, Math.abs(netProfit));
    }
    if (netMarginPct < config.minMarginPct) {
      belowFloorCount += 1;
    }
    if (netProfit < 0 || netMarginPct < config.minMarginPct) {
      const label =
        v.variantTitle && v.variantTitle !== 'Default Title'
          ? `${v.productTitle} — ${v.variantTitle}`
          : v.productTitle;
      risks.push({
        variantId: v.id,
        title: label,
        price: Number(v.price.toFixed(2)),
        netMarginPct: Number(netMarginPct.toFixed(2)),
        netProfit: Number(netProfit.toFixed(2)),
      });
    }
  }

  risks.sort((a, b) => a.netMarginPct - b.netMarginPct || a.netProfit - b.netProfit);
  return {
    checkedAt: nowIso,
    lossCount,
    belowFloorCount,
    missingCostCount,
    worstUnitLoss: Number(worstUnitLoss.toFixed(2)),
    topRisks: risks.slice(0, 10),
  };
}

export function buildMarginDriftStatus(
  config: MarginDriftConfig,
  alerts: MarginDriftAlert[],
): MarginDriftStatus {
  return {
    config,
    alerts,
    summary: {
      enabled: config.enabled,
      cadenceHours: config.cadenceHours,
      openAlerts: alerts.filter((a) => !a.acknowledged).length,
      totalAlerts: alerts.length,
      lastCheckedAt: config.lastCheckedAt,
      lastAlertAt: config.lastAlertAt,
    },
  };
}
