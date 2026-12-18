// One-time (or version-bump) setup script: downloads the official Windows "embeddable"
// Python distribution and extracts it into vendor/python-runtime/, which electron-builder's
// `extraResources` config bundles into the packaged app as resources/python-runtime/.
//
// The embeddable distribution needs no installer and needs no `._pth` edits for this app:
// python/main.py only uses the standard library (json, urllib, argparse, subprocess, re,
// pathlib, mimetypes, shutil, sys, uuid, datetime) which the embeddable zip already includes
// via its bundled pythonXY.zip on sys.path by default.
//
// Usage: npm run fetch-python-runtime

const fs = require('fs');
const https = require('https');
const path = require('path');
const { execFileSync } = require('child_process');

const PYTHON_EMBED_VERSION = '3.12.7';
const DOWNLOAD_URL = `https://www.python.org/ftp/python/${PYTHON_EMBED_VERSION}/python-${PYTHON_EMBED_VERSION}-embed-amd64.zip`;

const projectRoot = path.resolve(__dirname, '..');
const vendorDir = path.join(projectRoot, 'vendor');
const zipPath = path.join(vendorDir, 'python-runtime.zip');
const targetDir = path.join(vendorDir, 'python-runtime');

function download(url, destPath) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(destPath);
    const request = (currentUrl) => {
      https
        .get(currentUrl, (response) => {
          if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
            request(response.headers.location);
            return;
          }
          if (response.statusCode !== 200) {
            reject(new Error(`Descarga fallo con status ${response.statusCode}: ${currentUrl}`));
            return;
          }
          response.pipe(file);
          file.on('finish', () => file.close(resolve));
        })
        .on('error', reject);
    };
    request(url);
  });
}

async function main() {
  fs.mkdirSync(vendorDir, { recursive: true });

  const pythonExe = path.join(targetDir, 'python.exe');
  if (fs.existsSync(pythonExe)) {
    console.log(`Ya existe ${targetDir} - borralo primero si queres forzar una descarga de nuevo.`);
    return;
  }
  // Una extraccion anterior a medias no cuenta como instalada.
  fs.rmSync(targetDir, { recursive: true, force: true });

  console.log(`Descargando Python ${PYTHON_EMBED_VERSION} embebido desde:\n  ${DOWNLOAD_URL}`);
  await download(DOWNLOAD_URL, zipPath);
  console.log('Descarga completa. Extrayendo...');

  fs.mkdirSync(targetDir, { recursive: true });
  // Se usa el tar.exe de Windows (bsdtar, incluido desde Windows 10), que sabe abrir .zip.
  // Expand-Archive fallaba en GitHub Actions: powershell.exe hereda el PSModulePath de
  // PowerShell 7 y carga una version del modulo Archive que no funciona ahi, y aun asi
  // terminaba con codigo 0, dejando la carpeta vacia sin avisar.
  const systemTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(systemTar, ['-xf', zipPath, '-C', targetDir], { stdio: 'inherit' });

  fs.unlinkSync(zipPath);
  if (!fs.existsSync(pythonExe)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    throw new Error(`La extraccion termino pero no aparece ${pythonExe}.`);
  }
  console.log(`Listo. Runtime de Python embebido en: ${targetDir}`);
}

main().catch((error) => {
  console.error('Fallo al descargar/extraer el runtime de Python:', error);
  process.exit(1);
});
