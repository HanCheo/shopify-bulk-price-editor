import { useState } from 'react';
import { Badge, BlockStack, Button, Card, Icon, InlineStack, Text, TextField } from '@shopify/polaris';
import { CodeIcon } from '@shopify/polaris-icons';
import { COMMAND_PRESETS, parseQuickCommand, type ParsedCommand } from '../lib/commandParser';
import { useLocale } from '../lib/i18n';
import type { ProductVariant } from '../types';

interface Props {
  variants: ProductVariant[];
  onParseApply: (parsed: ParsedCommand, rawCommand: string) => void;
}

export function CommandBar({ variants, onParseApply }: Props) {
  const { t } = useLocale();
  const [command, setCommand] = useState('');
  const [lastTokens, setLastTokens] = useState<string[]>([]);

  function executeCommand(text: string) {
    if (!text.trim()) return;
    const parsed = parseQuickCommand(text, variants);
    setLastTokens(parsed.matchedTokens);
    onParseApply(parsed, text.trim());
  }

  return (
    <Card>
      <BlockStack gap="300">
        <div
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              executeCommand(command);
            }
          }}
        >
          <TextField
            label={t('Quick rule command', '빠른 규칙 명령어')}
            labelHidden
            autoComplete="off"
            prefix={<Icon source={CodeIcon} tone="subdued" />}
            placeholder={t(
              'Quick command: e.g. "20% off Winter, round .99, min 25% margin, add tag winter-sale"',
              '빠른 명령어: 예) "20% off Winter, round .99, min 25% margin, add tag winter-sale"',
            )}
            value={command}
            onChange={setCommand}
            connectedRight={
              <Button
                variant="primary"
                disabled={!command.trim()}
                onClick={() => executeCommand(command)}
              >
                {t('Load rule', '규칙 불러오기')}
              </Button>
            }
          />
        </div>

        <InlineStack gap="200" align="space-between" blockAlign="center" wrap>
          <InlineStack align="start" gap="200" blockAlign="center" wrap>
            <Text as="span" variant="bodySm" tone="subdued">
              {t('Presets:', '프리셋:')}
            </Text>
            {COMMAND_PRESETS.map((p) => (
              <Button
                key={p.label}
                size="micro"
                onClick={() => {
                  setCommand(p.command);
                  executeCommand(p.command);
                }}
              >
                {p.label}
              </Button>
            ))}
          </InlineStack>

          {lastTokens.length > 0 && (
            <Badge tone="info">
              {`${t('Parsed:', '해석됨:')} ${lastTokens.join(' · ')}`}
            </Badge>
          )}
        </InlineStack>
      </BlockStack>
    </Card>
  );
}
