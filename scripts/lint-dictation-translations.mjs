import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Shared English serves both English locales; other supported languages have their own catalogue. */
export async function checkDictationCatalogs(root, locales, { untranslated = () => false } = {}) {
  const languages = [...new Set(locales.map(locale => locale.split('-')[0]))];
  const errors = [];
  const read = async path => {
    try { return await readFile(join(root, path), 'utf8'); }
    catch (error) {
      errors.push(path + ': ' + (error.code === 'ENOENT' ? 'missing catalogue' : error.message));
      return null;
    }
  };
  const compare = (path, language, reference, strings) => {
    for (const key of reference.keys()) {
      if (!strings.has(key)) errors.push(path + ': missing ' + key);
    }
    for (const [key, value] of strings) {
      if (!reference.has(key)) errors.push(path + ': unexpected ' + key);
      if (typeof value !== 'string' || !value.trim()) errors.push(path + ': ' + key + ' must be a nonempty string');
      else if (language !== 'en' && typeof reference.get(key) === 'string' && untranslated(reference.get(key), value)) {
        errors.push(path + ': ' + key + ' is still the English sentence');
      }
    }
  };
  for (const file of ['strings.json', 'mobile-strings.json']) {
    const path = 'native/dictation/ui/' + file;
    const source = await read(path);
    if (source === null) continue;
    let catalogues;
    try { catalogues = JSON.parse(source); }
    catch { errors.push(path + ': invalid JSON'); continue; }
    if (!Array.isArray(catalogues?.en) || !catalogues.en.length) {
      errors.push(path + ': missing English string array'); continue;
    }
    const reference = new Map(catalogues.en.map((value, index) => [String(index), value]));
    for (const language of languages) {
      const values = catalogues[language];
      if (!Array.isArray(values)) { errors.push(path + ': missing ' + language + ' string array'); continue; }
      compare(path + '/' + language, language, reference, new Map(values.map((value, index) => [String(index), value])));
    }
    for (const language of Object.keys(catalogues)) {
      if (!languages.includes(language)) errors.push(path + ': unexpected language ' + language);
    }
  }
  const phonePath = 'mobile/src/components/phone-keyboard-strings.json';
  const phoneSource = await read(phonePath);
  if (phoneSource !== null) {
    try {
      const catalogues = JSON.parse(phoneSource);
      const reference = new Map(Object.entries(catalogues.en ?? {}));
      if (!reference.size) errors.push(phonePath + ': missing English catalogue');
      for (const language of languages) {
        const values = catalogues[language];
        if (!values || Array.isArray(values) || typeof values !== 'object') {
          errors.push(phonePath + ': missing ' + language + ' catalogue'); continue;
        }
        compare(phonePath + '/' + language, language, reference, new Map(Object.entries(values)));
      }
      for (const language of Object.keys(catalogues)) {
        if (!languages.includes(language)) errors.push(phonePath + ': unexpected language ' + language);
      }
    } catch { errors.push(phonePath + ': invalid JSON'); }
  }
  const moduleRoot = 'mobile/modules/nessie-dictation';
  const hostPath = moduleRoot + '/keyboard-ios/host-strings.json';
  const hostSource = await read(hostPath);
  if (hostSource !== null) {
    try {
      const catalogues = JSON.parse(hostSource);
      if (!catalogues.en || typeof catalogues.en !== 'object' || !Object.keys(catalogues.en).length) {
        errors.push(hostPath + ': missing English strings');
      } else {
        const reference = new Map(Object.entries(catalogues.en));
        for (const language of languages) {
          const values = catalogues[language];
          if (!values || typeof values !== 'object' || Array.isArray(values)) {
            errors.push(hostPath + ': missing ' + language + ' strings'); continue;
          }
          compare(hostPath + '/' + language, language, reference, new Map(Object.entries(values)));
        }
        for (const language of Object.keys(catalogues)) {
          if (!languages.includes(language)) errors.push(hostPath + ': unexpected language ' + language);
        }
      }
    } catch { errors.push(hostPath + ': invalid JSON'); }
  }

  for (const platform of ['ios', 'android']) {
    let reference;
    for (const language of ['en', ...languages.filter(value => value !== 'en')]) {
      const path = platform === 'ios'
        ? moduleRoot + '/keyboard-ios/' + language + '.lproj/Localizable.strings'
        : moduleRoot + '/android/src/main/res/values' + (language === 'en' ? '' : '-' + language) + '/strings.xml';
      const source = await read(path);
      if (source === null) continue;
      const pattern = platform === 'ios'
        ? /"((?:\\.|[^"\\])*)"\s*=\s*"((?:\\.|[^"\\])*)"\s*;/g
        : /<string\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g;
      const strings = new Map();
      try {
        for (const match of source.matchAll(pattern)) {
          const key = platform === 'ios' ? JSON.parse('"' + match[1] + '"') : match[1];
          const value = platform === 'ios' ? JSON.parse('"' + match[2] + '"') : match[2];
          if (strings.has(key)) errors.push(path + ': duplicate ' + key);
          strings.set(key, value);
        }
      } catch { errors.push(path + ': invalid string escape'); }
      if (!strings.size) errors.push(path + ': no translated strings');
      if (language === 'en') reference = strings;
      if (reference) compare(path, language, reference, strings);
    }
  }
  return errors;
}
