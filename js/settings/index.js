// Ustawienia aplikacji – start: motyw i język przed zbudowaniem interfejsu, potem przycisk, aktualizacje i samouczek.
import { bus } from '../core/bus.js';
import { prefs, currentLang } from './prefs.js';
import { initTheme } from './theme.js';
import { setLanguage } from '../i18n/i18n.js';

export async function initAppSettingsEarly() {
  initTheme();
  await setLanguage(currentLang());
  bus.on('prefs:changed', ({ keys }) => { if (keys.includes('lang')) setLanguage(currentLang()); });
}

/** Po zbudowaniu interfejsu. */
export async function initAppSettingsLate() {
  const [{ openAppSettings }, { initUpdates }, { maybeFirstRun }] = await Promise.all([
    import('./dialog.js'), import('./updates.js'), import('./tutorial.js'),
  ]);
  window.kadrDesktop?.onOpenSettings?.(section => openAppSettings(section || undefined));
  initUpdates();
  maybeFirstRun();
  return prefs;
}

export function openSettings(section) { bus.emit('ui:app-settings', { section }); }
