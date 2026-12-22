# Demo reader

The app in the README video. `Reader.tsx` is one screen: the module draws the document, and React Native draws everything else.

| File | What |
|---|---|
| `Reader.tsx` | The reader |
| `night-sky.pdf`, `night-sky-locked.pdf` | Sample document; the locked copy's password is `stars` |
| `make-guide.mjs` | Regenerates both PDFs (macOS with Google Chrome) |
| `tour.yaml`, `gestures.yaml`, `locked.yaml` | The taps in the recordings, as [Maestro](https://maestro.mobile.dev) flows |
| `TouchDots.swift`, `TouchDots.kt` | Draw a dot under each finger, for recordings; the header of each file says how to add it |

To run it, use the example app as the host. Don't commit the changes this makes in `example/`:

```bash
cp demo/Reader.tsx demo/*.pdf example/
sed -i '' "s#'./App'#'./Reader'#" example/index.js
cd example && npx expo run:ios   # or run:android
maestro test ../demo/tour.yaml
```
