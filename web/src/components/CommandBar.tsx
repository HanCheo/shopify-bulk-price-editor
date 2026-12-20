import { useState } from 'react';
import { Terminal, CornerDownLeft } from 'lucide-react';
import { COMMAND_PRESETS, parseQuickCommand, type ParsedCommand } from '../lib/commandParser';
import type { ProductVariant } from '../types';

interface Props {
  variants: ProductVariant[];
  onParseApply: (parsed: ParsedCommand, rawCommand: string) => void;
}

export function CommandBar({ variants, onParseApply }: Props) {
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
            aria-label="Deterministic quick-rule command bar"
            placeholder='Quick command: e.g. "20% off Winter, round .99, min 25% margin, add tag winter-sale"'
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
          Load Rule
        </button>
      </div>

      <div className="preset-row">
        <span className="preset-label">Presets:</span>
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
            Parsed: {lastTokens.join(' · ')}
          </span>
        )}
      </div>
    </div>
  );
}
