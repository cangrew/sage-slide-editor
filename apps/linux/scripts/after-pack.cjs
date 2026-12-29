// electron-builder afterPack hook: put packaging/launcher.sh in front of Electron, so every way of
// starting the packaged app (the AppImage's AppRun, the deb's /usr/bin link, the desktop entry,
// the tar.gz) goes through it and gets the right --ozone-platform before Electron starts.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') return;
  const name = context.packager.executableName;
  const exe = path.join(context.appOutDir, name);
  const bin = `${exe}.bin`;
  if (!fs.existsSync(exe)) throw new Error(`after-pack: ${exe} is missing`);
  // Re-packing the same output folder must not wrap the launcher in itself.
  if (!fs.existsSync(bin)) fs.renameSync(exe, bin);
  fs.copyFileSync(path.join(__dirname, '..', 'packaging', 'launcher.sh'), exe);
  fs.chmodSync(exe, 0o755);
};
