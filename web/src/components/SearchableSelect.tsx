import { useCallback, useMemo, useState } from 'react';
import { Combobox, Icon, Listbox, Select } from '@shopify/polaris';
import { SearchIcon } from '@shopify/polaris-icons';
import { useLocale } from '../lib/i18n';

export interface SelectOption {
  value: string;
  label: string;
  keywords?: string;
}

interface Props {
  id?: string;
  label?: string;
  labelHidden?: boolean;
  ariaLabel?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  clearable?: boolean;
  clearValueOnSelect?: boolean;
}

export function SearchableSelect({
  id,
  label,
  labelHidden = false,
  ariaLabel,
  options,
  value,
  onChange,
  placeholder,
  emptyText,
  disabled = false,
  clearable = false,
  clearValueOnSelect = false,
}: Props) {
  const { t } = useLocale();
  const resolvedLabel = label ?? ariaLabel ?? t('Select option', '옵션 선택');
  const hideLabel = labelHidden || !label;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);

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

  const handleSelect = useCallback(
    (selected: string) => {
      onChange(selected);
      setIsTyping(false);
      setInputValue('');
    },
    [onChange],
  );

  // Use native Polaris Select for short static option lists
  if (!clearValueOnSelect && options.length <= 8) {
    return (
      <Select
        id={id}
        label={resolvedLabel}
        labelHidden={hideLabel}
        disabled={disabled}
        value={value}
        options={options.map((opt) => ({ value: opt.value, label: opt.label }))}
        onChange={onChange}
      />
    );
  }

  const textValue = isTyping
    ? inputValue
    : clearValueOnSelect
      ? ''
      : (selectedOption?.label ?? '');

  return (
    <Combobox
      activator={
        <Combobox.TextField
          id={id}
          label={resolvedLabel}
          labelHidden={hideLabel}
          autoComplete="off"
          disabled={disabled}
          prefix={clearValueOnSelect ? <Icon source={SearchIcon} tone="subdued" /> : undefined}
          placeholder={placeholder ?? selectedOption?.label ?? t('Search…', '검색…')}
          value={textValue}
          clearButton={clearable && !disabled && value !== ''}
          onClearButtonClick={() => {
            onChange('');
            setIsTyping(false);
            setInputValue('');
          }}
          onFocus={() => {
            setIsTyping(false);
            setInputValue(clearValueOnSelect ? '' : (selectedOption?.label ?? ''));
          }}
          onBlur={() => {
            setIsTyping(false);
            setInputValue('');
          }}
          onChange={(next) => {
            setInputValue(next);
            setIsTyping(true);
          }}
        />
      }
    >
      <Listbox onSelect={handleSelect}>
        {filtered.length === 0 ? (
          <Listbox.Option value="__empty__" disabled>
            {emptyText ?? t('No matching options', '일치하는 항목이 없습니다')}
          </Listbox.Option>
        ) : (
          filtered.map((opt) => (
            <Listbox.Option
              key={`${opt.value}-${opt.label}`}
              value={opt.value}
              selected={!clearValueOnSelect && opt.value === value}
            >
              {opt.label}
            </Listbox.Option>
          ))
        )}
      </Listbox>
    </Combobox>
  );
}
