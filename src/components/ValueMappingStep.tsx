"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Card,
  Stack,
  Group,
  Text,
  Title,
  Badge,
  Button,
  Select,
  Box,
  Flex,
  Paper,
  ScrollArea,
  ThemeIcon,
} from "@mantine/core";
import {
  IconSparkles,
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconAlertTriangle,
} from "@tabler/icons-react";
import { Z_INDEX } from "../constants";
import { Providers } from "../provider/Providers";
import { LanguageContext, useLanguage, useLanguageOf } from "../provider/LanguageContext";
import type { LanguageProps } from "../provider/LanguageContext";
import type { UniqueValueBucket, ValueMappingSuggestion } from "../utils/valueMapping";
import { suggestValueMapping } from "../utils/valueMapping";

const selectComboboxProps = { withinPortal: true, zIndex: Z_INDEX.SELECT_COMBOBOX } as const;

export interface ValueMappingStepProps extends LanguageProps {
  buckets: UniqueValueBucket[];
  initialMappings?: Record<string, Record<string, string>>;
  onChange: (mappings: Record<string, Record<string, string>>) => void;
  onBack: () => void;
  onContinue: () => void;
  theme?: "light" | "dark";
}

interface BucketState {
  fieldKey: string;
  selections: Record<string, string | null>;
  suggestions: Record<string, ValueMappingSuggestion>;
}

function buildInitialState(
  buckets: UniqueValueBucket[],
  initial?: Record<string, Record<string, string>>
): Record<string, BucketState> {
  const state: Record<string, BucketState> = {};
  for (const b of buckets) {
    const selections: Record<string, string | null> = {};
    const suggestions: Record<string, ValueMappingSuggestion> = {};
    for (const v of b.values) {
      const initialPick = initial?.[b.fieldKey]?.[v.value];
      const sug = suggestValueMapping(v.value, b.enumValues);
      suggestions[v.value] = sug;
      selections[v.value] = initialPick ?? null;
    }
    state[b.fieldKey] = { fieldKey: b.fieldKey, selections, suggestions };
  }
  return state;
}

function confidenceTone(c: number) {
  if (c >= 0.9) return { color: "teal", text: "valuesHigh" } as const;
  if (c >= 0.75) return { color: "yellow", text: "valuesMedium" } as const;
  return { color: "orange", text: "valuesLow" } as const;
}

