// Direct building: wires the feature into the app (its command handlers, and the overlay's
// Delete). The menus and toolbar that send the commands arrive with the later build steps.
import { compose } from '@sage/app-core/build-protocol';
import type { App } from '../app.ts';
import { BuildController } from './controller.ts';

const features = new WeakMap<App, BuildController>();

/** The installed feature (the self-test drives it directly). */
export function buildFeature(app: App): BuildController {
  const f = features.get(app);
  if (!f) throw new Error('the build feature is not installed');
  return f;
}

export function installBuild(app: App): void {
  const build = new BuildController({
    store: app.store,
    editable: () => app.editing.editable,
    compose: (p) => {
      const client = app.sidecar.current?.client;
      return client ? compose(client, p) : Promise.reject(new Error('the sidecar is not running'));
    },
    apply: (op) => app.editing.apply(op),
  });
  features.set(app, build);
  app.editing.onDelete((id) => { void build.delete(id); });

  app.commands
    .on('build.insert', async (m) => { await build.insert(m.kind); })
    .on('build.delete', async () => { await build.delete(); })
    .on('build.duplicate', async () => { await build.duplicate(); })
    .on('build.arrange', async (m) => { await build.arrange(m.to); })
    .on('build.insertImage', async () => { await build.insertImage(); })
    .on('build.replaceImage', async () => { await build.replaceImage(); })
    .on('edit.cut', async () => { await build.cut(); })
    .on('edit.copy', async () => { await build.copy(); })
    .on('edit.paste', async () => { await build.paste(); });
}
