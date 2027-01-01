// main.js
// Flash Clipper - main process
// Developer: Faizal Shaik

const { app, BrowserWindow, ipcMain, dialog, screen, protocol, net, session } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

let nativeVoiceProcess = null;

let sharp = null;
try {
    sharp = require('sharp');
} catch (e) {
    console.error('sharp is not installed - run "npm install" first.', e);
}

const SUPPORTED_EXT = ['.jpg', '.jpeg', '.png', '.webp'];
const ASSET_IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff'];
const ASSET_PSD_EXT = ['.psd'];
const DEFAULT_ASSET_SETTINGS = {
    backgrounds: 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Presets\\Scripts\\Rapid Assets\\backgrounds',
    stickers: 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Presets\\Scripts\\Rapid Assets\\Flowers',
    masks: 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Presets\\Scripts\\Rapid Assets\\masks',
    layouts: ''
};
const THUMB_SIZE = 320;
const THUMB_CONCURRENCY = 4;
// Python scripts cannot be executed from inside app.asar. electron-builder
// copies this helper to the app's Resources directory for packaged builds.
const PY_THUMB_SCRIPT = app.isPackaged
    ? path.join(process.resourcesPath, 'python_psd_thumbnail.py')
    : path.join(__dirname, 'python_psd_thumbnail.py');

function runPythonThumbnail(inputPath, outputPath) {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(PY_THUMB_SCRIPT)) {
            return reject(new Error('PSD thumbnail helper is missing: ' + PY_THUMB_SCRIPT));
        }

        const candidates = process.platform === 'win32'
            ? [{ exe: 'py', prefix: ['-3'] }, { exe: 'python', prefix: [] }, { exe: 'python3', prefix: [] }]
            : [{ exe: 'python3', prefix: [] }, { exe: 'python', prefix: [] }];

        let index = 0;
        let lastError = '';

        const tryNext = () => {
            if (index >= candidates.length) {
                return reject(new Error(lastError || 'Python 3 was not found. Install Python 3 to enable PSD thumbnails.'));
            }

            const candidate = candidates[index++];
            const args = [...candidate.prefix, PY_THUMB_SCRIPT, inputPath, outputPath, String(THUMB_SIZE)];
            let stderr = '';
            let settled = false;
            let child;

            try {
                child = spawn(candidate.exe, args, {
                    windowsHide: true,
                    stdio: ['ignore', 'ignore', 'pipe']
                });
            } catch (err) {
                lastError = err.message;
                return tryNext();
            }

            child.stderr.on('data', chunk => {
                stderr += chunk.toString();
                if (stderr.length > 12000) stderr = stderr.slice(-12000);
            });

            child.on('error', err => {
                if (settled) return;
                settled = true;
                lastError = err.message;
                tryNext();
            });

            child.on('close', code => {
                if (settled) return;
                settled = true;

                if (code === 0 && fs.existsSync(outputPath)) {
                    try {
                        const fd = fs.openSync(outputPath, 'r');
                        const sig = Buffer.alloc(2);
                        fs.readSync(fd, sig, 0, 2, 0);
                        fs.closeSync(fd);
                        if (sig[0] === 0xff && sig[1] === 0xd8) return resolve();
                    } catch (_) { }
                }

                lastError = stderr.trim() || (candidate.exe + ' exited with code ' + code);
                tryNext();
            });
        };

        tryNext();
    });
}

protocol.registerSchemesAsPrivileged([
    {
        scheme: 'fc-thumb',
        privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true }
    }
]);

let mainWindow = null;
// -----------------------------------------------------------------------------
// Voice setup Toast progress sender
// -----------------------------------------------------------------------------
function sendVoiceToast(message, progress = null, type = 'loading') {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    mainWindow.webContents.send('voice:toast', {
        message,
        progress,
        type
    });
}


let cacheDir = null;
let tempDir = null;

function createWindow() {
    const display = screen.getPrimaryDisplay();
    const { width: screenW, height: screenH } = display.workAreaSize;

    const winW = Math.round(screenW * 0.7);
    const winH = Math.round(screenH * 0.42);
    const x = Math.round((screenW - winW) / 2) + display.workArea.x;
    const y = display.workArea.y + screenH - winH - 8;

    mainWindow = new BrowserWindow({
        width: winW,
        height: winH,
        x, y,
        minWidth: Math.max(420, Math.round(screenW * 0.30)),
        minHeight: Math.max(220, Math.round(screenH * 0.25)),
        alwaysOnTop: true,
        resizable: true,
        movable: true,
        frame: false,
        backgroundColor: '#15161a',
        title: 'Flash Clipper',
        icon: fs.existsSync(path.join(__dirname, 'FlashClipper.ico')) ? path.join(__dirname, 'FlashClipper.ico') : undefined,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false
        }
    });

    // Ctrl+W must never close Flash Clipper. Photoshop keeps receiving its own
    // shortcuts when Flash Clipper is not focused.
    mainWindow.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.control && !input.alt && !input.shift &&
            String(input.key || '').toLowerCase() === 'w') {
            event.preventDefault();
        }
    });

    mainWindow.loadFile('index.html');
    // Flash Clipper is a companion panel: keep it visible/always-on-top but
    // start without taking keyboard focus away from Photoshop.
    mainWindow.once('ready-to-show', () => {
        // Show without stealing focus from Photoshop. Keep the window focusable;
        // renderer enables/disables focus only when the pointer crosses the app boundary.
        mainWindow.showInactive();
    });
}


// -----------------------------------------------------------------------------
// Fully offline voice control
//
// Production-safe implementation:
// - Never executes setup_voice.bat directly from app.asar.
// - Copies required voice runtime files to:
//   %LOCALAPPDATA%\Flash Clipper\voice
// - setup_voice.bat runs from that writable folder.
// - voice_whisper.py also runs from that writable folder.
// - Python venv and Whisper model stay outside Program Files / app.asar.
// -----------------------------------------------------------------------------

function getVoiceDataDir() {
    const base = process.env.LOCALAPPDATA || app.getPath('userData');
    return path.join(base, 'Flash Clipper', 'voice');
}

function getVoiceRuntimePaths() {
    const root = getVoiceDataDir();

    return {
        root,

        // Writable local Python environment
        py: path.join(
            root,
            'voice_env',
            'Scripts',
            'python.exe'
        ),

        // Writable local Whisper model
        model: path.join(
            root,
            'voice-model-whisper'
        ),

        // IMPORTANT:
        // These are LOCAL COPIES, not files inside app.asar.
        script: path.join(
            root,
            'scripts',
            'voice_whisper.py'
        ),

        requirements: path.join(
            root,
            'scripts',
            'requirements-voice.txt'
        ),

        setup: path.join(
            root,
            'setup_voice.bat'
        )
    };
}


