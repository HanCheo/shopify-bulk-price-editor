import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

type IconName = NonNullable<JSX.IntrinsicElements['s-icon']['type']>;
type BannerTone = JSX.IntrinsicElements['s-banner']['tone'];

export interface PolarisTextFieldProps {
  id?: string;
  label: string;
  labelHidden?: boolean;
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  error?: string;
  details?: string;
  prefix?: string;
  suffix?: string;
  icon?: JSX.IntrinsicElements['s-text-field']['icon'];
  children?: ReactNode;
}

export function PolarisTextField({
  id,
  label,
  labelHidden = false,
  value,
  onChange,
  onEnter,
  onKeyDown,
  onFocus,
  onBlur,
  placeholder,
  disabled,
  readOnly,
  maxLength,
  error,
  details,
  prefix,
  suffix,
  icon,
  children,
}: PolarisTextFieldProps) {
  const ref = useRef<HTMLElement & { value?: string }>(null);
  const onChangeRef = useRef(onChange);
  const onEnterRef = useRef(onEnter);
  const onKeyDownRef = useRef(onKeyDown);
  const onFocusRef = useRef(onFocus);
  const onBlurRef = useRef(onBlur);
  onChangeRef.current = onChange;
  onEnterRef.current = onEnter;
  onKeyDownRef.current = onKeyDown;
  onFocusRef.current = onFocus;
  onBlurRef.current = onBlur;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.value !== value) el.value = value;
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleInput = (e: Event) => {
      const target = e.currentTarget as (HTMLElement & { value?: string }) | null;
      onChangeRef.current(target?.value ?? '');
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      onKeyDownRef.current?.(e);
      if (!e.defaultPrevented && e.key === 'Enter' && onEnterRef.current) {
        e.preventDefault();
        onEnterRef.current();
      }
    };
    const handleFocus = () => onFocusRef.current?.();
    const handleBlur = () => onBlurRef.current?.();

    el.addEventListener('input', handleInput);
    el.addEventListener('change', handleInput);
    el.addEventListener('keydown', handleKeyDown as EventListener);
    el.addEventListener('focus', handleFocus);
    el.addEventListener('blur', handleBlur);
    return () => {
      el.removeEventListener('input', handleInput);
      el.removeEventListener('change', handleInput);
      el.removeEventListener('keydown', handleKeyDown as EventListener);
      el.removeEventListener('focus', handleFocus);
      el.removeEventListener('blur', handleBlur);
    };
  }, []);

  return (
    <s-text-field
      ref={ref as never}
      id={id}
      label={label}
      labelAccessibilityVisibility={labelHidden ? 'exclusive' : 'visible'}
      value={value}
      placeholder={placeholder}
      disabled={disabled || undefined}
      readOnly={readOnly || undefined}
      maxLength={maxLength}
      error={error}
      details={details}
      prefix={prefix}
      suffix={suffix}
      icon={icon}
      autocomplete="off"
    >
      {children}
    </s-text-field>
  );
}

export interface PolarisSearchFieldProps {
  id?: string;
  label: string;
  labelHidden?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

export function PolarisSearchField({
  id,
  label,
  labelHidden = false,
  value,
  onChange,
  placeholder,
  disabled,
}: PolarisSearchFieldProps) {
  const ref = useRef<HTMLElement & { value?: string }>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.value !== value) el.value = value;
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleInput = (e: Event) => {
      const target = e.currentTarget as (HTMLElement & { value?: string }) | null;
      onChangeRef.current(target?.value ?? '');
    };
    el.addEventListener('input', handleInput);
    el.addEventListener('change', handleInput);
    return () => {
      el.removeEventListener('input', handleInput);
      el.removeEventListener('change', handleInput);
    };
  }, []);

  return (
    <s-search-field
      ref={ref as never}
      id={id}
      label={label}
      labelAccessibilityVisibility={labelHidden ? 'exclusive' : 'visible'}
      value={value}
      placeholder={placeholder}
      disabled={disabled || undefined}
      autocomplete="off"
    />
  );
}

export interface PolarisNumberFieldProps {
  id?: string;
  label: string;
  labelHidden?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  error?: string;
  prefix?: string;
  suffix?: string;
}

