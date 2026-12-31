import assert from 'node:assert/strict';
import { test } from 'node:test';

const { rulesOf, outOf } = await import('../netlify/lib/registration.mjs');
const { scoreProfile, RULES } = await import('../netlify/lib/score.mjs');

test('every new score names its rules, and older scores read as rules 1.2', () => {
  assert.equal(scoreProfile({ info: { title: 'Test' }, reviews: {}, media: null, posts: null }).rules, RULES);
  assert.equal(rulesOf({ score: 60, outOf: 81 }), 'health-1.2');
  assert.equal(rulesOf({ score: 60, outOf: 81, rules: RULES }), RULES);
  assert.equal(outOf({ score: 60 }), 100);
});
