# Ghous Cut Browser Foundation

Status: technical audit and implementation plan. This branch is isolated from `main`; it does not change the deployed site.

## Product direction

Build Ghous Cut as a browser-first, local-first editor for iPhone, Android, and desktop browsers. Keep the existing Ghous Cut repository and deployed version intact until the browser edition has passed real-device tests.

Visual direction: dark, minimal interface with a restrained cream accent. Mobile-first layout; desktop adapts to wider screens.

## What each reference contributes

### Concat
- Primary reference for non-linear editing concepts, project model, timeline operations, media pipeline, audio, captions, effects, and export.
- Its current Rust workspace is split into crates such as `concat-core`, `concat-media`, `concat-render`, `concat-export`, `concat-effects`, `concat-text`, and `concat-vision`.
- Do not assume the desktop application can be compiled to WebAssembly as-is. The current workspace includes native FFmpeg development libraries, optional `wgpu` GPU compositing, and a Slint desktop shell. Each engine crate needs a target-compatibility audit before reuse.

### CapCraft Android
- Reference for touch-first editing, compact mobile controls, clip selection, gestures, and the Android feature set.
- It reuses parts of Concat's Rust engine but has a Kotlin/Jetpack Compose Android shell. It is not a browser implementation and should not be treated as a second independent editing engine to merge wholesale.

### ImageFlow (imageflow.dev)
- Reference for browser-based creative-workspace UX: layers, masks, blend modes, adjustment layers, smart objects, text, filters, and PSD import/export.
- The public website identifies itself as a browser image editor, but no public source repository or reuse licence for that specific product has been verified. Use it as a visual/interaction reference only; do not copy its source, assets, or branding without permission.
- This is not the unrelated `imazen/imageflow` image-processing library.

## Existing Ghous Cut starting point

The current repository already has a React + TypeScript + Vite front end and a Tauri desktop wrapper. The editor screen already contains a basic browser path for importing media, previewing clips, and editing a simple timeline. Current project persistence and desktop integrations must be separated cleanly so browser builds do not import Tauri-only APIs at runtime.

## Proposed browser architecture

1. **Web shell:** retain React + TypeScript + Vite. Split browser and Tauri adapters so the web bundle never requires Tauri plugins.
2. **Project model:** define a versioned, serializable timeline/project schema independent of the UI and renderer.
3. **Media ingest:** use browser file pickers and drag/drop. Keep media local; do not upload source footage.
4. **Preview:** begin with HTMLVideoElement/HTMLAudioElement and browser-native decoding. Evaluate WebCodecs where supported, with a tested fallback for Safari.
5. **Render/export:** prototype a small WebAssembly export path separately. Do not promise full parity with Concat until codec, memory, performance, and browser compatibility are measured. A server-side renderer is not the default because it adds hosting cost and uploads footage.
6. **Local persistence:** use OPFS where supported, with IndexedDB for project metadata and a tested fallback. Avoid relying on localStorage for video binaries.
7. **PWA:** make the editor installable where supported, while keeping the website usable without installation.

## Feature rollout

### Phase 0 — prove the browser foundation
- Browser-only build with no Tauri runtime imports.
- Import one video, one image, and one audio file.
- Preview, seek, split, trim, move, mute, and save/reopen a project locally.
- Verify on iPhone Safari, Android Chrome, and desktop Chromium/Firefox.
- Measure memory use and export feasibility before adding advanced effects.

### Browser prototype progress

- Browser-local project/media persistence now uses OPFS with an IndexedDB fallback.
- Browser export uses Canvas + MediaRecorder and Web Audio where supported; output format depends on the browser codec support and rendering runs in real time.
- Browser clip transform/crop MVP: Fit or Fill/Crop framing, zoom, horizontal/vertical position, and rotation. These values are applied in both browser preview and browser export. The existing Windows native export path remains unchanged and does not yet render these browser transform properties.
- Transform/crop behavior still requires hands-on validation on iPhone Safari, Android Chrome, and desktop browsers before the browser edition can be considered ready.

### Phase 1 — usable editor
- Multi-track timeline, overlays, waveform, undo/redo, crop, transform, opacity, volume, titles, and basic transitions.
- Local autosave and project relinking.
- MP4 export only after a codec-compatible browser pipeline is verified.

### Phase 2 — advanced editing
- Keyframes, masks, chroma key, color adjustments, blend modes, captions, voice tools, noise reduction, and background removal.
- Each AI feature must work locally or be clearly optional. No mandatory paid API.

### Phase 3 — polish
- Mobile gesture refinement, desktop keyboard shortcuts, project backup/import, accessibility, and performance tuning.

## Licensing and attribution gate

- Concat and CapCraft identify their code as AGPL-3.0-or-later. If Ghous Cut incorporates or modifies covered code and is offered to users over a network, AGPL source-offer obligations apply to the corresponding modified work.
- Preserve required notices and third-party licences for any reused code, models, fonts, or media.
- ImageFlow's public website is a reference only until its source and licence are verified.
- Do not copy Concat's or CapCraft's names, logos, or third-party assets into Ghous Cut.

## Acceptance criteria for the first browser prototype

- Opens from a normal URL on iPhone, Android, and desktop.
- No login, cloud account, or paid API required for basic editing.
- Source media stays on the user's device.
- One short test project can be imported, edited, saved, reopened, and exported on each target browser.
- Unsupported codecs and browser limits are explained clearly rather than silently failing.

## Current decision

Use Concat as the primary engine/codebase reference, CapCraft as the mobile interaction reference, and ImageFlow as the browser UX reference. Do not merge all three codebases. First isolate and test browser-compatible engine components; build the web shell in the existing Ghous Cut React project.

### Manual device test checklist (not yet executed)

Run this against a preview build on each target browser before merging:

1. Create a new project, import one short video, one image, and one audio file.
2. Add all three to the timeline; verify preview, seek, trim, and track mute.
3. Select the image and video clips; test Fit, Fill/Crop, zoom, horizontal/vertical position, rotation, opacity, and reset. Confirm preview and exported framing match.
4. Export a 5–10 second project. Confirm the downloaded file opens, has picture and sound, and uses the extension matching its actual container (MP4 or WebM).
5. Cancel an export during media preparation and again during rendering. Confirm no partial output is presented as a finished file and a new export can start afterward.
6. Save the project, reload the page, reopen it, and verify local media still resolves.
7. Repeat on iPhone Safari, Android Chrome, and desktop Chromium/Firefox. Record browser/OS versions, output format, and any memory or playback failures.

Do not treat a successful CI build as completion of this checklist. GitHub Actions currently builds the pull-request artifact but intentionally skips deployment for pull requests, so the live main website remains unchanged.