export function PolarisNumberField({
  id,
  label,
  labelHidden = false,
  value,
  onChange,
  placeholder,
  min,
  max,
  step,
  disabled,
  error,
  prefix,
  suffix,
}: PolarisNumberFieldProps) {
  const ref = useRef<HTMLElement & { value?: string }>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.value !== value) el.value = value;
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleInput = (e: Event) => {
      const target = e.currentTarget as (HTMLElement & { value?: string }) | null;
      onChangeRef.current(target?.value ?? '');
    };
    el.addEventListener('input', handleInput);
    el.addEventListener('change', handleInput);
    return () => {
      el.removeEventListener('input', handleInput);
      el.removeEventListener('change', handleInput);
    };
  }, []);

  return (
    <s-number-field
      ref={ref as never}
      id={id}
      label={label}
      labelAccessibilityVisibility={labelHidden ? 'exclusive' : 'visible'}
      value={value}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step}
      disabled={disabled || undefined}
      error={error}
      prefix={prefix}
      suffix={suffix}
      inputMode="decimal"
      autocomplete="off"
    />
  );
}

export interface PolarisSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface PolarisSelectProps {
  id?: string;
  label: string;
  labelHidden?: boolean;
  value: string;
  options: PolarisSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  error?: string;
}

export function PolarisSelect({
  id,
  label,
  labelHidden = false,
  value,
  options,
  onChange,
  disabled,
  placeholder,
  error,
}: PolarisSelectProps) {
  const ref = useRef<HTMLElement & { value?: string }>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.value !== value) el.value = value;
  }, [value, options]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleChange = (e: Event) => {
      const target = e.currentTarget as (HTMLElement & { value?: string }) | null;
      onChangeRef.current(target?.value ?? '');
    };
    el.addEventListener('change', handleChange);
    el.addEventListener('input', handleChange);
    return () => {
      el.removeEventListener('change', handleChange);
      el.removeEventListener('input', handleChange);
    };
  }, []);

  return (
    <s-select
      ref={ref as never}
      id={id}
      label={label}
      labelAccessibilityVisibility={labelHidden ? 'exclusive' : 'visible'}
      value={value}
      disabled={disabled || undefined}
      placeholder={placeholder}
      error={error}
    >
      {options.map((opt) => (
        <s-option
          key={`${opt.value}::${opt.label}`}
          value={opt.value}
          selected={opt.value === value || undefined}
          disabled={opt.disabled || undefined}
        >
          {opt.label}
        </s-option>
      ))}
    </s-select>
  );
}

export interface PolarisCheckboxProps {
  id?: string;
  label?: string;
  labelHidden?: boolean;
  accessibilityLabel?: string;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function PolarisCheckbox({
  id,
  label,
  labelHidden = false,
  accessibilityLabel,
  checked,
  indeterminate = false,
  disabled,
  onChange,
}: PolarisCheckboxProps) {
  const ref = useRef<HTMLElement & { checked?: boolean; indeterminate?: boolean }>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.checked !== checked) el.checked = checked;
    if (el.indeterminate !== indeterminate) el.indeterminate = indeterminate;
  }, [checked, indeterminate]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleChange = (e: Event) => {
      const target = e.currentTarget as (HTMLElement & { checked?: boolean }) | null;
      onChangeRef.current(Boolean(target?.checked));
    };
    el.addEventListener('change', handleChange);
    return () => {
      el.removeEventListener('change', handleChange);
    };
  }, []);

  return (
    <s-checkbox
      ref={ref as never}
      id={id}
      label={label}
      labelAccessibilityVisibility={labelHidden ? 'exclusive' : 'visible'}
      accessibilityLabel={accessibilityLabel ?? (labelHidden ? label : undefined)}
      checked={checked || undefined}
      indeterminate={indeterminate || undefined}
      disabled={disabled || undefined}
    />
  );
}

export interface PolarisChipProps {
  children: ReactNode;
  removable?: boolean;
  onRemove?: () => void;
  accessibilityLabel?: string;
}

export function PolarisChip({
  children,
  removable,
  onRemove,
  accessibilityLabel,
}: PolarisChipProps) {
  const ref = useRef<HTMLElement>(null);
  const onRemoveRef = useRef(onRemove);
  onRemoveRef.current = onRemove;

  useEffect(() => {
    const el = ref.current;
    if (!el || !removable) return;
    const handleRemove = () => onRemoveRef.current?.();
    el.addEventListener('remove', handleRemove);
    return () => el.removeEventListener('remove', handleRemove);
  }, [removable]);

  return (
    <s-chip
      ref={ref as never}
      removable={removable || undefined}
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </s-chip>
  );
}

