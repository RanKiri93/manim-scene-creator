import { describe, expect, it } from 'vitest';
import { AGENT_CHAT_RESPONSE_JSON_SCHEMA } from '../types';
import { GEMINI_RESPONSE_SCHEMA } from './gemini';

describe('camera provider schema parity', () => {
  it('declares the camera target and destination fields in canonical and Gemini item schemas', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[] };
    const canonicalCreate = actionItems.anyOf[0]!.properties.item!.properties!;
    const geminiItem = (GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.item.properties as Record<string, unknown>);
    const canonicalUpdate = actionItems.anyOf[1]!.properties.updates!.properties!;
    const geminiUpdate = (GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.updates.properties as Record<string, unknown>);
    for (const field of ['targetMode', 'targetId', 'region', 'targetFrameId', 'targetWidth', 'offsetX', 'offsetY', 'startTime', 'duration']) {
      expect(canonicalCreate).toHaveProperty(field);
      expect(geminiItem).toHaveProperty(field);
    }
    for (const field of ['targetMode', 'targetId', 'region', 'targetFrameId', 'targetWidth', 'offsetX', 'offsetY', 'startTime', 'duration']) {
      expect(canonicalUpdate).toHaveProperty(field);
      expect(geminiUpdate).toHaveProperty(field);
    }
    expect(AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items.anyOf).toHaveLength(6); // CREATE, UPDATE, DELETE, TIMELINE, AUDIO, FRAME
  });
});

describe('text line provider schema parity', () => {
  it('declares baseDir and englishFont in canonical and Gemini create and update schemas', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[] };
    const schemas = [
      actionItems.anyOf[0]!.properties.item!.properties!,
      actionItems.anyOf[1]!.properties.updates!.properties!,
      GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.item.properties as Record<string, unknown>,
      GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.updates.properties as Record<string, unknown>,
    ];
    for (const schema of schemas) {
      expect(schema).toHaveProperty('baseDir');
      expect(schema).toHaveProperty('englishFont');
    }
  });

  it('declares the screen pin and the proof-scene fields identically in canonical and Gemini create and update schemas', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[] };
    const canonicalCreate = actionItems.anyOf[0]!.properties.item!.properties!;
    const canonicalUpdate = actionItems.anyOf[1]!.properties.updates!.properties!;
    const geminiItem = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.item.properties as Record<string, unknown>;
    const geminiUpdate = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.updates.properties as Record<string, unknown>;
    const fields = ['pinnedToScreen', 'raw', 'font', 'label', 'layer', 'posSteps', 'segments', 'frameId', 'targetIds', 'buff', 'runTime', 'fontSize', 'color'];
    for (const field of fields) {
      for (const schema of [canonicalCreate, canonicalUpdate, geminiItem, geminiUpdate]) expect(schema).toHaveProperty(field);
      // Same declaration in both providers, so one cannot drift from the other.
      expect(geminiItem[field]).toEqual(canonicalCreate[field]);
      expect(geminiUpdate[field]).toEqual(canonicalUpdate[field]);
    }
    expect(canonicalCreate.pinnedToScreen).toMatchObject({ type: 'boolean' });
    expect(JSON.stringify(canonicalCreate.pinnedToScreen)).toMatch(/textLine/);
    expect(canonicalUpdate.segments).toMatchObject({ type: 'array', items: { properties: { color: { type: 'string' } } } });
    expect(canonicalCreate.posSteps).toMatchObject({ items: { properties: { kind: { enum: ['to_edge', 'next_to', 'shift', 'set_x', 'set_y', 'absolute'] } } } });
    // R25 names the drawing order and "=" alignment by segment: declared, so Gemini keeps them.
    for (const schema of [canonicalCreate, canonicalUpdate, geminiItem, geminiUpdate]) {
      expect(schema.layer).toMatchObject({ type: 'integer' });
      for (const index of ['refSegmentIndex', 'selfSegmentIndex']) {
        expect(schema.posSteps).toMatchObject({ items: { properties: { [index]: { type: 'integer' } } } });
      }
    }
    // Gemini stays flat: no keyword Gemini rejects anywhere in its schema.
    expect(JSON.stringify(GEMINI_RESPONSE_SCHEMA)).not.toMatch(/"(oneOf|anyOf|const|additionalProperties|\$schema)"/);
  });
});

