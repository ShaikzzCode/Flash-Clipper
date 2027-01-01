# Flash Clipper — FAST Offline Voice

## Continuous voice behavior
- Say **Flash** once to activate continuous command mode.
- Say **That's it Flash** / **Stop Flash** / **Flash off** to stop voice mode.
- Commands continue without repeating Flash.

## Layout voice grammar
- **Left 1 box** through **Left 9 boxes** → creates the requested layout on the LEFT half.
- **Right 1 box** through **Right 9 boxes** → creates the requested layout on the RIGHT half.
- Also accepts: `Left me 3 boxes banao`, `Right me 4 boxes banao`.
- Left/Right is passed explicitly to the layout action; it does not depend on the previously selected side radio.
- If image selection mode is active and a Left/Right layout command is spoken, selection mode is automatically stopped first, so the number is never treated as an image number.

## Selection voice behavior
- `Start selection` / `Selection start` / `Selection mode start` / `Selection start karo` enters selection mode.
- `Next`, `Back`, `Select`, image numbers, `Clip`, and `Fill` work inside selection mode.
- `Stop selection` / `Selection stop` / `Cancel selection` exits selection mode.
- Layout and Move commands automatically exit selection mode because they are sheet-level commands.

## Move shortcuts
- **Flash, Move** → Move to Used
- **Flash, Not move** → Move to Not Used

## Offline recognition
- Local faster-whisper Tiny, CPU INT8.
- No Chromium Web Speech API.
- No cloud speech service.

## Voice AI command expansion
- `Stop selection` / `Selection stop` stops only image-selection mode. Flash remains continuously armed.
- The voice session stops only with `FLASH THATS IT`, `STOP FLASH`, `FLASH OFF`, etc.
- Layout grammar accepts Left/Right in multiple positions, e.g. `Left 3 boxes`, `3 boxes on left`, `Layout 3 right`, plus common Hinglish/Hindi number and side variants.
- Scale commands: `1x clip`, `1.1x clip`, `1.2x clip`, `1.5x clip`, `2x clip`, and the same for Fill.
- Smart commands: `Smart Clip`, `Smart Fill`, `Smart Object Clip`, `Smart Object Fill`.
- A scale/smart command temporarily applies the requested mode and restores the toolbar's previous settings after the operation.
- Whisper now uses a small audio pre-roll and an expanded Flash Clipper command vocabulary to improve recognition of the first word, numbers, Left/Right, Clip/Fill, and Smart Object commands.

## PRO Voice Selection additions
- `Start selection serially 10` / `Serially 10` selects images 1 through 10.
- `10 se 25 tak select karo` / `10 to 25 select` selects the inclusive range.
- `Select all` selects every loaded image.
- `Unselect` / `Deselect` removes selection only from the currently focused image, if it is selected.
- `Stop selection` exits selection mode but keeps Flash continuously listening. Only `FLASH THATS IT` (or the configured Flash stop phrase) ends the active voice session.
- Normal conversational replies are editable separately in `normal_replies.json`; add user phrases and bot replies there without touching the command JSON.
- The microphone button remains in the root Images toolbar.
## Continuous Voice Pause / Resume
- Say `Ruko Flash`, `Wait`, `Flash Wait`, `No Command`, `No Commands`, `Command mat lo`, `Commands mat lo`, `Ek minute ruko`, or `Wait karo` to pause **command intake only**. The microphone/voice engine keeps listening.
- While paused, normal commands are ignored. Say `Flash`, `Hey Flash`, or `Activate Flash` to resume; Flash acknowledges and immediately starts accepting commands again.
- `FLASH THATS IT` still fully stops the active voice session.
- `normal_replies.json` is independent from `voice_commands.json`; add casual user phrases and bot replies there. Normal replies use tolerant matching for small Whisper transcription differences.

## Production voice installer

