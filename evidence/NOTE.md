# About this evidence

Every gate in `evidence/<gate>/` was recorded by running the scripts in `scripts/` against a clean source tree. `scripts/verify.mjs` decides each verdict from these files only, checking their sha256 values in `MANIFEST.json` and that the recorded source tree matches the one being verified.

Local home-directory paths were replaced by `~` before publishing; `MANIFEST.json` hashes the published files. Timings are from a simulator and an emulator and are labeled `emulated`.
