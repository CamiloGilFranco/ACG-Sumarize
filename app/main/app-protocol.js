const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { protocol } = require('electron');

// Protocolo propio de la app:
//   app://renderer/...            -> la interfaz compilada (app/renderer/dist)
//   app://media/session/<id>      -> el audio de una sesion, con soporte de Range para poder adelantar
//
// Por que no loadFile(): Vite genera rutas absolutas (/assets/...) que sobre file:// apuntan a la raiz
// del disco, y BrowserRouter necesita rutas tipo /session/123 que no existen como archivos. Y el audio
// antes se mandaba entero en base64 por IPC, lo que en una reunion larga son cientos de MB en memoria.
const SCHEME = 'app';
const RENDERER_ORIGIN = `${SCHEME}://renderer`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
};

// Solo se aplica a la interfaz empaquetada; en desarrollo Vite necesita scripts inline y websockets.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  `media-src 'self' ${SCHEME}:`,
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// Debe llamarse antes de app.whenReady().
function registerAppSchemeAsPrivileged() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
}

function mimeTypeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function isInside(parentDir, candidate) {
  const relative = path.relative(parentDir, candidate);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function serveRenderer(rendererDistDir, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (_error) {
    return new Response('Bad request', { status: 400 });
  }

  const requested = path.normalize(path.join(rendererDistDir, pathname));
  const isAsset = isInside(rendererDistDir, requested) && fs.existsSync(requested) && fs.statSync(requested).isFile();
  // Cualquier ruta que no sea un archivo (p. ej. /session/123/detail) es una ruta de React Router.
  const filePath = isAsset ? requested : path.join(rendererDistDir, 'index.html');

  const headers = { 'Content-Type': mimeTypeFor(filePath) };
  if (filePath.endsWith('.html')) {
    headers['Content-Security-Policy'] = CONTENT_SECURITY_POLICY;
  }
  return new Response(fs.readFileSync(filePath), { status: 200, headers });
}

function parseRange(rangeHeader, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader || '').trim());
  if (!match) return null;
  let start;
  let end;
  if (match[1] === '') {
    // bytes=-N: los ultimos N bytes
    const suffix = Number(match[2]);
    if (!suffix) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) return null;
  return { start, end };
}

function serveFileWithRange(filePath, request) {
  let size;
  try {
    size = fs.statSync(filePath).size;
  } catch (_error) {
    return new Response('Not found', { status: 404 });
  }

  const baseHeaders = { 'Content-Type': mimeTypeFor(filePath), 'Accept-Ranges': 'bytes' };
  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const range = parseRange(rangeHeader, size);
    if (!range) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    const stream = fs.createReadStream(filePath, { start: range.start, end: range.end });
    return new Response(Readable.toWeb(stream), {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Length': String(range.end - range.start + 1),
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      },
    });
  }

  return new Response(Readable.toWeb(fs.createReadStream(filePath)), {
    status: 200,
    headers: { ...baseHeaders, 'Content-Length': String(size) },
  });
}

function serveMedia(url, request, sessionsService) {
  // /session/<id>: el renderer solo pide por id; la ruta real sale de la base de datos, asi no se
  // puede usar este protocolo para leer archivos arbitrarios del disco.
  const match = /^\/session\/([^/]+)$/.exec(url.pathname);
  if (!match) {
    return new Response('Not found', { status: 404 });
  }
  const session = sessionsService.getById(decodeURIComponent(match[1]));
  if (!session?.audioPath) {
    return new Response('Not found', { status: 404 });
  }
  return serveFileWithRange(session.audioPath, request);
}

function handleAppProtocol({ rendererDistDir, getSessionsService }) {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    if (url.host === 'renderer') {
      return serveRenderer(rendererDistDir, url);
    }
    if (url.host === 'media') {
      const sessionsService = getSessionsService();
      if (!sessionsService) {
        return new Response('Not ready', { status: 503 });
      }
      return serveMedia(url, request, sessionsService);
    }
    return new Response('Not found', { status: 404 });
  });
}

module.exports = {
  RENDERER_ORIGIN,
  registerAppSchemeAsPrivileged,
  handleAppProtocol,
  parseRange,
};
