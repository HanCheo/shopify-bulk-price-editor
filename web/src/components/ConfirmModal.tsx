import { Banner, BlockStack, Modal, Text } from '@shopify/polaris';
import { useLocale } from '../lib/i18n';

interface Props {
  open: boolean;
  title: string;
  summaryLines: string[];
  warningText?: string;
  confirmLabel: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  summaryLines,
  warningText,
  confirmLabel,
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useLocale();

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      primaryAction={{
        content: confirmLabel,
        onAction: () => {
          void onConfirm();
        },
        destructive,
        loading,
      }}
      secondaryActions={[
        {
          content: t('Cancel', '취소'),
          onAction: onCancel,
          disabled: loading,
        },
      ]}
    >
      <Modal.Section>
        <BlockStack gap="300">
          {warningText && (
            <Banner tone="warning">
              <p>{warningText}</p>
            </Banner>
          )}
          <BlockStack gap="150">
            {summaryLines.map((line, idx) => (
              <Text key={idx} as="p" variant="bodyMd">
                {line}
              </Text>
            ))}
          </BlockStack>
        </BlockStack>
      </Modal.Section>
    </Modal>
  );
}
