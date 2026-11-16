import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkDictationCatalogs } from './lint-dictation-translations.mjs';

const locales = ['en-GB', 'en-US', 'cs'];
const ui = 'native/dictation/ui';
const moduleRoot = 'mobile/modules/nessie-dictation';
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'nessie-dictation-copy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (path, content) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  };
  for (const file of ['strings.json', 'mobile-strings.json']) {
    await put(ui + '/' + file, JSON.stringify({
      en: ['Dictate', 'Return to your text field.'], cs: ['Diktovat', 'Vraťte se do textového pole.'],
    }));
  }
  await put('mobile/src/components/phone-keyboard-strings.json', JSON.stringify({
    en: { title: 'Computer keyboard' }, cs: { title: 'Klávesnice pro počítač' },
  }));
  await put(moduleRoot + '/keyboard-ios/host-strings.json', JSON.stringify({
    en: { ready: 'Return to your text field.' }, cs: { ready: 'Vraťte se do textového pole.' },
  }));
  for (const language of ['en', 'cs']) {
    const words = language === 'en' ? ['Dictate', 'Next keyboard'] : ['Diktovat', 'Další klávesnice'];
    await put(moduleRoot + '/keyboard-ios/' + language + '.lproj/Localizable.strings',
      '"dictate" = "' + words[0] + '";\n"next" = "' + words[1] + '";\n');
    await put(moduleRoot + '/android/src/main/res/values' + (language === 'en' ? '' : '-cs') + '/strings.xml',
      '<resources><string name="dictate">' + words[0] + '</string><string name="next">' + words[1] + '</string></resources>');
  }
  return { root, put };
}

test('checks shared English and every standalone and keyboard catalogue', async t => {
  const { root } = await fixture(t);
  assert.deepEqual(await checkDictationCatalogs(root, locales), []);
});

test('rejects missing, empty and undeclared shared UI translations', async t => {
  const { root, put } = await fixture(t);
  await put(ui + '/strings.json', JSON.stringify({ en: ['Dictate', 'Ready'], cs: [''], xx: ['Unexpected'] }));
  await put(ui + '/mobile-strings.json', JSON.stringify({ en: ['Open'], cs: null }));
  const errors = await checkDictationCatalogs(root, locales);
  assert.ok(errors.some(error => error.includes('strings.json/cs: missing 1')));
  assert.ok(errors.some(error => error.includes('strings.json/cs: 0 must be a nonempty string')));
  assert.ok(errors.some(error => error.includes('unexpected language xx')));
  assert.ok(errors.some(error => error.includes('mobile-strings.json: missing cs string array')));
});

test('rejects missing keyboard strings and missing locale files on both platforms', async t => {
  const { root, put } = await fixture(t);
  await put(moduleRoot + '/keyboard-ios/cs.lproj/Localizable.strings', '"dictate" = "Diktovat";');
  await rm(join(root, moduleRoot + '/android/src/main/res/values-cs/strings.xml'));
  const errors = await checkDictationCatalogs(root, locales);
  assert.ok(errors.some(error => error.includes('cs.lproj/Localizable.strings: missing next')));
  assert.ok(errors.some(error => error.includes('values-cs/strings.xml: missing catalogue')));
});

test('rejects invalid source catalogues and applies the shared English-copy rule', async t => {
  const { root, put } = await fixture(t);
  const path = ui + '/strings.json';
  const catalogues = JSON.parse(await readFile(join(root, path), 'utf8'));
  catalogues.cs[1] = catalogues.en[1];
  await put(path, JSON.stringify(catalogues));
  await put(ui + '/mobile-strings.json', '{invalid');
  const errors = await checkDictationCatalogs(root, locales, { untranslated: (source, translated) => source === translated });
  assert.ok(errors.some(error => error.includes('strings.json/cs: 1 is still the English sentence')));
  assert.ok(errors.some(error => error.includes('mobile-strings.json: invalid JSON')));
});

test('rejects incomplete phone keyboard catalogues', async t => {
  const { root, put } = await fixture(t);
  await put('mobile/src/components/phone-keyboard-strings.json', JSON.stringify({ en: { title: 'Keyboard' }, cs: {} }));
  const errors = await checkDictationCatalogs(root, locales);
  assert.ok(errors.some(error => error.includes('phone-keyboard-strings.json/cs: missing title')));
});

test('rejects missing and untranslated iOS host guidance', async t => {
  const { root, put } = await fixture(t);
  await put(moduleRoot + '/keyboard-ios/host-strings.json', JSON.stringify({
    en: { ready: 'Return to your text field.', copy: 'Copy' }, cs: { ready: 'Return to your text field.' },
  }));
  const errors = await checkDictationCatalogs(root, locales, { untranslated: (a, b) => a === b });
  assert.ok(errors.some(error => error.includes('host-strings.json/cs: missing copy')));
  assert.ok(errors.some(error => error.includes('host-strings.json/cs: ready is still the English sentence')));
});