function ValueMappingStepInner({
  buckets,
  initialMappings,
  onChange,
  onBack,
  onContinue,
}: ValueMappingStepProps) {
  const { say } = useLanguage();
  const [state, setState] = useState<Record<string, BucketState>>(() =>
    buildInitialState(buckets, initialMappings)
  );

  useEffect(() => {
    setState(buildInitialState(buckets, initialMappings));
  }, [buckets, initialMappings]);

  const totals = useMemo(() => {
    let total = 0;
    let resolved = 0;
    let suggested = 0;
    for (const b of buckets) {
      for (const v of b.values) {
        total++;
        const picked = state[b.fieldKey]?.selections[v.value];
        if (picked) resolved++;
        const sug = state[b.fieldKey]?.suggestions[v.value];
        if (sug?.target && sug.confidence >= 0.75) suggested++;
      }
    }
    return { total, resolved, suggested, remaining: total - resolved };
  }, [buckets, state]);

  const emit = (next: Record<string, BucketState>) => {
    const out: Record<string, Record<string, string>> = {};
    for (const fieldKey of Object.keys(next)) {
      const sel = next[fieldKey].selections;
      const cleaned: Record<string, string> = {};
      for (const k of Object.keys(sel)) {
        const v = sel[k];
        if (v) cleaned[k] = v;
      }
      if (Object.keys(cleaned).length) out[fieldKey] = cleaned;
    }
    onChange(out);
  };

  const commit = (next: Record<string, BucketState>) => {
    setState(next);
    emit(next);
  };

  const updateSelection = (fieldKey: string, source: string, target: string | null) => {
    const bucket = state[fieldKey];
    commit({ ...state, [fieldKey]: { ...bucket, selections: { ...bucket.selections, [source]: target } } });
  };

  const withSuggestions = (bucket: BucketState): BucketState => {
    const selections = { ...bucket.selections };
    for (const [source, sug] of Object.entries(bucket.suggestions)) {
      if (sug.target && sug.confidence >= 0.75 && !selections[source]) selections[source] = sug.target;
    }
    return { ...bucket, selections };
  };

  const applyAllSuggestions = () =>
    commit(Object.fromEntries(Object.entries(state).map(([key, b]) => [key, withSuggestions(b)])));

  const applyBucketSuggestions = (fieldKey: string) =>
    commit({ ...state, [fieldKey]: withSuggestions(state[fieldKey]) });

  return (
    <Stack gap="md" p="lg" style={{ maxWidth: 980, margin: "0 auto" }}>
      <Group justify="space-between" align="flex-start">
        <Box>
          <Title order={3} mb={4} style={{ letterSpacing: "-0.01em" }}>
            {say("valuesTitle")}
          </Title>
          <Text size="sm" c="var(--ff-text-muted)">
            {say("valuesHelp")}
          </Text>
        </Box>
        <Button
          leftSection={<IconSparkles size={16} />}
          className="ff-btn-primary"
          onClick={applyAllSuggestions}
          disabled={totals.suggested === 0}
        >
          {say("valuesApply", { count: totals.suggested })}
        </Button>
      </Group>

      <Paper withBorder radius="md" p="md" bg="var(--ff-bg-subtle)" className="ff-card">
        <Group gap="xl">
          <Stat label={say("valuesUnique")} value={String(totals.total)} />
          <Stat label={say("valuesResolved")} value={`${totals.resolved} / ${totals.total}`} accent={totals.resolved === totals.total ? "teal" : undefined} />
          <Stat label={say("valuesSuggested")} value={String(totals.suggested)} />
        </Group>
      </Paper>

      <Stack gap="md">
        {buckets.map((bucket) => {
          const bState = state[bucket.fieldKey];
          if (!bState) return null;
          const enumOptions = bucket.enumValues.map((e) => ({ value: e, label: e }));
          const bucketResolved = Object.values(bState.selections).filter(Boolean).length;
          const bucketSuggestable = bucket.values.filter((v) => {
            const sug = bState.suggestions[v.value];
            return sug?.target && sug.confidence >= 0.75 && !bState.selections[v.value];
          }).length;
          return (
            <Card
              key={bucket.fieldKey}
              withBorder
              radius="md"
              padding="lg"
              className="ff-card"
            >
              <Group justify="space-between" mb="md">
                <Box>
                  <Group gap={8}>
                    <Title order={5}>{bucket.fieldLabel}</Title>
                    <Badge color="gray" variant="light" size="sm">
                      {say("valuesUnmatched", { count: bucket.values.length })}
                    </Badge>
                    {bucketResolved === bucket.values.length && (
                      <Badge color="teal" variant="light" size="sm" leftSection={<IconCheck size={12} />}>
                        {say("valuesFieldResolved")}
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="var(--ff-text-muted)" mt={4}>
                    {say("valuesTargets", { values: bucket.enumValues.join(say("separator")) })}
                  </Text>
                </Box>
                {bucketSuggestable > 0 && (
                  <Button
                    size="xs"
                    className="ff-btn-secondary"
                    leftSection={<IconSparkles size={14} />}
                    onClick={() => applyBucketSuggestions(bucket.fieldKey)}
                  >
                    {say("valuesApply", { count: bucketSuggestable })}
                  </Button>
                )}
              </Group>

              <ScrollArea.Autosize mah={360} type="auto">
                <Stack gap="xs">
                  {bucket.values.map((v) => {
                    const sug = bState.suggestions[v.value];
                    const selected = bState.selections[v.value];
                    const tone = confidenceTone(sug?.confidence ?? 0);
                    return (
                      <Flex
                        key={v.value}
                        align="center"
                        gap="md"
                        p="sm"
                        style={{
                          borderRadius: 8,
                          border: "1px solid var(--ff-border)",
                          background: selected ? "var(--ff-bg-subtle)" : "var(--ff-bg)",
                        }}
                      >
                        <Box style={{ flex: "0 0 240px" }}>
                          <Text size="sm" fw={500} truncate>
                            {v.value}
                          </Text>
                          <Text size="xs" c="var(--ff-text-muted)">
                            {say("valuesRows", { count: v.count })}
                          </Text>
                        </Box>

                        <Box style={{ flex: "0 0 32px", color: "var(--ff-text-muted)" }}>
                          <IconArrowRight size={16} />
                        </Box>

                        <Box style={{ flex: 1 }}>
                          <Select
                            value={selected ?? null}
                            onChange={(val) => updateSelection(bucket.fieldKey, v.value, val)}
                            data={enumOptions}
                            placeholder={say("valuesChoose")}
                            clearable
                            searchable
                            nothingFoundMessage={say("valuesNotFound")}
                            comboboxProps={selectComboboxProps}
                            size="sm"
                            aria-label={say("valuesTarget", { value: v.value })}
                            classNames={{ input: "ff-input", dropdown: "ff-dropdown" }}
                          />
                        </Box>

                        <Box style={{ flex: "0 0 130px", textAlign: "right" }}>
                          {sug?.target ? (
                            <Group gap={6} justify="flex-end" wrap="nowrap">
                              {selected ? (
                                <ThemeIcon size="sm" radius="xl" color="teal" variant="light">
                                  <IconCheck size={12} />
                                </ThemeIcon>
                              ) : sug.confidence < 0.75 ? (
                                <ThemeIcon size="sm" radius="xl" color="orange" variant="light">
                                  <IconAlertTriangle size={12} />
                                </ThemeIcon>
                              ) : null}
                              <Badge color={tone.color} variant="light" size="sm">
                                {say(tone.text, { percent: Math.round((sug.confidence ?? 0) * 100) })}
                              </Badge>
                            </Group>
                          ) : (
                            <Badge color="red" variant="light" size="sm">
                              {say("valuesNoMatch")}
                            </Badge>
                          )}
                        </Box>
                      </Flex>
                    );
                  })}
                </Stack>
              </ScrollArea.Autosize>
            </Card>
          );
        })}
      </Stack>

      <Group justify="space-between" mt="md">
        <Button
          className="ff-btn-secondary"
          leftSection={<IconArrowLeft size={16} />}
          onClick={onBack}
        >
          {say("valuesBack")}
        </Button>
        <Button
          className="ff-btn-primary"
          rightSection={<IconArrowRight size={16} />}
          onClick={onContinue}
        >
          {say("valuesContinue")}
        </Button>
      </Group>
    </Stack>
  );
}

/** Stand-alone screen for matching file values to enum values. */
export function ValueMappingStep(props: ValueMappingStepProps) {
  return (
    <LanguageContext.Provider value={useLanguageOf(props)}>
      <Providers colorScheme={props.theme}>
        <ValueMappingStepInner {...props} />
      </Providers>
    </LanguageContext.Provider>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <Box>
      <Text size="xs" c="var(--ff-text-muted)" tt="uppercase" fw={600} style={{ letterSpacing: "0.05em" }}>
        {label}
      </Text>
      <Text fw={700} size="lg" c={accent}>
        {value}
      </Text>
    </Box>
  );
}
