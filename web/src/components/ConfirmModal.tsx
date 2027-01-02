import { useEffect, useRef } from 'react';
import { useLocale } from '../lib/i18n';
import { PolarisBanner } from './PolarisPrimitives';

interface Props {
  open: boolean;
  title: string;
  summaryLines: string[];
  bulletItems?: string[];
  warningText?: string;
  errorText?: string;
  confirmLabel: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

type ModalEl = HTMLElement & {
  showOverlay?: () => void;
  hideOverlay?: () => void;
};

export function ConfirmModal({
  open,
  title,
  summaryLines,
  bulletItems,
  warningText,
  errorText,
  confirmLabel,
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useLocale();
  const modalRef = useRef<ModalEl>(null);
  const openRef = useRef(open);
  const onCancelRef = useRef(onCancel);
  openRef.current = open;
  onCancelRef.current = onCancel;

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    if (open) {
      el.showOverlay?.();
    } else {
      el.hideOverlay?.();
    }
  }, [open]);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    const handleHide = () => {
      if (openRef.current) onCancelRef.current();
    };
    el.addEventListener('hide', handleHide);
    return () => el.removeEventListener('hide', handleHide);
  }, []);

  return (
    <s-modal ref={modalRef as never} heading={title}>
      <s-stack direction="block" gap="base">
        {errorText && (
          <PolarisBanner tone="critical">
            <s-paragraph>{errorText}</s-paragraph>
          </PolarisBanner>
        )}
        {warningText && (
          <PolarisBanner tone="warning">
            <s-paragraph>{warningText}</s-paragraph>
          </PolarisBanner>
        )}
        <s-stack direction="block" gap="small-200">
          {summaryLines.map((line, idx) => (
            <s-paragraph key={idx}>{line}</s-paragraph>
          ))}
        </s-stack>
        {bulletItems && bulletItems.length > 0 && (
          <s-unordered-list>
            {bulletItems.map((item, idx) => (
              <s-list-item key={idx}>{item}</s-list-item>
            ))}
          </s-unordered-list>
        )}
      </s-stack>

      <s-button
        slot="secondary-actions"
        variant="secondary"
        disabled={loading || undefined}
        onClick={onCancel}
      >
        {t('Cancel', '취소')}
      </s-button>
      <s-button
        slot="primary-action"
        variant="primary"
        tone={destructive ? 'critical' : 'auto'}
        loading={loading || undefined}
        onClick={() => {
          void onConfirm();
        }}
      >
        {confirmLabel}
      </s-button>
    </s-modal>
  );
}
