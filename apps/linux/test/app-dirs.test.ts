import { describe, expect, it } from 'vitest';
import { appDirs, sidecarEnvironment } from '../src/main/platform/app-dirs.ts';

describe('appDirs', () => {
  it('matches the sidecar\'s XDG folders on Linux, with overrides first', () => {
    expect(appDirs({}, '/home/k', 'linux')).toEqual({
      appSupport: '/home/k/.local/share/io.sagelab.talk',
      caches: '/home/k/.cache/io.sagelab.talk',
      themeLibrary: '/home/k/.local/share/sage-talk/themes',
      presetLibrary: '/home/k/.local/share/sage-talk/presets',
      fontCache: '/home/k/.cache/io.sagelab.talk/fonts',
      browsers: '/home/k/.local/share/io.sagelab.talk/ms-playwright',
    });
    const o = appDirs({ SAGE_APP_SUPPORT: '/as', SAGE_THEME_LIBRARY: '/th', SAGE_PRESET_LIBRARY: '/pr', SAGE_FONT_CACHE: '/fc', PLAYWRIGHT_BROWSERS_PATH: '/pw' }, '/home/k', 'linux');
    expect(o).toMatchObject({ appSupport: '/as', themeLibrary: '/th', presetLibrary: '/pr', fontCache: '/fc', browsers: '/pw' });
  });
  it('puts the preset library next to the theme library on each platform', () => {
    expect(appDirs({ XDG_DATA_HOME: '/d' }, '/home/k', 'linux').presetLibrary).toBe('/d/sage-talk/presets');
    expect(appDirs({}, '/Users/k', 'darwin').presetLibrary).toBe('/Users/k/Library/Application Support/SAGE Talk/Presets');
    expect(appDirs({ SAGE_PRESET_LIBRARY: '' }, '/home/k', 'linux').presetLibrary).toBe('/home/k/.local/share/sage-talk/presets');
  });
});

describe('sidecarEnvironment', () => {
  const dirs = appDirs({}, '/h', 'linux');
  it('pins the shared folders and drops Electron\'s own variables', () => {
    const env = sidecarEnvironment({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x', EMPTY: undefined }, dirs, false);
    expect(env).toEqual({ PATH: '/bin', SAGE_APP_SUPPORT: dirs.appSupport, SAGE_THEME_LIBRARY: dirs.themeLibrary, SAGE_PRESET_LIBRARY: dirs.presetLibrary, SAGE_FONT_CACHE: dirs.fontCache });
  });
  it('points a bundled sidecar\'s browser downloads into the app folder', () => {
    expect(sidecarEnvironment({}, dirs, true)['PLAYWRIGHT_BROWSERS_PATH']).toBe(dirs.browsers);
  });
});