- `npm run build` creates the Windows NSIS installer in `dist`.
- `normal_replies.json` and `setup_voice.bat` are included in the installer.
- The writable offline voice runtime is stored under `%LOCALAPPDATA%\Flash Clipper\voice`, not inside Program Files.
- On the first Voice-button press, Flash Clipper automatically creates the Python environment and downloads the faster-whisper Tiny model.
- Python 3.10/3.11/3.12 must be installed on Windows. After the one-time setup, recognition is fully local/offline.


## PSD thumbnail fixes
- PSD thumbnail resource parsing reads the `compressedSize` field at offset 20 in the 28-byte thumbnail header.
- The helper tries the embedded JPEG first, then `psd-tools`, Photoshop COM, and Pillow.
- The Python helper is copied to the packaged application's Resources directory so it remains executable outside `app.asar`.
- Install Python 3 and the optional image libraries for the best fallback coverage:
  `py -3 -m pip install Pillow psd-tools pywin32`
- Embedded JPEG thumbnails work without those optional packages.


## v1.3.0 — AUTO WORK

- Added a dedicated AUTO WORK tab for multi-sheet album production.
- Live count of selected unused photos.
- Dynamic per-sheet LEFT and RIGHT Layout Builder selectors (presets 1–9).
- Per-sheet custom PSD filename and output-folder selection.
- Sequential fresh RAPID BG sheet creation, existing Rapid Album layout geometry, random rounded/normal corner style, and PSD saving.
- Checks required photo count before starting and warns with the exact shortage instead of creating empty boxes.
- Marks photos USED only after their sheet clips successfully and saves successfully.
- Keeps the existing Photoshop native clipping IPC and Flash Clipper clipping JSX pipeline unchanged.


## AUTO WORK — multi-sheet Photoshop production
- Select unused photos in the Images tab, set the sheet count, choose LEFT/RIGHT Layout Builder presets, and choose one output folder.
- AUTO WORK validates the exact total box capacity and refuses to start if there are too few or too many selected photos.
- Each sheet is built sequentially through the existing Rapid Album headless actions, then filled by the existing Flash Clipper native layer-ID clipping dispatcher and saved as a layered PSD.
- Photos are marked USED only after the clipping results are verified and the PSD save succeeds.
- Existing output PSD filenames are checked before processing; existing files are never overwritten.
- Each side supports Layout 1–9 (1–9 boxes), so one sheet can hold up to 18 photos total. More photos require additional sheets.
- The stable `scripts/flash_clipper.jsx` clipping implementation is preserved unchanged.


## Optional A-Scale subject-aware framing

The Images toolbar includes an **A-Scale** checkbox (off by default). When enabled,
Flash Clipper runs one local batch detection pass for the selected images and passes
normalized subject bounds to Photoshop. Detection results, including misses, are
cached for the current file version. When A-Scale is off, the original clipping
placement routine is used unchanged.

A-Scale uses OpenCV's built-in HOG people detector; it requires no downloaded model.
Install the optional dependency from the project folder:

```bat
py -m pip install opencv-python-headless
```

If `py` is unavailable, use `python -m pip install opencv-python-headless`.
If Python or OpenCV is unavailable, or no reliable full-body detection is found,
A-Scale safely falls back to the original cover-and-center placement for that photo.
For packaged builds, `scripts/subject_detector.py` is included as an extra resource.


## A-Scale subject-aware framing (optional)

Enable **A-Scale** in the Images toolbar before Clip, Fill, AUTO SHEET or AUTO WORK. It uses local OpenCV Haar face/upper-body detection (with HOG full-body fallback), combines detected people into one subject region, then scales the subject to occupy the available clipping-box area while preserving full-photo coverage. If detection cannot find a reliable subject, the existing normal fit is used.

Install the optional detector dependency with `py -3 -m pip install -r scripts/requirements-subject.txt` (Windows) or `python3 -m pip install -r scripts/requirements-subject.txt`.

## Live image-folder updates

After loading a folder, Flash Clipper watches its root, `used`, and `not used` directories. File adds, deletes and moves are reconciled per filename; visible image cards are updated without a full folder scan or grid rebuild. Thumbnail cache identity is content-based, so moving a photo does not require generating its thumbnail again. The Refresh button remains available for manual recovery.