// -----------------------------------------------------------------------------
// Copy voice support files from the packaged app to LocalAppData.
//
// Electron can READ files from app.asar, but external programs such as
// Python/cmd.exe cannot reliably execute/use paths inside app.asar.
//
// Therefore we copy the required files to a normal writable Windows folder.
// -----------------------------------------------------------------------------

async function ensureVoiceSupportFiles() {

    sendVoiceToast('Preparing offline voice files...', 5, 'loading');

    const vp = getVoiceRuntimePaths();

    await fsp.mkdir(vp.root, { recursive: true });
    await fsp.mkdir(path.dirname(vp.script), { recursive: true });

    sendVoiceToast('Checking voice installation files...', 10, 'loading');

    const packagedVoiceRoot = app.isPackaged
        ? path.join(process.resourcesPath, 'voice')
        : __dirname;

    const sourceSetup = path.join(
        packagedVoiceRoot,
        'setup_voice.bat'
    );

    const sourceVoiceScript = path.join(
        packagedVoiceRoot,
        'scripts',
        'voice_whisper.py'
    );

    const sourceRequirements = path.join(
        packagedVoiceRoot,
        'scripts',
        'requirements-voice.txt'
    );

    const requiredSources = [
        {
            source: sourceSetup,
            destination: vp.setup
        },
        {
            source: sourceVoiceScript,
            destination: vp.script
        },
        {
            source: sourceRequirements,
            destination: vp.requirements
        }
    ];

    sendVoiceToast('Preparing voice engine files...', 15, 'loading');

    for (const item of requiredSources) {
        if (!fs.existsSync(item.source)) {
            throw new Error(
                'Voice installation file is missing from Flash Clipper: ' +
                item.source
            );
        }

        const sourceData = await fsp.readFile(item.source);

        let shouldWrite = true;

        try {
            const existingData = await fsp.readFile(item.destination);

            if (
                existingData.length === sourceData.length &&
                existingData.equals(sourceData)
            ) {
                shouldWrite = false;
            }
        } catch (e) {
            // Destination does not exist.
        }

        if (shouldWrite) {
            sendVoiceToast('Copying ' + path.basename(item.source) + '...', 20, 'loading');
            await fsp.writeFile(item.destination, sourceData);
        }
    }

    return vp;
}


// -----------------------------------------------------------------------------
// Run the production-safe voice setup.
//
// IMPORTANT:
// setup_voice.bat is executed from LocalAppData, NOT from app.asar.
// -----------------------------------------------------------------------------

