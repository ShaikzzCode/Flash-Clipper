// server.js
// Express server for running Flash Clipper in the web preview environment.

const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

// Parse raw PSD binary payloads for embedded JPEG thumbnail extraction.
app.use('/api/psd-thumb', express.raw({ type: 'application/octet-stream', limit: '100mb' }));
app.use(express.json({ limit: '5mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: 'web-bridge', app: 'Flash Clipper' });
});

// Pure-Node PSD header & embedded JPEG thumbnail extractor (no Python/Photoshop required).
function parsePsdInfoAndThumb(data) {
  if (!Buffer.isBuffer(data) || data.length < 26 || data.toString('ascii', 0, 4) !== '8BPS') {
    return { ok: false, error: 'Invalid PSD file.' };
  }

  const height = data.readUInt32BE(14);
  const width = data.readUInt32BE(18);
  const meta = {
    width,
    height,
    orientation: width >= height ? 'landscape' : 'portrait'
  };

  let thumbBase64 = null;
  try {
    if (data.length > 30) {
      const colorLen = data.readUInt32BE(26);
      let p = 30 + colorLen;
      if (p + 4 <= data.length) {
        const resLen = data.readUInt32BE(p);
        p += 4;
        const end = Math.min(p + resLen, data.length);
        while (p + 12 <= end) {
          if (data.toString('ascii', p, p + 4) !== '8BIM') break;
          const id = data.readUInt16BE(p + 4);
          let q = p + 6;
          const n = data[q];
          q += 1 + n;
          if (((1 + n) & 1) !== 0) q += 1;
          if (q + 4 > end) break;
          const len = data.readUInt32BE(q);
          q += 4;
          const next = q + len + (len & 1);
          if ((id === 1033 || id === 1036) && q + 28 <= end) {
            const fmt = data.readUInt32BE(q);
            const bytes = data.readUInt32BE(q + 20);
            const start = q + 28;
            if (fmt === 1 && bytes > 0 && start + bytes <= q + len) {
              const jpg = data.subarray(start, start + bytes);
              if (
                jpg.length >= 4 &&
                jpg[0] === 0xff && jpg[1] === 0xd8 &&
                jpg[jpg.length - 2] === 0xff && jpg[jpg.length - 1] === 0xd9
              ) {
                thumbBase64 = jpg.toString('base64');
                break;
              }
            }
          }
          p = next;
        }
      }
    }
  } catch (_) {
    // Return dimensions even if embedded thumbnail cannot be parsed.
  }

  return {
    ok: true,
    meta,
    dataUrl: thumbBase64 ? `data:image/jpeg;base64,${thumbBase64}` : null
  };
}

app.post('/api/psd-thumb', (req, res) => {
  try {
    const result = parsePsdInfoAndThumb(req.body);
    if (!result.ok) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
});

// Serve only the static frontend files explicitly.
const STATIC_FILES = new Set([
  '/index.html',
  '/styles.css',
  '/renderer.js',
  '/web-bridge.js',
  '/voice_commands.json',
  '/normal_replies.json',
  '/FlashClipper.ico'
]);

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/favicon.ico', (_req, res) => {
  const icoPath = path.join(__dirname, 'FlashClipper.ico');
  if (fs.existsSync(icoPath)) return res.sendFile(icoPath);
  return res.status(204).end();
});

app.use((req, res, next) => {
  if (req.method === 'GET' && STATIC_FILES.has(req.path)) {
    return res.sendFile(path.join(__dirname, req.path.slice(1)));
  }
  return next();
});

// Fallback to SPA entry for navigation requests
app.get('/{*splat}', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: 'Not found' });
  }
  return res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Flash Clipper web server running at http://${HOST}:${PORT}`);
});