describe('graph motion provider schema parity', () => {
  it('declares dot fields and Move-along-graph rows in both schemas', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, { items?: { properties?: Record<string, unknown> } }> }> }[] };
    const canonicalCreate = actionItems.anyOf[0]!.properties.item!.properties!;
    const canonicalUpdate = actionItems.anyOf[1]!.properties.updates!.properties!;
    const gemini = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties;
    for (const schema of [canonicalCreate, canonicalUpdate, gemini.item.properties as Record<string, unknown>, gemini.updates.properties as Record<string, unknown>]) {
      expect(schema).toHaveProperty('dot.properties.attachment');
      expect(schema).toHaveProperty('dot.properties.showCoordinates');
    }
    expect(canonicalCreate.targets!.items!.properties).toHaveProperty('targetX');
    expect(gemini.item.properties.targets.items.properties).toHaveProperty('targetX');
    expect(gemini.item.properties.mode.enum).toContain('graphFollow');
  });

  it('declares lineStyle once, identically, saying where it works (graph kinds top-level, series nested)', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[] };
    const gemini = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties;
    const paths = [
      actionItems.anyOf[0]!.properties.item!.properties!,
      actionItems.anyOf[1]!.properties.updates!.properties!,
      gemini.item.properties as Record<string, unknown>,
      gemini.updates.properties as Record<string, unknown>,
    ].map((schema) => schema.lineStyle as { type: string; enum: string[]; description: string });
    for (const decl of paths) expect(decl).toEqual(paths[0]);
    const decl = paths[0]!;
    expect(decl.type).toBe('string');
    expect(decl.enum).toEqual(['solid', 'dashed', 'dotted']);
    expect(decl.description).toContain('default solid');
    for (const kind of ['"shape"', '"graphPlot"', '"graphCurve"']) expect(decl.description).toContain(kind);
    // Series: nested only, never a new top-level field.
    expect(decl.description).toContain('graphFunctionSeries has no top-level lineStyle');
    expect(decl.description).toContain('defaults.lineStyle');
    expect(decl.description).toContain('perN[n].lineStyle');
    // Gemini's nested series declarations use the same options.
    const geminiItem = gemini.item.properties as unknown as { defaults: { properties: { lineStyle: { enum: string[] } } }; perN: { description: string } };
    expect(geminiItem.defaults.properties.lineStyle.enum).toEqual(decl.enum);
    expect(geminiItem.perN.description).toContain('lineStyle');
    expect(JSON.stringify(GEMINI_RESPONSE_SCHEMA)).not.toMatch(/"(oneOf|anyOf|const|additionalProperties|\$schema)"/);
  });

  it('declares the v49 graph options identically on all four paths, with {t} and no editor-only evidence', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[] };
    const gemini = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties;
    const schemas = [
      actionItems.anyOf[0]!.properties.item!.properties!,
      actionItems.anyOf[1]!.properties.updates!.properties!,
      gemini.item.properties as Record<string, unknown>,
      gemini.updates.properties as Record<string, unknown>,
    ];
    const expected: Record<string, { type: string; enum?: string[]; kind: string }> = {
      axisVisibility: { type: 'string', enum: ['both', 'x', 'y'], kind: 'kind="axes"' },
      xTicks: { type: 'boolean', kind: 'kind="axes"' },
      yTicks: { type: 'boolean', kind: 'kind="axes"' },
      xTip: { type: 'boolean', kind: 'kind="axes"' },
      yTip: { type: 'boolean', kind: 'kind="axes"' },
      directionOnly: { type: 'boolean', kind: 'kind="graphField" with fieldMode="vector"' },
      showIndexLabel: { type: 'boolean', kind: 'kind="graphFunctionSeries"' },
    };
    for (const [field, want] of Object.entries(expected)) {
      const decls = schemas.map((s) => s[field] as { type: string; enum?: string[]; description: string });
      for (const decl of decls) expect(decl).toEqual(decls[0]);
      expect(decls[0]!.type).toBe(want.type);
      if (want.enum) expect(decls[0]!.enum).toEqual(want.enum);
      expect(decls[0]!.description).toContain(want.kind);
    }
    expect((schemas[0]!.axisVisibility as { description: string }).description).toContain('"both" (default)');
    expect((schemas[0]!.xTip as { description: string }).description).toContain('Omit to follow includeTip (default)');
    expect((schemas[0]!.directionOnly as { description: string }).description).toContain('Default false');
    expect((schemas[0]!.showIndexLabel as { description: string }).description).toContain('(default false)');
    for (const schema of schemas) {
      const template = (schema as { dot: { properties: { valueTemplate: { description: string } } } }).dot.properties.valueTemplate.description;
      expect(template).toContain('{t} is the curve parameter of a dot attached to a parametric curve (kind "parametric"), not the scene time and not x');
      expect(template).toContain('"t = {t}"');
      // Measurement settings, consent, caches and wrap evidence stay editor-only.
      for (const hidden of ['measureConfig', 'includePreview', 'autoWrapped', 'measure', 'measureKey', 'previewDataUrl', 'axisPreviewDataUrl']) {
        expect(schema).not.toHaveProperty(hidden);
      }
    }
    expect(JSON.stringify(GEMINI_RESPONSE_SCHEMA)).not.toMatch(/autoWrapped|measureConfig|includePreview/);
    expect(JSON.stringify(GEMINI_RESPONSE_SCHEMA)).not.toMatch(/"(oneOf|anyOf|const|additionalProperties|\$schema)"/);
  });
});

describe('connector provider schema parity', () => {
  it('declares shape endpoints in both schemas', () => {
    const actionItems = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items as unknown as { anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[] };
    const gemini = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties;
    for (const schema of [actionItems.anyOf[0]!.properties.item!.properties!, actionItems.anyOf[1]!.properties.updates!.properties!, gemini.item.properties as Record<string, unknown>, gemini.updates.properties as Record<string, unknown>]) {
      expect(schema).toHaveProperty('endpoints.properties.start.properties.kind.enum');
    }
  });
});
