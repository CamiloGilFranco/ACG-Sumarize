const path = require('path');
const { app } = require('electron');

function getProjectRoot() {
  if (app.isPackaged) {
    // extraResources (python/, python-runtime/) are copied as siblings of app.asar,
    // under process.resourcesPath — not reachable via __dirname-relative resolution
    // once this file lives inside the asar archive.
    return process.resourcesPath;
  }
  return path.resolve(__dirname, '..', '..', '..');
}

function getPythonExecutablePath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'python-runtime', 'python.exe');
  }
  return 'python';
}

module.exports = {
  getProjectRoot,
  getPythonExecutablePath,
};
