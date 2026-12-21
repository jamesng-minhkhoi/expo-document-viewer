# Contributing to expo-document-viewer

Thanks for helping. This project is pre-alpha, so the design is still easy to shape and good feedback is as valuable as code.

## Ground rules

1. **Parity.** A feature ships only if it works on both iOS and Android. If a platform can't do it, it is left out of the API on both. Don't add platform-specific props.
2. **Privacy.** The module makes no network calls, and nothing it logs or emits may contain file contents, names, paths or passwords.
3. **Host-owned UI.** The module draws the page, not your chrome. New features should be events and commands, not built-in controls.
4. **Evidence, not claims.** A change is "done" when a recorded gate proves it. See below.
5. **No engine types in the JS API.** The engine must be replaceable without breaking users.

Read the [spec](docs/spec.md) (what it must do) and the [SDD](docs/sdd.md) (how) before a large change. Open an issue first for anything that changes the public API.

## Ways to help

- **Test on a physical device** and report device, OS version and what you saw. This unlocks the NOT_RUN gates.
- **Report bugs** with a minimal PDF if you can share it (no private data), the platform and OS version, and the error code you got.
- **Pick up an open item** from the README's [known issues](README.md#known-issues), or something nobody has tested yet: rotation and backgrounding, Android 16KB pages, Android 9 to 14, native unit tests (XCTest, JUnit), a screen-reader walk, encrypted-PDF outlines on Android.
- **Add fixtures**: small PDFs with no private data that exercise an edge case.
- **Review the docs**: spec, SDD and architecture decisions.

## Setup

You need Node 22, Xcode (for iOS) and the Android SDK (for Android).

```bash
git clone https://github.com/jamesng-minhkhoi/expo-document-viewer
cd expo-document-viewer
npm ci --legacy-peer-deps
npm run build

npm run typecheck && npm run lint && npm test
npm run verify:selftest
```

Run the example app:

```bash
cd example
npm install --legacy-peer-deps
npx expo run:ios      # or: npx expo run:android
```

## How verification works

Every requirement has a **gate**. A gate passes only when recorded evidence proves it.

- Gate runners in `scripts/` run the example app on a simulator or emulator and record evidence under `evidence/<gate>/`: command, exit code, logs, screenshots, an event trace.
- `scripts/verify.mjs` is the only thing that decides a verdict. It reads the evidence, checks sha256 hashes in `evidence/MANIFEST.json`, applies the assertion and prints `PASS`, `FAIL`, `BLOCKED` or `NOT_RUN`.
- Evidence records the source tree it ran against and must come from a clean working tree. If you change `src/`, `ios/`, `android/`, `plugin/`, `example/`, `conformance/fixtures/` or `package.json`, old evidence becomes stale and the verifier rejects it until the gates are re-run.

**Rules for contributors:**

- **Never edit evidence by hand** and never change a gate's status, a golden trace or a threshold to make it pass.
- **Don't weaken an assertion.** If a requirement can't be met, record the finding in `docs/findings.md` and let the gate fail or be blocked. A honest FAIL is welcome; a false PASS is not.
- **Add a negative control** for any new assertion: a run that must fail. Add a tamper case to `scripts/verify.selftest.mjs`.
- Unobserved is `NOT_RUN`, never `PASS`. Simulator and emulator runs reach the `interactive` proof level at most; physical-device proof is separate.

To regenerate all evidence from a clean tree (this builds both apps and boots an emulator, and needs several GB of free disk):

```bash
git status --porcelain -- src ios android plugin example conformance/fixtures package.json   # must be empty
node scripts/run-all-gates.mjs
npm run verify
```

## Making a change

1. Open or find an issue. For API changes, agree the design first.
2. Branch from `main`.
3. Keep the change small and focused. Native adapters take no Expo or React Native types.
4. Add or update tests and gates. If you add behavior, add the scenario to the example app and a gate that asserts it.
5. If you changed source, re-run the gates and commit the regenerated evidence in a separate commit.
6. Use conventional commit messages (`feat:`, `fix:`, `docs:`, `chore:`).
7. Open a pull request and fill in the checklist.

### Pull request checklist

- [ ] Works on **both** iOS and Android, or is explicitly out of scope for both
- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass
- [ ] `npm run verify:selftest` passes
- [ ] New behavior has a scenario, a gate, and a negative control
- [ ] Gates re-run from a clean tree; `npm run verify` output attached
- [ ] No file contents, names, paths or passwords logged or put in events
- [ ] Docs updated (spec, SDD, or findings) where behavior changed

## Releasing (maintainers)

1. All gates pass on the commit you release (`npm run verify`).
2. Remove native build output and rebuild the JavaScript: `rm -rf android/build build && npm run build`.
3. `npm pack --dry-run`: expect about 30 files and no `android/build`.
4. Bump `version` in `package.json`, re-run the gates (it is part of the source tree), then `npm publish`.
5. Install the published version in a new Expo app and build it for iOS and Android.

## Code style

- TypeScript: strict, no `any` in the public API. Lint with `npm run lint`.
- Swift and Kotlin: plain types in the engine adapters, no Expo or React Native imports. All file I/O, parsing, search and rendering work off the main thread.
- Cancel work when the view is destroyed, and never emit an event after unmount.

## Reporting a security issue

Please don't open a public issue for a vulnerability. Open a private security advisory on GitHub (Security tab, "Report a vulnerability").

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
