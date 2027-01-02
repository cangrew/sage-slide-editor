// Direct building: wires the feature into the app (its command handlers). Nothing sends these
// commands yet; the menus, keys and toolbar that do arrive with the later build steps.
import type { App } from '../app.ts';
import { element } from '@sage/app-core/build-protocol';
import { SidecarError } from '@sage/app-core/sidecar-client';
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
    spine: () => app.editing.currentSpine,
    apply: (op) => app.editing.apply(op),
    // TODO(B6.1c): pass `known` from the catalog state that presets.list loads. Until then every
    // preset is unknown here, so build.timing refuses preset swaps and preset steps.
    // TODO(A9.5): pass `timingLocked` from the motion slice (lockFor). Until then nothing in main
    // refuses build.timing for an element Claude's JS animates.
    element: (id) => {
      const client = app.sidecar.current?.client;
      return client ? element(client, id) : Promise.reject(new SidecarError({ kind: 'notRunning' }));
    },
    log: app.opts.log,
  });
  features.set(app, build);
  build.watchSelection();

  app.commands
    .on('build.insert', async (m) => { await build.insert(m.kind); })
    .on('build.delete', async () => { await build.delete(); })
    .on('build.duplicate', async () => { await build.duplicate(); })
    .on('build.arrange', async (m) => { await build.arrange(m.to); })
    .on('build.insertImage', async () => { await build.insertImage(); })
    .on('build.replaceImage', async () => { await build.replaceImage(); })
    .on('build.timing', async ({ type: _type, ...args }) => { await build.timing(args); })
    .on('edit.cut', async () => { await build.cut(); })
    .on('edit.copy', async () => { await build.copy(); })
    .on('edit.paste', async () => { await build.paste(); });
}
