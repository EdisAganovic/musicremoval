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

test('persists chosen language to localStorage and restores it on startup', async () => {
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
  };

  try {
    const mod1 = await import(`../src/i18n/index.js?case=save-${Date.now()}`);
    assert.equal(mod1.getLanguage(), 'en');
    mod1.setCurrentLanguage('bs');
    assert.equal(store.get(mod1.LANGUAGE_STORAGE_KEY), 'bs');

    // Simulate fresh app startup reading previously chosen language
    const mod2 = await import(`../src/i18n/index.js?case=restore-${Date.now()}`);
    assert.equal(mod2.getLanguage(), 'bs');
    assert.equal(mod2.translate('nav.separation.label'), 'Separacija');

    // Invalid stored value falls back safely to default ('en')
    store.set(mod2.LANGUAGE_STORAGE_KEY, 'xx');
    const mod3 = await import(`../src/i18n/index.js?case=fallback-${Date.now()}`);
    assert.equal(mod3.getLanguage(), 'en');
  } finally {
    globalThis.window = prevWindow;
  }
});
