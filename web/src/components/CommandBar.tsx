import { useState } from 'react';
import { Terminal, CornerDownLeft } from 'lucide-react';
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
    <div className="command-bar">
      <div className="command-row">
        <div className="input-icon-wrap command-input-wrap">
          <Terminal size={14} className="input-icon" aria-hidden="true" />
          <input
            className="input with-icon mono"
            type="text"
            aria-label={t('Deterministic quick-rule command bar', '빠른 규칙 입력창')}
            placeholder={t(
              'Quick command: e.g. "20% off Winter, round .99, min 25% margin, add tag winter-sale"',
              '빠른 명령어: 예) "20% off Winter, round .99, min 25% margin, add tag winter-sale"',
            )}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                executeCommand(command);
              }
            }}
          />
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!command.trim()}
          onClick={() => executeCommand(command)}
        >
          <CornerDownLeft size={14} aria-hidden="true" />
          {t('Load Rule', '규칙 불러오기')}
        </button>
      </div>

      <div className="preset-row">
        <span className="preset-label">{t('Presets:', '프리셋:')}</span>
        {COMMAND_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            className="preset-chip"
            onClick={() => {
              setCommand(p.command);
              executeCommand(p.command);
            }}
          >
            {p.label}
          </button>
        ))}
        {lastTokens.length > 0 && (
          <span className="parsed-summary">
            {t('Parsed:', '해석됨:')} {lastTokens.join(' · ')}
          </span>
        )}
      </div>
    </div>
  );
}
