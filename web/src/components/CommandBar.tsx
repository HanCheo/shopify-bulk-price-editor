import { useEffect, useState } from 'react';
import {
  Badge,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Icon,
  InlineStack,
  Popover,
  Text,
  TextField,
} from '@shopify/polaris';
import { CodeIcon, QuestionCircleIcon, SaveIcon, XSmallIcon } from '@shopify/polaris-icons';
import {
  COMMAND_PRESETS,
  LIVE_STARTER_PRESETS,
  MAX_USER_PRESETS,
  loadUserPresets,
  parseQuickCommand,
  saveUserPresets,
  type ParsedCommand,
  type UserPricePreset,
} from '../lib/commandParser';
import { useLocale } from '../lib/i18n';
import type { FilterSpec, PriceRule, ProductVariant, TagRule } from '../types';

interface Props {
  shop: string;
  mode: 'live' | 'sandbox';
  variants: ProductVariant[];
  currentFilter: FilterSpec;
  currentRule: PriceRule;
  currentTagRule: TagRule | null;
  currentSummary: string;
  defaultPresetName: string;
  onParseApply: (parsed: ParsedCommand, rawCommand: string) => void;
  onApplyPreset: (preset: UserPricePreset) => void;
}

export function CommandBar({
  shop,
  mode,
  variants,
  currentFilter,
  currentRule,
  currentTagRule,
  currentSummary,
  defaultPresetName,
  onParseApply,
  onApplyPreset,
}: Props) {
  const { lang, t } = useLocale();
  const [command, setCommand] = useState('');
  const [lastTokens, setLastTokens] = useState<string[]>([]);
  const [unmatchedCommand, setUnmatchedCommand] = useState(false);
  const [loadedPresetName, setLoadedPresetName] = useState<string | null>(null);
  const [userPresets, setUserPresets] = useState<UserPricePreset[]>(() => loadUserPresets(shop));
  const [saveOpen, setSaveOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setUserPresets(loadUserPresets(shop));
  }, [shop]);

  function executeCommand(text: string) {
    if (!text.trim()) return;
    const parsed = parseQuickCommand(text, variants, lang);
    setLoadedPresetName(null);
    setLastTokens(parsed.matchedTokens);
    setUnmatchedCommand(parsed.matchedTokens.length === 0);
    if (parsed.matchedTokens.length > 0) {
      onParseApply(parsed, text.trim());
    }
  }

  function openSavePopover() {
    setPresetName(defaultPresetName.slice(0, 48));
    setSaveError(null);
    setSaveOpen(true);
  }

  function handleSavePreset() {
    const trimmed = presetName.trim();
    if (!trimmed) {
      setSaveError(t('Enter a preset name.', '프리셋 이름을 입력하세요.'));
      return;
    }

    const existingIdx = userPresets.findIndex(
      (p) => p.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (existingIdx === -1 && userPresets.length >= MAX_USER_PRESETS) {
      setSaveError(
        t(
          `Up to ${MAX_USER_PRESETS} presets allowed. Delete one to save a new preset.`,
          `프리셋은 최대 ${MAX_USER_PRESETS}개까지 저장할 수 있습니다. 기존 프리셋을 삭제한 뒤 저장하세요.`,
        ),
      );
      return;
    }

    const entry: UserPricePreset = {
      id: existingIdx >= 0 ? userPresets[existingIdx].id : `preset_${Date.now()}`,
      name: trimmed,
      filter: { ...currentFilter, tags: [...currentFilter.tags] },
      rule: { ...currentRule },
      tagRule: currentTagRule ? { ...currentTagRule } : null,
      command: command.trim() || undefined,
    };

    const next =
      existingIdx >= 0
        ? [entry, ...userPresets.filter((_, idx) => idx !== existingIdx)]
        : [entry, ...userPresets];

    setUserPresets(next);
    saveUserPresets(shop, next);
    setLoadedPresetName(entry.name);
    setLastTokens([]);
    setUnmatchedCommand(false);
    setSaveError(null);
    setSaveOpen(false);
  }

  function handleLoadUserPreset(preset: UserPricePreset) {
    setCommand(preset.command ?? '');
    setLastTokens([]);
    setUnmatchedCommand(false);
    setLoadedPresetName(preset.name);
    onApplyPreset(preset);
  }

  function handleDeleteUserPreset(id: string) {
    const target = userPresets.find((p) => p.id === id);
    const next = userPresets.filter((p) => p.id !== id);
    setUserPresets(next);
    saveUserPresets(shop, next);
    if (target && loadedPresetName === target.name) {
      setLoadedPresetName(null);
    }
  }

  const starterPresets =
    mode === 'sandbox'
      ? COMMAND_PRESETS
      : userPresets.length === 0
        ? LIVE_STARTER_PRESETS
        : [];

  return (
    <div className="admin-command-strip">
      <InlineStack gap="200" align="space-between" blockAlign="center" wrap>
        <InlineStack gap="150" blockAlign="center" wrap={false}>
          <div
            style={{ width: 360, maxWidth: '100%' }}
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
                'Quick command: "20% off, round .99, min 25% margin"',
                '빠른 명령어: "20% 할인, 끝자리 900, 최소 마진 25%"',
              )}
              value={command}
              onChange={(val) => {
                setCommand(val);
                if (unmatchedCommand) setUnmatchedCommand(false);
              }}
              connectedRight={
                <Button disabled={!command.trim()} onClick={() => executeCommand(command)}>
                  {t('Load', '불러오기')}
                </Button>
              }
            />
          </div>

          <Popover
            active={helpOpen}
            activator={
              <Button
                size="micro"
                icon={QuestionCircleIcon}
                accessibilityLabel={t('Quick command syntax guide', '빠른 명령어 문법 안내')}
                onClick={() => setHelpOpen((prev) => !prev)}
              />
            }
            onClose={() => setHelpOpen(false)}
          >
            <Box padding="300" maxWidth="340px">
              <BlockStack gap="150">
                <Text as="h3" variant="headingXs">
                  {t('Quick command syntax (EN / KO)', '빠른 명령어 문법 (한국어 / 영문)')}
                </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  {t(
                    'Loads matching filters and rules into the form without editing store prices yet.',
                    '스토어 가격을 바로 바꾸지 않고 아래 필터와 규칙 입력란만 채웁니다.',
                  )}
                </Text>
                <BlockStack gap="100">
                  <Text as="p" variant="bodySm">
                    <span className="mono">{t('20% off', '20% 할인')}</span> /{' '}
                    <span className="mono">{t('+10%', '10% 인상')}</span> /{' '}
                    <span className="mono">{t('+$12', '+3000원')}</span> /{' '}
                    <span className="mono">{t('set $34.99', '고정가 29900원')}</span>
                  </Text>
                  <Text as="p" variant="bodySm">
                    <span className="mono">{t('round .99', '끝자리 900')}</span> /{' '}
                    <span className="mono">{t('.95', '끝자리 500')}</span> /{' '}
                    <span className="mono">{t('.00', '100 단위')}</span>
                  </Text>
                  <Text as="p" variant="bodySm">
                    <span className="mono">{t('min 25% margin', '최소 마진 25%')}</span> /{' '}
                    <span className="mono">{t('no margin', '마진 끄기')}</span>{' '}
                    {t('(add "skip" to skip instead of clamp)', '("건너뛰기" 추가 시 제외 모드)')}
                  </Text>
                  <Text as="p" variant="bodySm">
                    <span className="mono">{t('move compare-at', '비교가 이동')}</span> /{' '}
                    <span className="mono">{t('clear compare-at', '비교가 삭제')}</span> /{' '}
                    <span className="mono">{t('compare-at +20%', '비교가 +20%')}</span>
                  </Text>
                  <Text as="p" variant="bodySm">
                    <span className="mono">{t('add tag sale', '태그 추가 sale')}</span> /{' '}
                    <span className="mono">{t('remove tag clearance', '태그 삭제 clearance')}</span>
                  </Text>
                </BlockStack>
              </BlockStack>
            </Box>
          </Popover>
        </InlineStack>

        <InlineStack align="start" gap="150" blockAlign="center" wrap>
          <Popover
            active={saveOpen}
            activator={
              <Button size="micro" icon={SaveIcon} onClick={openSavePopover}>
                {t('Save preset', '프리셋 저장')}
              </Button>
            }
            onClose={() => setSaveOpen(false)}
          >
            <Box padding="300" minWidth="280px" maxWidth="320px">
              <BlockStack gap="200">
                <Text as="h3" variant="headingXs">
                  {t('Save current filter & rule', '현재 필터·규칙 프리셋 저장')}
                </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  {currentSummary}
                </Text>
                <div
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSavePreset();
                    }
                  }}
                >
                  <TextField
                    label={t('Preset name', '프리셋 이름')}
                    autoComplete="off"
                    maxLength={48}
                    value={presetName}
                    error={saveError ?? undefined}
                    onChange={(val) => {
                      setPresetName(val);
                      if (saveError) setSaveError(null);
                    }}
                  />
                </div>
                <InlineStack align="end" gap="200">
                  <Button size="slim" onClick={() => setSaveOpen(false)}>
                    {t('Cancel', '취소')}
                  </Button>
                  <Button size="slim" variant="primary" onClick={handleSavePreset}>
                    {t('Save', '저장')}
                  </Button>
                </InlineStack>
              </BlockStack>
            </Box>
          </Popover>

          {userPresets.map((preset) => (
            <ButtonGroup key={preset.id} variant="segmented">
              <Button size="micro" onClick={() => handleLoadUserPreset(preset)}>
                {preset.name}
              </Button>
              <Button
                size="micro"
                icon={XSmallIcon}
                accessibilityLabel={t(
                  `Delete preset ${preset.name}`,
                  `${preset.name} 프리셋 삭제`,
                )}
                onClick={() => handleDeleteUserPreset(preset.id)}
              />
            </ButtonGroup>
          ))}

          {starterPresets.map((p) => (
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

          {loadedPresetName && (
            <Badge tone="success">
              {`${t('Preset:', '프리셋:')} ${loadedPresetName}`}
            </Badge>
          )}
          {lastTokens.length > 0 && (
            <Badge tone="info">
              {`${t('Parsed:', '해석:')} ${lastTokens.join(' · ')}`}
            </Badge>
          )}
          {unmatchedCommand && (
            <Badge tone="warning">
              {t(
                'No rule recognized — check syntax (?) or fill form below',
                '인식된 규칙이 없습니다 — 문법(?)을 확인하거나 아래 폼을 직접 입력하세요',
              )}
            </Badge>
          )}
        </InlineStack>
      </InlineStack>
    </div>
  );
}
