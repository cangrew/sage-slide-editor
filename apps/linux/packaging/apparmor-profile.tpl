abi <abi/4.0>,
include <tunables/global>

# electron-builder's default profile, attached to Electron itself: the sage-talk executable is
# packaging/launcher.sh, which runs sage-talk.bin, and that is the process Chromium's sandbox runs in.
profile "${executable}" "/opt/${sanitizedProductName}/${executable}.bin" flags=(unconfined) {
  userns,

  # Site-specific additions and overrides. See local/README for details.
  include if exists <local/${executable}>
}
