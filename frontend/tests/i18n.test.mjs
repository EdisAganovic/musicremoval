import test from 'node:test';
import assert from 'node:assert/strict';
import { translations, translate, setCurrentLanguage } from '../src/i18n/index.js';

const extractVars = (str) => {
  const matches = String(str).match(/\{\{(\w+)\}\}/g) || [];
  return [...new Set(matches)].filter((m) => m !== '{{plural}}').sort();
};

test('en and bs locales have identical keys and non-empty values', () => {
  const enKeys = Object.keys(translations.en).sort();
  const bsKeys = Object.keys(translations.bs).sort();

  const missingInBs = enKeys.filter((k) => !(k in translations.bs));
  const extraInBs = bsKeys.filter((k) => !(k in translations.en));

  assert.deepEqual(missingInBs, [], `Keys missing in bs: ${missingInBs.join(', ')}`);
  assert.deepEqual(extraInBs, [], `Extra keys in bs: ${extraInBs.join(', ')}`);

  for (const key of enKeys) {
    assert.ok(String(translations.en[key]).trim().length > 0, `Empty en value for ${key}`);
    assert.ok(String(translations.bs[key]).trim().length > 0, `Empty bs value for ${key}`);
    assert.deepEqual(
      extractVars(translations.bs[key]),
      extractVars(translations.en[key]),
      `Placeholder mismatch for ${key}`
    );
  }
});

test('translate() interpolates variables and switches language cleanly', () => {
  setCurrentLanguage('en');
  assert.equal(translate('nav.separation.label'), 'Separation');
  setCurrentLanguage('bs');
  assert.equal(translate('nav.separation.label'), 'Separacija');
  assert.equal(translate('gpu.vram', { vram: 12 }), '12 GB VRAM');
  setCurrentLanguage('en');
});
