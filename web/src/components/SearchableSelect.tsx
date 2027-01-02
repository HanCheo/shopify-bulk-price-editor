import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocale } from '../lib/i18n';
import { PolarisTextField } from './PolarisPrimitives';

export interface SelectOption {
  value: string;
  label: string;
  keywords?: string;
}

interface BaseProps {
  id?: string;
  label?: string;
  labelHidden?: boolean;
  ariaLabel?: string;
  options: SelectOption[];
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  clearable?: boolean;
  clearValueOnSelect?: boolean;
}

interface SingleProps extends BaseProps {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
  values?: never;
  onChangeValues?: never;
}

interface MultiProps extends BaseProps {
  multiple: true;
  values: string[];
  onChangeValues: (values: string[]) => void;
  value?: never;
  onChange?: never;
}

type Props = SingleProps | MultiProps;

export function SearchableSelect(props: Props) {
  const {
    id,
    label,
    labelHidden = false,
    ariaLabel,
    options,
    placeholder,
    emptyText,
    disabled = false,
    clearable = false,
    clearValueOnSelect = false,
  } = props;
  const isMultiple = props.multiple === true;

  const { t } = useLocale();
  const reactId = useId();
  const listboxId = id ? `${id}-listbox` : `combobox-${reactId}`;
  const resolvedLabel = label ?? ariaLabel ?? t('Select option', '옵션 선택');
  const hideLabel = labelHidden || !label;

  const singleValue = props.multiple === true ? '' : props.value;
  const multiValues = props.multiple === true ? props.values : [];

  const selectedOption = useMemo(
    () => (isMultiple ? null : (options.find((opt) => opt.value === singleValue) ?? null)),
    [isMultiple, options, singleValue],
  );

  const selectedSet = useMemo(() => new Set(multiValues), [multiValues]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const [inputValue, setInputValue] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = isTyping ? inputValue.trim().toLowerCase() : '';
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.keywords ? opt.keywords.toLowerCase().includes(q) : false),
    );
  }, [options, inputValue, isTyping]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setIsTyping(false);
        setInputValue('');
      }
    };
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => document.removeEventListener('mousedown', handleOutsideMouseDown);
  }, [isOpen]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(filtered.length > 0 ? filtered.length - 1 : 0);
    }
  }, [filtered.length, activeIndex]);

  const handlePick = useCallback(
    (selected: string) => {
      if (props.multiple === true) {
        const current = props.values;
        const next = current.includes(selected)
          ? current.filter((item) => item !== selected)
          : [...current, selected];
        props.onChangeValues(next);
        setIsTyping(false);
        setInputValue('');
        setIsOpen(true);
        return;
      }
      props.onChange(selected);
      setIsTyping(false);
      setInputValue('');
      setIsOpen(false);
    },
    [props],
  );

  const handleClear = useCallback(() => {
    if (props.multiple === true) {
      props.onChangeValues([]);
    } else {
      props.onChange('');
    }
    setIsTyping(false);
    setInputValue('');
    setIsOpen(false);
  }, [props]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (disabled) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setActiveIndex(0);
        } else if (filtered.length > 0) {
          setActiveIndex((prev) => (prev + 1) % filtered.length);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setActiveIndex(Math.max(0, filtered.length - 1));
        } else if (filtered.length > 0) {
          setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
        }
      } else if (e.key === 'Enter' && isOpen && filtered.length > 0) {
        e.preventDefault();
        const target = filtered[Math.min(activeIndex, filtered.length - 1)];
        if (target) handlePick(target.value);
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        setIsOpen(false);
        setIsTyping(false);
        setInputValue('');
      }
    },
    [disabled, isOpen, filtered, activeIndex, handlePick],
  );

  const isEmptySingle = !isMultiple && singleValue === '';
  const hasSelection = isMultiple ? multiValues.length > 0 : singleValue !== '';

  const textValue = isTyping
    ? inputValue
    : isMultiple || clearValueOnSelect || isEmptySingle
      ? ''
      : (selectedOption?.label ?? singleValue);

  const resolvedPlaceholder =
    placeholder ?? selectedOption?.label ?? t('Search…', '검색…');

  const activeOptionId =
    isOpen && filtered.length > 0
      ? `${listboxId}-opt-${Math.min(activeIndex, filtered.length - 1)}`
      : undefined;

  return (
    <div
      ref={wrapRef}
      className="searchable-select-wrap"
      role="combobox"
      aria-expanded={isOpen}
      aria-haspopup="listbox"
      aria-controls={listboxId}
      aria-activedescendant={activeOptionId}
      aria-label={resolvedLabel}
    >
      <PolarisTextField
        id={id}
        label={resolvedLabel}
        labelHidden={hideLabel}
        disabled={disabled}
        placeholder={resolvedPlaceholder}
        value={textValue}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          setIsOpen(true);
          setIsTyping(false);
          const initialInput =
            isMultiple || clearValueOnSelect || isEmptySingle
              ? ''
              : (selectedOption?.label ?? '');
          setInputValue(initialInput);
          const idx = !isMultiple
            ? options.findIndex((opt) => opt.value === singleValue)
            : 0;
          setActiveIndex(idx >= 0 ? idx : 0);
        }}
        onBlur={() => {
          window.setTimeout(() => {
            if (!wrapRef.current?.contains(document.activeElement)) {
              setIsOpen(false);
              setIsTyping(false);
              setInputValue('');
            }
          }, 120);
        }}
        onChange={(next) => {
          setInputValue(next);
          setIsTyping(true);
          setIsOpen(true);
          setActiveIndex(0);
        }}
      >
        {clearable && !disabled && hasSelection && (
          <s-button
            slot="accessory"
            variant="tertiary"
            icon="x"
            accessibilityLabel={t('Clear selection', '선택 지우기')}
            onClick={handleClear}
          />
        )}
      </PolarisTextField>

      {isOpen && !disabled && (
        <div
          id={listboxId}
          className="searchable-dropdown"
          role="listbox"
          aria-multiselectable={isMultiple || undefined}
          aria-label={resolvedLabel}
        >
          {filtered.length === 0 ? (
            <div className="searchable-empty">
              {emptyText ?? t('No matching options', '일치하는 항목이 없습니다')}
            </div>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = isMultiple
                ? selectedSet.has(opt.value)
                : !clearValueOnSelect && opt.value === singleValue;
              const isActive = idx === activeIndex;
              return (
                <button
                  key={`${opt.value}-${opt.label}`}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`searchable-option${isActive ? ' searchable-option--active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handlePick(opt.value);
                  }}
                >
                  <span>{opt.label}</span>
                  {isSelected && <s-icon type="check" size="small" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