function runVoiceSetup() {
    return new Promise(async (resolve, reject) => {
        try {
            const vp = await ensureVoiceSupportFiles();

            if (!fs.existsSync(vp.setup)) {
                return reject(
                    new Error(
                        'Voice setup file was not copied correctly.'
                    )
                );
            }

            const child = spawn(
                'cmd.exe',
                [
                    '/d',
                    '/s',
                    '/c',
                    'call',
                    vp.setup
                ],
                {
                    cwd: vp.root,
                    windowsHide: false,

                    env: {
                        ...process.env,

                        // Used by setup_voice.bat
                        FLASH_CLIPPER_DATA: vp.root
                    }
                }
            );

            let out = '';
            let err = '';

            if (child.stdout) {
                let progressBuffer = '';

                child.stdout.on('data', d => {
                    const chunk = d.toString();

                    out += chunk;
                    progressBuffer += chunk;

                    console.log('[Flash Clipper Voice Setup]', chunk.trim());

                    const lines = progressBuffer.split(/\r?\n/);
                    progressBuffer = lines.pop() || '';

                    for (const rawLine of lines) {
                        const line = rawLine.replace(/\x1B\[[0-9;]*[A-Za-z]/g, '').trim();

                        if (!line) continue;

                        // Python / environment preparation
                        if (/searching for python|testing python|python launcher/i.test(line)) {
                            sendVoiceToast('Checking Python installation...', 25, 'loading');
                        }

                        else if (/creating.*environment|voice environment/i.test(line)) {
                            sendVoiceToast('Preparing voice environment...', 35, 'loading');
                        }

                        // Package installation
                        else if (/upgrading pip|installing.*packages|installing faster-whisper/i.test(line)) {
                            sendVoiceToast('Installing offline voice engine...', 45, 'loading');
                        }

                        // Whisper model download
                        else if (/downloading:|downloading.*model|fetching \d+ files/i.test(line)) {
                            sendVoiceToast('Downloading Whisper voice model...', 65, 'loading');
                        }

                        // Read Hugging Face's actual percentage when available
                        const match = line.match(/(\d{1,3})%/);

                        if (match && /fetching|download|\.bin|\.safetensors/i.test(line)) {
                            const actualPercent = Math.min(99, Math.max(65, Number(match[1])));

                            sendVoiceToast(
                                'Downloading Whisper voice model... ' + match[1] + '%',
                                actualPercent,
                                'loading'
                            );
                        }

                        else if (/verifying whisper model|final voice installation verification/i.test(line)) {
                            sendVoiceToast('Verifying offline voice installation...', 95, 'loading');
                        }

                        else if (/voice setup complete|offline voice installation is ready/i.test(line)) {
                            sendVoiceToast('Offline voice installation complete!', 100, 'success');
                        }
                    }
                });
            }

            if (child.stderr) {
                child.stderr.on('data', d => {
                    err += d.toString();
                    console.error('[Flash Clipper Voice Setup]', d.toString().trim());
                });
            }

            child.on('error', error => {
                reject(
                    new Error(
                        'Could not start Flash Clipper voice setup: ' +
                        error.message
                    )
                );
            });

            child.on('close', code => {
                const modelFile = path.join(
                    vp.model,
                    'model.bin'
                );

                if (
                    code === 0 &&
                    fs.existsSync(vp.py) &&
                    fs.existsSync(modelFile)
                ) {
                    sendVoiceToast('Offline voice installation complete!', 100, 'success');
                    resolve({
                        ok: true,
                        output: out
                    });

                    return;
                }

                const details = (
                    err ||
                    out ||
                    ('Voice setup failed with exit code ' + code + '.')
                )
                    .trim()
                    .slice(-5000);
                sendVoiceToast('Voice setup failed: ' + details, null, 'error');
                reject(
                    new Error(details)
                );
            });

        } catch (error) {
            reject(error);
        }
    });
}


// -----------------------------------------------------------------------------
// Voice setup IPC
// -----------------------------------------------------------------------------

ipcMain.handle('voice:setup', async () => {

    console.log('🔥 VOICE SETUP CALLED');
    if (process.platform !== 'win32') {
        throw new Error(
            'Offline voice setup currently requires Windows.'
        );
    }

    const vp = await ensureVoiceSupportFiles();

    const modelFile = path.join(
        vp.model,
        'model.bin'
    );

    if (
        fs.existsSync(vp.py) &&
        fs.existsSync(modelFile)
    ) {
        return {
            ok: true,
            alreadyInstalled: true,
            root: vp.root
        };
    }

    return await runVoiceSetup();
});


// -----------------------------------------------------------------------------
// Start offline Whisper voice engine
// -----------------------------------------------------------------------------

ipcMain.handle('voice:start', async () => {
    console.log('🔥 VOICE START CALLED');
    if (process.platform !== 'win32') {
        throw new Error(
            'Offline voice control currently requires Windows.'
        );
    }

    if (
        nativeVoiceProcess &&
        !nativeVoiceProcess.killed
    ) {
        return {
            ok: true,
            alreadyRunning: true
        };
    }

    // Make sure the Python script + requirements exist OUTSIDE app.asar.
    const vp = await ensureVoiceSupportFiles();

    const modelFile = path.join(
        vp.model,
        'model.bin'
    );

    // First Mic press:
    // create venv + install dependencies + download model.
    if (
        !fs.existsSync(vp.py) ||
        !fs.existsSync(modelFile)
    ) {
        await runVoiceSetup();
    }

    if (!fs.existsSync(vp.py)) {
        throw new Error(
            'Offline voice Python runtime is missing after setup.'
        );
    }

    if (!fs.existsSync(modelFile)) {
        throw new Error(
            'Offline Whisper model is missing after setup.'
        );
    }

    if (!fs.existsSync(vp.script)) {
        throw new Error(
            'Offline Whisper engine script is missing from LocalAppData.'
        );
    }

    nativeVoiceProcess = spawn(
        vp.py,
        [vp.script],
        {
            cwd: vp.root,
            windowsHide: true,

            stdio: [
                'ignore',
                'pipe',
                'pipe'
            ],

            env: {
                ...process.env,

                FLASH_CLIPPER_VOICE_ROOT: vp.root,

                // Explicit model location for the Python engine.
                FLASH_CLIPPER_VOICE_MODEL: vp.model
            }
        }
    );

    let settled = false;
    let resolveStart;
    let rejectStart;

    const startup = new Promise((resolve, reject) => {
        resolveStart = resolve;
        rejectStart = reject;
    });

    const startupTimer = setTimeout(() => {
        if (!settled) {
            settled = true;

            rejectStart(
                new Error(
                    'Offline voice engine did not become ready within 10 seconds. ' +
                    'Check the microphone and run scripts\\test_offline_voice.bat.'
                )
            );
        }
    }, 10000);

    let stdoutBuffer = '';

    nativeVoiceProcess.stdout.setEncoding('utf8');

    nativeVoiceProcess.stdout.on(
        'data',
        chunk => {
            stdoutBuffer += String(chunk);

            const lines = stdoutBuffer.split(/\r?\n/);

            stdoutBuffer = lines.pop() || '';

            for (
                const line of lines
                    .map(x => x.trim())
                    .filter(Boolean)
            ) {
                try {
                    const data = JSON.parse(line);

                    // Engine error during startup
                    if (
                        data.type === 'error' &&
                        !settled
                    ) {
                        settled = true;

                        clearTimeout(
                            startupTimer
                        );

                        rejectStart(
                            new Error(
                                data.message ||
                                'Offline voice engine failed.'
                            )
                        );
                    }

                    // Send voice events to renderer
                    if (
                        mainWindow &&
                        !mainWindow.isDestroyed()
                    ) {
                        if (
                            data.type === 'transcript'
                        ) {
                            mainWindow.webContents.send(
                                'voice:transcript',
                                data
                            );
                        }

                        else if (
                            data.type === 'partial'
                        ) {
                            mainWindow.webContents.send(
                                'voice:partial',
                                data
                            );
                        }

                        else if (
                            data.type === 'error'
                        ) {
                            mainWindow.webContents.send(
                                'voice:error',
                                data.message ||
                                'Offline voice error.'
                            );
                        }

                        else if (
                            data.type === 'ready'
                        ) {
                            mainWindow.webContents.send(
                                'voice:status',
                                data
                            );
                        }
                    }

                    // Whisper engine is ready
                    if (
                        data.type === 'ready' &&
                        !settled
                    ) {
                        settled = true;

                        clearTimeout(
                            startupTimer
                        );

                        resolveStart({
                            ok: true,
                            engine: 'whisper',
                            offline: true,
                            device: data.device,
                            root: vp.root
                        });
                    }

                } catch (_) {
                    // Ignore non-JSON stdout lines.
                }
            }
        }
    );

    let stderr = '';

    nativeVoiceProcess.stderr.setEncoding('utf8');

    nativeVoiceProcess.stderr.on(
        'data',
        chunk => {
            stderr += String(chunk);

            console.error(
                '[Offline Voice]',
                String(chunk).trim()
            );
        }
    );

    nativeVoiceProcess.on(
        'error',
        err => {
            if (!settled) {
                settled = true;

                clearTimeout(
                    startupTimer
                );

                rejectStart(err);
            }

            if (
                mainWindow &&
                !mainWindow.isDestroyed()
            ) {
                mainWindow.webContents.send(
                    'voice:error',
                    err.message ||
                    String(err)
                );
            }

            nativeVoiceProcess = null;
        }
    );

    nativeVoiceProcess.on(
        'exit',
        code => {
            if (!settled) {
                settled = true;

                clearTimeout(
                    startupTimer
                );

                rejectStart(
                    new Error(
                        stderr.trim() ||
                        `Offline Whisper engine stopped during startup (code ${code}).`
                    )
                );
            }

            if (
                mainWindow &&
                !mainWindow.isDestroyed() &&
                code !== 0
            ) {
                mainWindow.webContents.send(
                    'voice:error',
                    stderr.trim() ||
                    `Offline Whisper engine stopped (code ${code}).`
                );
            }

            nativeVoiceProcess = null;
        }
    );

    return startup;
});


// -----------------------------------------------------------------------------
// Stop offline voice engine
// -----------------------------------------------------------------------------

ipcMain.handle('voice:stop', async () => {
    if (
        nativeVoiceProcess &&
        !nativeVoiceProcess.killed
    ) {
        try {
            nativeVoiceProcess.kill();
        } catch (_) { }
    }

    nativeVoiceProcess = null;

    return {
        ok: true
    };
});





// Offline Windows TTS. Uses the installed SAPI voice; no network request.
ipcMain.handle('voice:speak', async (_evt, text) => {
    if (process.platform !== 'win32') return { ok: false };
    const value = String(text || '').trim();
    if (!value) return { ok: true };
    const ps = process.env.WINDIR
        ? path.join(process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        : 'powershell.exe';
    return new Promise(resolve => {
        const safe = value.replace(/`/g, '``').replace(/'/g, "''");
        const child = spawn(ps, [
            '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
            '-Command', `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Speak('${safe}'); $s.Dispose()`
        ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        child.stderr.on('data', d => { err += d.toString(); });
        child.on('close', code => resolve({ ok: code === 0, error: code === 0 ? null : (err.trim() || `TTS stopped (code ${code})`) }));
        child.on('error', e => resolve({ ok: false, error: e.message }));
    });
});

app.whenReady().then(async () => {
    // Voice control uses the browser microphone permission. Only allow it for
    // Flash Clipper's own renderer.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(permission === 'media' || permission === 'microphone');
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
        return permission === 'media' || permission === 'microphone';
    });

    cacheDir = path.join(app.getPath('userData'), 'thumbcache');
    tempDir = path.join(app.getPath('temp'), 'flash-clipper');
    await fsp.mkdir(cacheDir, { recursive: true });
    await fsp.mkdir(tempDir, { recursive: true });

    protocol.handle('fc-thumb', (request) => {
        const key = decodeURIComponent(request.url.replace('fc-thumb://', '').replace(/\/$/, ''));
        const filePath = path.join(cacheDir, key);
        return net.fetch('file://' + filePath.replace(/\\/g, '/'));
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('before-quit', () => {
    stopImageFolderWatch();
    if (nativeVoiceProcess && !nativeVoiceProcess.killed) { try { nativeVoiceProcess.kill(); } catch (_) { } }
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (err) => {
    console.error('[Flash Clipper] uncaughtException:', err && err.stack ? err.stack : err);
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:error', String(err && err.message ? err.message : err));
    }
});

process.on('unhandledRejection', (reason) => {
    console.error('[Flash Clipper] unhandledRejection:', reason);
});

// ---------------------------------------------------------------------------
// Window control IPC (custom title bar)
// ---------------------------------------------------------------------------
ipcMain.on('win:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.on('win:close', () => mainWindow && mainWindow.close());
ipcMain.on('win:toggle-always-on-top', (evt, val) => {
    if (mainWindow) mainWindow.setAlwaysOnTop(!!val);
});
ipcMain.on('win:set-focusable', (evt, val) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const want = !!val;
    if (mainWindow.isFocusable() === want) {
        if (want && !mainWindow.isFocused()) mainWindow.focus();
        return;
    }
    mainWindow.setFocusable(want);
    if (want && !mainWindow.isFocused()) mainWindow.focus();
});

// ---------------------------------------------------------------------------
// Live, per-file watcher for the image root plus Used / Not Used subfolders.
// It reconciles only the filename reported by fs.watch; it never rescans a folder.
let activeImageWatch = null;
function stopImageFolderWatch() {
    if (!activeImageWatch) return;
    for (const w of activeImageWatch.watchers.values()) { try { w.close(); } catch (_) {} }
    for (const t of activeImageWatch.timers.values()) clearTimeout(t);
    activeImageWatch = null;
}
function startImageFolderWatch(folderPath) {
    stopImageFolderWatch();
    const state = { folderPath, watchers: new Map(), timers: new Map() };
    activeImageWatch = state;
    const dirs = { root: folderPath, used: path.join(folderPath, 'used'), 'not-used': path.join(folderPath, 'not used') };
    const bind = (bucket) => {
        const dir = dirs[bucket];
        if (state.watchers.has(bucket) || !fs.existsSync(dir)) return;
        try {
            const watcher = fs.watch(dir, { persistent: false }, (_kind, filename) => {
                if (!filename) return;
                const name = Buffer.isBuffer(filename) ? filename.toString() : String(filename);
                if (!name || name.startsWith('.')) return;
                const key = bucket + '|' + name.toLowerCase();
                clearTimeout(state.timers.get(key));
                state.timers.set(key, setTimeout(async () => {
                    state.timers.delete(key);
                    if (activeImageWatch !== state || !mainWindow || mainWindow.isDestroyed()) return;
                    const ext = path.extname(name).toLowerCase();
                    if (!SUPPORTED_EXT.includes(ext)) return;
                    // Resolve final location after Windows rename/atomic-move notifications settle.
                    const candidates = [
                        ['root', path.join(dirs.root, name)],
                        ['used', path.join(dirs.used, name)],
                        ['not-used', path.join(dirs['not-used'], name)]
                    ];
                    let found = null;
                    for (const [where, full] of candidates) {
                        try {
                            const st = await fsp.stat(full);
                            if (st.isFile()) { found = { bucket: where, file: { path: full, name, size: st.size, mtimeMs: st.mtimeMs } }; break; }
                        } catch (_) {}
                    }
                    mainWindow.webContents.send('folder:file-event', {
                        folderPath, name, type: found ? 'upsert' : 'unlink',
                        bucket: found ? found.bucket : null, file: found ? found.file : null
                    });
                }, 180));
            });
            watcher.on('error', () => { try { watcher.close(); } catch (_) {} state.watchers.delete(bucket); });
            state.watchers.set(bucket, watcher);
        } catch (_) {}
    };
    bind('root'); bind('used'); bind('not-used');
    // Re-bind child watchers if the user creates Used / Not Used in Explorer.
    const rootWatcher = state.watchers.get('root');
    if (rootWatcher) rootWatcher.on('change', (_event, filename) => {
        if (!filename) return;
        const name = Buffer.isBuffer(filename) ? filename.toString() : String(filename);
        if (name.toLowerCase() === 'used') bind('used');
        if (name.toLowerCase() === 'not used') bind('not-used');
    });
}

// Folder selection + scanning
// ---------------------------------------------------------------------------
ipcMain.handle('folder:select', async () => {
    const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    if (owner) { owner.show(); owner.focus(); }
    const res = await dialog.showOpenDialog(owner, { properties: ['openDirectory'] });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
});

ipcMain.handle('folder:unwatch', async () => { stopImageFolderWatch(); return true; });
ipcMain.handle('folder:usedCount', async (_evt, folderPath) => {
    if (!folderPath) return 0;
    try { const entries = await fsp.readdir(path.join(folderPath, 'used'), { withFileTypes: true }); return entries.filter(e => e.isFile() && SUPPORTED_EXT.includes(path.extname(e.name).toLowerCase())).length; } catch (_) { return 0; }
});
ipcMain.handle('folder:scan', async (evt, folderPath) => {
    if (!folderPath || typeof folderPath !== 'string') throw new Error('Invalid folder path.');
    const stat = await fsp.stat(folderPath);
    if (!stat.isDirectory()) throw new Error('Selected path is not a folder.');
    const entries = await fsp.readdir(folderPath, { withFileTypes: true });
    const usedDir = path.join(folderPath, 'used');
    let usedSet = new Set();
    try {
        const usedEntries = await fsp.readdir(usedDir);
        usedSet = new Set(usedEntries.map((n) => n));
    } catch (_) { /* Used folder may not exist yet. */ }
    const images = [];
    for (const entry of entries) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUPPORTED_EXT.includes(ext)) continue;
        const fullPath = path.join(folderPath, entry.name);
        const st = await fsp.stat(fullPath);
        images.push({ path: fullPath, name: entry.name, size: st.size, mtimeMs: st.mtimeMs, used: usedSet.has(entry.name) });
    }
    images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    startImageFolderWatch(folderPath);
    return images;
});

// ---------------------------------------------------------------------------
// Thumbnails (cached, async, EXIF-orientation corrected)
// ---------------------------------------------------------------------------
async function thumbKeyFor(filePath, mtimeMs, size) {
    // Build a lightweight content signature, not a path signature. Moving the
    // same photo between root / Used / Not Used keeps the exact cached JPEG.
    const fd = await fsp.open(filePath, 'r');
    try {
        const sampleSize = Math.min(65536, Math.max(0, Number(size) || 0));
        const head = Buffer.alloc(sampleSize);
        if (sampleSize) await fd.read(head, 0, sampleSize, 0);
        let tail = Buffer.alloc(0);
        if ((Number(size) || 0) > sampleSize) {
            const tailSize = Math.min(65536, Number(size) - sampleSize);
            tail = Buffer.alloc(tailSize);
            await fd.read(tail, 0, tailSize, Math.max(0, Number(size) - tailSize));
        }
        const hash = crypto.createHash('sha256').update(String(size)).update('|').update(String(mtimeMs)).update(head).update(tail).digest('hex');
        return hash + '.jpg';
    } finally { await fd.close(); }
}

async function isValidJpegFile(filePath) {
    let handle;
    try {
        const stat = await fsp.stat(filePath);
        if (!stat.isFile() || stat.size < 100) return false;
        handle = await fsp.open(filePath, 'r');
        const head = Buffer.alloc(2);
        const tail = Buffer.alloc(2);
        await handle.read(head, 0, 2, 0);
        await handle.read(tail, 0, 2, stat.size - 2);
        return head[0] === 0xff && head[1] === 0xd8 &&
            tail[0] === 0xff && tail[1] === 0xd9;
    } catch (_) {
        return false;
    } finally {
        if (handle) {
            try { await handle.close(); } catch (_) { }
        }
    }
}

async function readPsdHeader(filePath) {
    const fh = await fsp.open(filePath, 'r');
    try {
        const b = Buffer.alloc(26);
        await fh.read(b, 0, 26, 0);
        if (b.toString('ascii', 0, 4) !== '8BPS') throw new Error('Invalid PSD file.');
        return { height: b.readUInt32BE(14), width: b.readUInt32BE(18) };
    } finally { await fh.close(); }
}

async function extractPsdThumbnail(filePath, outPath) {
    const data = await fsp.readFile(filePath);
    if (data.length < 26 || data.toString('ascii', 0, 4) !== '8BPS') throw new Error('Invalid PSD file.');
    let p = 26;
    const colorLen = data.readUInt32BE(26); p = 30 + colorLen;
    if (p + 4 > data.length) throw new Error('PSD color data section is truncated.');
    const resLen = data.readUInt32BE(p); p += 4;
    const end = Math.min(p + resLen, data.length);
    while (p + 12 <= end) {
        if (data.toString('ascii', p, p + 4) !== '8BIM') break;
        const id = data.readUInt16BE(p + 4);
        let q = p + 6;
        const n = data[q]; q += 1 + n;
        if (((1 + n) & 1) !== 0) q += 1;
        if (q + 4 > end) break;
        const len = data.readUInt32BE(q); q += 4;
        const next = q + len + (len & 1);
        if ((id === 1033 || id === 1036) && q + 28 <= end) {
            const fmt = data.readUInt32BE(q);
            const w = data.readUInt32BE(q + 4), h = data.readUInt32BE(q + 8);
            const bytes = data.readUInt32BE(q + 20);
            const start = q + 28;
            if (fmt === 1 && bytes > 0 && start + bytes <= q + len) {
                const jpg = data.subarray(start, start + bytes);
                if (jpg[0] === 0xff && jpg[1] === 0xd8 && jpg[jpg.length - 2] === 0xff && jpg[jpg.length - 1] === 0xd9) {
                    await fsp.writeFile(outPath, jpg);
                    return;
                }
            }
        }
        p = next;
    }
    throw new Error('PSD has no embedded JPEG thumbnail.');
}

async function ensureThumbnail(filePath, mtimeMs, size) {
    const key = await thumbKeyFor(filePath, mtimeMs, size);
    const cachedPath = path.join(cacheDir, key);

    let meta = { width: 0, height: 0, orientation: 'landscape' };

    // Old releases could leave truncated/invalid PSD JPEGs in the cache.
    // Validate the cached file before reusing it, and rebuild damaged entries.
    if (!(await isValidJpegFile(cachedPath))) {
        try { await fsp.unlink(cachedPath); } catch (_) { }

        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.psd') {
            // Fast native extraction first: most PSD files contain a JPEG
            // thumbnail resource. This avoids requiring Python for these files.
            // If the PSD has no embedded JPEG, use the Python/Photoshop fallbacks.
            try {
                await extractPsdThumbnail(filePath, cachedPath);
            } catch (embeddedError) {
                await runPythonThumbnail(filePath, cachedPath);
            }
        } else {
            if (!sharp) throw new Error('sharp module not available - run npm install');
            const image = sharp(filePath, { failOn: 'none' }).rotate();
            const buffer = await image
                .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 78 })
                .toBuffer();
            await fsp.writeFile(cachedPath, buffer);
        }
    }

    try {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.psd') {
            const h = await readPsdHeader(filePath);
            meta.width = h.width; meta.height = h.height;
            meta.orientation = h.width >= h.height ? 'landscape' : 'portrait';
        } else {
            const rawMeta = await sharp(filePath, { failOn: 'none' }).metadata();
            let w = rawMeta.width || 0;
            let h = rawMeta.height || 0;
            if (rawMeta.orientation && rawMeta.orientation >= 5) { const t = w; w = h; h = t; }
            meta.width = w; meta.height = h; meta.orientation = w >= h ? 'landscape' : 'portrait';
        }
    } catch (e) {
        // leave default meta on metadata failure - still return the thumb
    }

    return { key, meta };
}

ipcMain.handle('thumb:get', async (evt, filePath, mtimeMs, size) => {
    try {
        const { key, meta } = await ensureThumbnail(filePath, mtimeMs, size);
        return { ok: true, url: 'fc-thumb://' + key, meta };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});

ipcMain.handle('thumb:batch', async (evt, items) => {
    // items: [{path, mtimeMs, size}]
    let cursor = 0;
    const results = new Array(items.length);

    async function worker() {
        while (cursor < items.length) {
            const idx = cursor++;
            const it = items[idx];
            try {
                const { key, meta } = await ensureThumbnail(it.path, it.mtimeMs, it.size);
                results[idx] = { path: it.path, ok: true, url: 'fc-thumb://' + key, meta };
            } catch (e) {
                results[idx] = { path: it.path, ok: false, error: String(e && e.message ? e.message : e) };
            }
            if (mainWindow) {
                mainWindow.webContents.send('thumb:progress', { done: idx + 1, total: items.length, item: results[idx] });
            }
        }
    }

    const workers = [];
    for (let i = 0; i < THUMB_CONCURRENCY; i++) workers.push(worker());
    await Promise.all(workers);
    return results;
});

// ---------------------------------------------------------------------------
// USED folder management
// ---------------------------------------------------------------------------
async function moveToUsed(folderPath, fileName) {
    const usedDir = path.join(folderPath, 'used');
    await fsp.mkdir(usedDir, { recursive: true });
    const src = path.join(folderPath, fileName);
    let dest = path.join(usedDir, fileName);

    if (fs.existsSync(dest)) {
        const ext = path.extname(fileName);
        const base = path.basename(fileName, ext);
        let n = 1;
        while (fs.existsSync(dest)) {
            dest = path.join(usedDir, base + '_' + n + ext);
            n++;
        }
    }
    await fsp.rename(src, dest);
    return dest;
}

async function moveToNotUsed(folderPath, fileName) {
    // The user-facing folder name is intentionally exactly: "not used".
    const notUsedDir = path.join(folderPath, 'not used');
    await fsp.mkdir(notUsedDir, { recursive: true });
    const src = path.join(folderPath, fileName);
    let dest = path.join(notUsedDir, fileName);

    if (fs.existsSync(dest)) {
        const ext = path.extname(fileName);
        const base = path.basename(fileName, ext);
        let n = 1;
        while (fs.existsSync(dest)) {
            dest = path.join(notUsedDir, base + '_' + n + ext);
            n++;
        }
    }
    await fsp.rename(src, dest);
    return dest;
}

ipcMain.handle('thumb:clear', async () => {
    let cleared = 0;
    try {
        if (!cacheDir) return { ok: true, cleared: 0 };
        const entries = await fsp.readdir(cacheDir, { withFileTypes: true });
        for (const entry of entries) {
            const target = path.join(cacheDir, entry.name);
            await fsp.rm(target, { recursive: true, force: true });
            cleared++;
        }
        return { ok: true, cleared };
    } catch (e) {
        return { ok: false, cleared, error: String(e && e.message ? e.message : e) };
    }
});

// ---------------------------------------------------------------------------
// Asset folders + persistent settings
// ---------------------------------------------------------------------------
const settingsPath = () => path.join(app.getPath('userData'), 'asset-settings.json');

async function getAssetSettings() {
    try {
        const raw = await fsp.readFile(settingsPath(), 'utf8');
        return { ...DEFAULT_ASSET_SETTINGS, ...JSON.parse(raw) };
    } catch (e) {
        return { ...DEFAULT_ASSET_SETTINGS };
    }
}

async function saveAssetSettings(settings) {
    const safe = { ...DEFAULT_ASSET_SETTINGS, ...(settings || {}) };
    await fsp.writeFile(settingsPath(), JSON.stringify(safe, null, 2), 'utf8');
    return safe;
}

async function scanAssetFolder(folderPath, kind) {
    if (!folderPath) return [];
    let entries;
    try { entries = await fsp.readdir(folderPath, { withFileTypes: true }); }
    catch (e) { return []; }
    const allow = kind === 'layouts' ? ASSET_PSD_EXT : ASSET_IMAGE_EXT;
    const out = [];
    for (const entry of entries) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!allow.includes(ext)) continue;
        const full = path.join(folderPath, entry.name);
        const st = await fsp.stat(full);
        out.push({ path: full, name: entry.name, size: st.size, mtimeMs: st.mtimeMs, ext, kind });
    }
    out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return out;
}

ipcMain.handle('asset:settings:get', async () => getAssetSettings());
ipcMain.handle('asset:settings:save', async (evt, settings) => saveAssetSettings(settings));
ipcMain.handle('asset:scan', async (evt, folderPath, kind) => scanAssetFolder(folderPath, kind));
ipcMain.handle('fs:markUsed', async (evt, folderPath, fileName, used) => {
    try {
        if (used) {
            await moveToUsed(folderPath, fileName);
            return { ok: true, used: true };
        }
        const usedDir = path.join(folderPath, 'used');
        const src = path.join(usedDir, fileName);
        const dest = path.join(folderPath, fileName);
        if (!fs.existsSync(src)) return { ok: true, used: false };
        let finalDest = dest;
        if (fs.existsSync(finalDest)) {
            const ext = path.extname(fileName), base = path.basename(fileName, ext);
            let n = 1; while (fs.existsSync(finalDest)) finalDest = path.join(folderPath, base + '_' + n + ext), n++;
        }
        await fsp.rename(src, finalDest);
        return { ok: true, used: false, fileName: path.basename(finalDest) };
    } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
});

// ---------------------------------------------------------------------------
// Photoshop bridge
// ---------------------------------------------------------------------------
let bridgeSeq = 0;

function runPhotoshopAction(action, params) {
    return new Promise(async (resolve, reject) => {
        try {
            bridgeSeq++;
            const id = Date.now() + '_' + bridgeSeq;
            const paramsPath = path.join(tempDir, 'params_' + id + '.json');
            const resultPath = path.join(tempDir, 'result_' + id + '.txt');
            const combinedJsxPath = path.join(tempDir, 'combined_' + id + '.jsx');

            if (params !== null && params !== undefined) {
                await fsp.writeFile(paramsPath, JSON.stringify(params), 'utf8');
            } else {
                await fsp.writeFile(paramsPath, '{}', 'utf8');
            }

            const libPath = path.join(__dirname, 'scripts', 'flash_clipper.jsx');
            const lib = await fsp.readFile(libPath, 'utf8');

            const call = '\nrunAction(' + JSON.stringify(action) + ', ' + JSON.stringify(paramsPath) + ', ' + JSON.stringify(resultPath) + ');\n';
            await fsp.writeFile(combinedJsxPath, lib + call, 'utf8');

            const ps1Path = app.isPackaged
                ? path.join(process.resourcesPath, 'scripts', 'run_jsx.ps1')
                : path.join(__dirname, 'scripts', 'run_jsx.ps1');

            if (!fs.existsSync(ps1Path)) {
                return reject(new Error('Photoshop bridge script not found: ' + ps1Path));
            }
            const child = spawn('powershell.exe', [
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy', 'Bypass',
                '-File', ps1Path,
                '-JsxPath', combinedJsxPath
            ], { windowsHide: true });

            let stdout = '';
            let stderr = '';
            child.stdout.on('data', (d) => { stdout += d.toString(); });
            child.stderr.on('data', (d) => { stderr += d.toString(); });

            child.on('error', (err) => {
                cleanup();
                reject(new Error('Failed to launch PowerShell bridge: ' + err.message));
            });

            child.on('close', async (code) => {
                let resultText = '';
                try {
                    resultText = await fsp.readFile(resultPath, 'utf8');
                } catch (e) {
                    // no result file was written
                }

                const bridgeLine = stdout.split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
                cleanup();

                if (!resultText) {
                    const msg = bridgeLine.indexOf('ERROR|') === 0
                        ? bridgeLine.substring(6)
                        : (stderr || 'Photoshop did not return a result. Make sure Photoshop 2025+ is running with a document open.');
                    return reject(new Error(msg));
                }

                resolve(resultText);
            });

            function cleanup() {
                [paramsPath, resultPath, combinedJsxPath].forEach((p) => {
                    fs.unlink(p, () => { });
                });
            }
        } catch (err) {
            reject(err);
        }
    });
}

function runPhotoshopLibraryAction(action, params, libraryFileName, headlessPrefix) {
    return new Promise(async (resolve, reject) => {
        try {
            bridgeSeq++;
            const id = Date.now() + '_' + bridgeSeq;
            const paramsPath = path.join(tempDir, 'params_' + id + '.json');
            const resultPath = path.join(tempDir, 'result_' + id + '.txt');
            const combinedJsxPath = path.join(tempDir, 'combined_' + id + '.jsx');

            const payload = Object.assign({}, params || {}, { action, resultPath });
            await fsp.writeFile(paramsPath, JSON.stringify(payload), 'utf8');

            const libPath = path.join(__dirname, 'scripts', libraryFileName);
            const lib = await fsp.readFile(libPath, 'utf8');
            const prefix = headlessPrefix ? (headlessPrefix.replace('\"__RESULT_PATH__\"', JSON.stringify(resultPath)) + '\n') : '';
            // Keep ExtendScript directives at the very beginning of the combined
            // file. A bridge prefix before #target/#targetengine can make Photoshop
            // ignore the intended persistent JSX engine.
            const headerMatch = lib.match(/^(?:(?:\s*\/\/[^\r\n]*(?:\r?\n))|(?:\s*#target(?:engine)?[^\r\n]*(?:\r?\n)))+/);
            const header = headerMatch ? headerMatch[0] : '';
            const body = header ? lib.slice(header.length) : lib;
            await fsp.writeFile(combinedJsxPath, header + prefix + body, 'utf8');

            const ps1Path = app.isPackaged
                ? path.join(process.resourcesPath, 'scripts', 'run_jsx.ps1')
                : path.join(__dirname, 'scripts', 'run_jsx.ps1');

            if (!fs.existsSync(ps1Path)) {
                return reject(new Error('Photoshop bridge script not found: ' + ps1Path));
            }

            const child = spawn('powershell.exe', [
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy', 'Bypass',
                '-File', ps1Path,
                '-JsxPath', combinedJsxPath
            ], { windowsHide: true });

            let stdout = '';
            let stderr = '';
            child.stdout.on('data', d => { stdout += d.toString(); });
            child.stderr.on('data', d => { stderr += d.toString(); });
            child.on('error', err => {
                cleanup();
                reject(new Error('Failed to launch PowerShell bridge: ' + err.message));
            });
            child.on('close', async () => {
                let resultText = '';
                try { resultText = await fsp.readFile(resultPath, 'utf8'); } catch (e) { }
                const bridgeLine = stdout.split('\n').map(l => l.trim()).filter(Boolean)[0] || '';
                cleanup();
                if (!resultText) {
                    const msg = bridgeLine.indexOf('ERROR|') === 0
                        ? bridgeLine.substring(6)
                        : (stderr || 'Photoshop did not return a result. Make sure Photoshop 2025+ is running.');
                    return reject(new Error(msg));
                }
                resolve(resultText);
            });

            function cleanup() {
                [paramsPath, resultPath, combinedJsxPath].forEach(p => fs.unlink(p, () => { }));
            }
        } catch (err) {
            reject(err);
        }
    });
}

function parseSimplePsResult(text) {
    const lines = String(text || '').split(/\r?\n/);
    const status = (lines.find(l => l.startsWith('STATUS:')) || 'STATUS:ERROR').substring(7).trim();
    const message = (lines.find(l => l.startsWith('MESSAGE:')) || '').substring(8).trim();
    return { status, message, ok: status === 'OK' };
}

function parseSelectionResult(text) {
    const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
    const docLine = lines.find((l) => l.indexOf('DOC:') === 0);
    const docOpen = docLine ? docLine.split(':')[1] === '1' : false;
    const countLine = lines.find((l) => l.indexOf('COUNT:') === 0);
    const count = countLine ? parseInt(countLine.split(':')[1], 10) : 0;

    const layers = [];
    const dataLines = lines.filter((l) => l.indexOf('\t') !== -1);
    for (const line of dataLines) {
        const parts = line.split('\t');
        if (parts.length < 3) continue;
        layers.push({
            id: parseInt(parts[0], 10),
            name: parts[1],
            isBackground: parts[2] === '1',
            itemIndex: parts.length >= 4 ? parseInt(parts[3], 10) : 999999999
        });
    }
    return { docOpen, count, layers };
}

function parseClipResult(text) {
    const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
    const statusLine = lines.find((l) => l.indexOf('STATUS:') === 0);
    const status = statusLine ? statusLine.split(':')[1] : 'ERROR';
    const successLine = lines.find((l) => l.indexOf('SUCCESS:') === 0);
    const failedLine = lines.find((l) => l.indexOf('FAILED:') === 0);
    const messageLine = lines.find((l) => l.indexOf('MESSAGE:') === 0);

    const rows = [];
    for (const line of lines) {
        if (line.indexOf('\t') === -1) continue;
        const parts = line.split('\t');
        if (parts.length < 6) continue;
        rows.push({
            index: parseInt(parts[0], 10),
            status: parts[1],
            stage: parts[2],
            error: parts[3],
            imagePath: parts[4],
            layerID: parseInt(parts[5], 10)
        });
    }

    return {
        status,
        success: successLine ? parseInt(successLine.split(':')[1], 10) : 0,
        failed: failedLine ? parseInt(failedLine.split(':')[1], 10) : 0,
        message: messageLine ? messageLine.substring('MESSAGE:'.length) : null,
        rows
    };
}

// Manual "Move to Used" utility - moves files without invoking Photoshop.
ipcMain.handle('fs:moveToUsed', async (evt, folderPath, fileNames) => {
    const moved = [];
    const errors = [];
    for (const fileName of fileNames) {
        try {
            await moveToUsed(folderPath, fileName);
            moved.push(fileName);
        } catch (e) {
            errors.push({ fileName, error: String(e && e.message ? e.message : e) });
        }
    }
    return { moved, errors };
});

ipcMain.handle('fs:moveToNotUsed', async (evt, folderPath, fileNames) => {
    const moved = [];
    const errors = [];
    for (const fileName of fileNames) {
        try {
            await moveToNotUsed(folderPath, fileName);
            moved.push(fileName);
        } catch (e) {
            errors.push({ fileName, error: String(e && e.message ? e.message : e) });
        }
    }
    return { moved, errors };
});

ipcMain.handle('ps:getSelection', async () => {
    try {
        const text = await runPhotoshopAction('GET_SELECTION', null);
        return { ok: true, data: parseSelectionResult(text) };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});

// items: [{imagePath, layerID}], smartObject: bool, scale: number, folderPath: string
ipcMain.handle('ps:clip', async (evt, payload) => {
    const { items, smartObject, scale, folderPath } = payload;
    try {
        const clipParams = { items, smartObject, scale };
        const text = await runPhotoshopAction('CLIP', clipParams);
        const parsed = parseClipResult(text);

        if (parsed.message && parsed.rows.length === 0) {
            return { ok: false, error: parsed.message };
        }

        // IMPORTANT: clipping itself never moves files to USED.
        // Files are moved only by the explicit "Move to Used" button.
        return { ok: true, data: parsed };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});


// Add non-clipping assets / layouts. This deliberately uses a separate JSX action
// so the proven native clipping pipeline above remains untouched.
ipcMain.handle('ps:addAsset', async (evt, payload) => {
    try {
        const text = await runPhotoshopAction('ADD_ASSET', payload || {});
        const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
        const ok = lines.some(x => x === 'STATUS:OK');
        const msg = lines.find(x => x.indexOf('MESSAGE:') === 0);
        return { ok, data: { message: msg ? msg.substring(8) : '', lines }, error: ok ? null : (msg ? msg.substring(8) : 'Photoshop asset placement failed.') };
    } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
});


// Rapid Album integration. This uses the original Rapid Album JSX logic in a
// headless mode; the proven Flash Clipper clipping dispatcher remains separate.
ipcMain.handle('fs:checkAutoWorkFiles', async (_event, folderPath, fileNames) => {
    try {
        const rawFolder = String(folderPath || '').trim();
        if (!rawFolder) return { ok: false, error: 'Select an output folder first.' };
        const folder = path.resolve(rawFolder);
        if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
            return { ok: false, error: 'Selected output folder does not exist or is not a folder.' };
        }
        if (!Array.isArray(fileNames) || !fileNames.length) {
            return { ok: false, error: 'No output filenames were supplied.' };
        }
        const invalid = fileNames.filter(name => {
            const value = String(name || '');
            return !value || path.basename(value) !== value || /[\\\\/:*?"<>|]/.test(value);
        });
        if (invalid.length) return { ok: false, error: 'Invalid output filename detected.' };
        const exists = fileNames.filter(name => fs.existsSync(path.join(folder, String(name))));
        return { ok: true, exists };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});

ipcMain.handle('ps:rapid', async (evt, payload) => {
    try {
        const text = await runPhotoshopLibraryAction(
            payload && payload.action ? payload.action : '',
            payload || {},
            'Rapid Album.jsx',
            'var RA_HEADLESS_PARAMS = ' + JSON.stringify(Object.assign({}, payload || {}, { resultPath: '__RESULT_PATH__' })) + ';'
        );
        const parsed = parseSimplePsResult(text);
        if (payload && payload.action === 'AUTO_WORK_SHEET') {
            parsed.layers = String(text || '').split(/\r?\n/).filter(line => line.indexOf('LAYER\t') === 0).map(line => {
                const parts = line.split('\t');
                return { side: parts[1], id: Number(parts[2]), left: Number(parts[3]) || 0, top: Number(parts[4]) || 0 };
            }).filter(layer => Number.isFinite(layer.id) && layer.id > 0);
            parsed.leftLayers = parsed.layers.filter(layer => layer.side === 'left');
            parsed.rightLayers = parsed.layers.filter(layer => layer.side === 'right');
        }
        return { ok: parsed.ok, data: parsed, error: parsed.ok ? null : parsed.message };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});

ipcMain.handle('ps:getRapidClipBoxes', async (_event, side, variantV) => {
    try {
        const text = await runPhotoshopLibraryAction(
            'GET_RAPID_CLIP_BOXES', side ? { side } : {}, 'Rapid Album.jsx',
            'var RA_HEADLESS_PARAMS = ' + JSON.stringify({ action: 'GET_RAPID_CLIP_BOXES', side: side || null, variantV: variantV === true, resultPath: '__RESULT_PATH__' }) + ';'
        );
        const lines = String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        const status = (lines.find(x => x.indexOf('STATUS:') === 0) || 'STATUS:ERROR').substring(7);
        const messageLine = lines.find(x => x.indexOf('MESSAGE:') === 0);
        const layers = lines.filter(x => x.indexOf('LAYER\t') === 0).map(x => {
            const p = x.split('\t');
            return { id: parseInt(p[1], 10), name: p[2] || '', left: parseFloat(p[3]) || 0, top: parseFloat(p[4]) || 0, occupied: p[5] === '1' };
        }).filter(x => Number.isFinite(x.id));
        return { ok: status === 'OK', data: { layers }, error: status === 'OK' ? null : (messageLine ? messageLine.substring(8) : 'Could not read RAPID_CLIP_BOX layers.') };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});

ipcMain.handle('ps:convertAutoSheet', async (_evt, variantV) => {
    try {
        const text = await runPhotoshopAction(variantV ? 'CONVERT_AUTO_SHEET_V' : 'CONVERT_AUTO_SHEET', null);
        const parsed = parseSimplePsResult(text);
        return { ok: parsed.ok, data: parsed, error: parsed.ok ? null : parsed.message };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});

// Small, independent layer-move action. This never touches the clipping path.
ipcMain.handle('ps:moveSelected', async (evt, payload) => {
    try {
        const text = await runPhotoshopAction('MOVE_SELECTED', payload || {});
        const parsed = parseSimplePsResult(text);
        return { ok: parsed.ok, data: parsed, error: parsed.ok ? null : parsed.message };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
});
