import { useLocale } from '../lib/i18n';
import { PolarisBanner, usePolarisModal } from './PolarisPrimitives';

interface Props {
  id?: string;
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

export function ConfirmModal({
  id,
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
  const { modalId, modalRef } = usePolarisModal({
    id,
    open,
    preventClose: loading,
    onClose: onCancel,
  });

  return (
    <s-modal ref={modalRef as never} id={modalId} heading={title}>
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
        onClick={() => {
          if (!loading) onCancel();
        }}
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
