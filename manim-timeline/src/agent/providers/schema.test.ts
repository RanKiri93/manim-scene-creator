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
