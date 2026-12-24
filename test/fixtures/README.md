# Test files

- `portrait.jpg`: a NASA portrait (public domain), the usual test picture for face finders. Only the unit tests and the package test use it. It is not in the app and not in the user guide.
- `clip.mp4`: a test pattern made by ffmpeg.
- `fake-*.mjs` (and `test/flow-kit.mjs` for Google Flow): small stand-ins for Gemini, Microsoft's voices and the video platforms, so the tests need no keys, no accounts and no internet.
- `fake-dub.mjs` also has the downloads of the speech models (`speech-models.tar.bz2`: tiny files with the names of the real ones) and makes sounds in which every sentence is a tone of its own height. `fake-speech.cjs` takes the place of the speech engine: it knows which tone is which sentence.
- The real speech engine with the real models is tested in `test/packaged.mjs`.
