import { useState } from 'react';
import { Badge, Button, Icon, InlineStack, TextField } from '@shopify/polaris';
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
    <div className="admin-command-strip">
      <InlineStack gap="200" align="space-between" blockAlign="center" wrap>
        <div
          style={{ flex: '1 1 360px', minWidth: 220 }}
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
              'Quick command: "20% off Winter, round .99, min 25% margin"',
              '빠른 명령어: "20% off Winter, round .99, min 25% margin"',
            )}
            value={command}
            onChange={setCommand}
            connectedRight={
              <Button
                disabled={!command.trim()}
                onClick={() => executeCommand(command)}
              >
                {t('Load', '적용')}
              </Button>
            }
          />
        </div>

        <InlineStack align="start" gap="150" blockAlign="center" wrap>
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
          {lastTokens.length > 0 && (
            <Badge tone="info">
              {`${t('Parsed:', '해석:')} ${lastTokens.join(' · ')}`}
            </Badge>
          )}
        </InlineStack>
      </InlineStack>
    </div>
  );
}
