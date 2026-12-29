// Which component a window shows (?view=...).
import { App } from './App.tsx';
import { ThemesWindow } from './themes/ThemesWindow.tsx';
import { SettingsWindow } from './publish/SettingsWindow.tsx';
import { PresenterWindow } from './present/PresenterWindow.tsx';

export function View() {
  const view = new URLSearchParams(location.search).get('view') ?? 'talk';
  switch (view) {
    case 'themes': return <ThemesWindow />;
    case 'settings': return <SettingsWindow />;
    case 'presenter': return <PresenterWindow />;
    default: return <App />;
  }
}