export interface PolarisBannerProps {
  tone?: BannerTone;
  heading?: string;
  dismissible?: boolean;
  onDismiss?: () => void;
  action?: {
    content: string;
    onAction: () => void;
  };
  children: ReactNode;
}

export function PolarisBanner({
  tone = 'info',
  heading,
  dismissible,
  onDismiss,
  action,
  children,
}: PolarisBannerProps) {
  const ref = useRef<HTMLElement>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    const el = ref.current;
    if (!el || !onDismiss) return;
    const handleDismiss = () => onDismissRef.current?.();
    el.addEventListener('dismiss', handleDismiss);
    return () => el.removeEventListener('dismiss', handleDismiss);
  }, [onDismiss]);

  return (
    <s-banner
      ref={ref as never}
      tone={tone}
      heading={heading}
      dismissible={(dismissible ?? Boolean(onDismiss)) || undefined}
    >
      {children}
      {action && (
        <s-button slot="secondary-actions" variant="secondary" onClick={action.onAction}>
          {action.content}
        </s-button>
      )}
    </s-banner>
  );
}

export function ProductThumb({
  src,
  alt,
  fallbackIcon = 'image',
}: {
  src?: string | null;
  alt: string;
  fallbackIcon?: IconName;
}) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onError = () => setFailed(true);
    el.addEventListener('error', onError);
    return () => el.removeEventListener('error', onError);
  }, [src, failed]);

  if (!src || failed) {
    return (
      <span className="product-thumb-frame product-thumb-fallback" aria-hidden="true">
        <s-icon type={fallbackIcon} tone="neutral" size="small" />
      </span>
    );
  }

  return (
    <span className="product-thumb-frame">
      <s-thumbnail ref={ref as never} src={src} alt={alt} size="small" loading="lazy" />
    </span>
  );
}

export type PolarisModalElement = HTMLElement & {
  showOverlay?: () => void;
  hideOverlay?: () => void;
};

const MODAL_CLOSE_FALLBACK_MS = 200;

function isPolarisModalOpen(el: HTMLElement): boolean {
  return (
    el.hasAttribute('open') ||
    Boolean(el.shadowRoot?.querySelector('dialog')?.open)
  );
}

export function usePolarisModal({
  id,
  open,
  preventClose = false,
  onClose,
}: {
  id?: string;
  open: boolean;
  preventClose?: boolean;
  onClose: () => void;
}) {
  const rawId = useId();
  const modalId = id?.trim() || `inkbevel-modal-${rawId.replace(/[^A-Za-z0-9_-]/g, '')}`;
  const modalRef = useRef<PolarisModalElement>(null);
  const openRef = useRef(open);
  const preventCloseRef = useRef(preventClose);
  const onCloseRef = useRef(onClose);
  const wasOpenRef = useRef(false);
  const notifiedCloseRef = useRef(false);

  openRef.current = open;
  preventCloseRef.current = preventClose;
  onCloseRef.current = onClose;

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    if (open) {
      wasOpenRef.current = true;
      notifiedCloseRef.current = false;
      el.showOverlay?.();
      return;
    }
    if (!wasOpenRef.current && !isPolarisModalOpen(el)) return;
    wasOpenRef.current = false;
    el.hideOverlay?.();

    const timer = window.setTimeout(() => {
      if (openRef.current || !isPolarisModalOpen(el)) return;
      el.shadowRoot?.querySelector('dialog')?.close();
      el.removeAttribute('open');
      if (
        !document.querySelector('s-modal[open]') &&
        document.body.firstElementChild instanceof HTMLElement &&
        document.body.firstElementChild.style.overflow === 'hidden'
      ) {
        document.body.firstElementChild.style.overflow = '';
        document.body.firstElementChild.style.height = '';
      }
    }, MODAL_CLOSE_FALLBACK_MS);

    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    const handleHide = () => {
      if (!openRef.current) return;
      if (preventCloseRef.current) {
        queueMicrotask(() => {
          if (openRef.current && preventCloseRef.current && !isPolarisModalOpen(el)) {
            el.showOverlay?.();
          }
        });
        return;
      }
      if (notifiedCloseRef.current) return;
      notifiedCloseRef.current = true;
      onCloseRef.current();
    };
    el.addEventListener('hide', handleHide);
    el.addEventListener('afterhide', handleHide);
    return () => {
      el.removeEventListener('hide', handleHide);
      el.removeEventListener('afterhide', handleHide);
      if (openRef.current) el.hideOverlay?.();
    };
  }, []);

  return { modalId, modalRef };
}
