import { describe, expect, it } from 'vitest';
import { pruneForTemplates, ruleMadeFor } from './spike-compare.ts';

const items = [
  { id: 'cute_apple_berry', template: 'cute_apple' },
  { id: 'cute_apple_mint', template: 'cute_apple' },
  { id: 'round_sofa_coral', template: 'round_sofa' },
  { id: 'other_thing', template: 'cute_fridge' },
];

describe('spike-compare', () => {
  it('prunes exactly the batch templates\' colourways', () => {
    expect(pruneForTemplates(items, ['cute_apple']).map((i) => i.id)).toEqual(['round_sofa_coral', 'other_thing']);
  });

  it('picks out what the rule run made for the batch templates', () => {
    expect(ruleMadeFor(items, ['cute_apple', 'round_sofa']).map((i) => i.id)).toEqual(['cute_apple_berry', 'cute_apple_mint', 'round_sofa_coral']);
  });
});