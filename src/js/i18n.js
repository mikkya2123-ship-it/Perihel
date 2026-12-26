const STORAGE_KEY = 'helios.lang';

let currentLang = 'ru';
try {
  const qs = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
  if (qs === 'en' || qs === 'ru') {
    currentLang = qs;
  } else {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (saved === 'en' || saved === 'ru') currentLang = saved;
  }
} catch {
  currentLang = 'ru';
}

export function normalizeLang(value) {
  return value === 'en' ? 'en' : 'ru';
}

export function getLang() {
  return currentLang;
}

export function isEn() {
  return currentLang === 'en';
}

export function setLang(value) {
  currentLang = normalizeLang(value);
  try {
    localStorage.setItem(STORAGE_KEY, currentLang);
  } catch {
    /* ignore storage errors */
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLang;
  }
  return currentLang;
}

/** Pick Russian or English text for the current UI language. */
export function t(ru, en) {
  return currentLang === 'en' ? en : ru;
}

/** Plural helper supporting Russian 3-form and English 2-form nouns. */
export function tp(n, ruForms, enOne, enOther = `${enOne}s`) {
  const value = Math.abs(Number(n));
  if (currentLang === 'en') {
    return value === 1 ? enOne : enOther;
  }
  const mod100 = value % 100;
  const last = mod100 % 10;
  if (mod100 > 10 && mod100 < 20) return ruForms[2];
  if (last > 1 && last < 5) return ruForms[1];
  if (last === 1) return ruForms[0];
  return ruForms[2];
}
