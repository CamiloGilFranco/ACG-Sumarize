const fs = require('fs');
const path = require('path');
const { safeStorage } = require('electron');

function readStore(filePath) {
  if (!fs.existsSync(filePath)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch (_error) {
    return {};
  }
}

function writeStore(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function encryptValue(plainText) {
  if (!plainText) {
    return '';
  }

  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(plainText).toString('base64');
  }

  return Buffer.from(plainText, 'utf-8').toString('base64');
}

function decryptValue(cipherText) {
  if (!cipherText) {
    return '';
  }

  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(cipherText, 'base64'));
  }

  return Buffer.from(cipherText, 'base64').toString('utf-8');
}

function createKeyStorage(options = {}) {
  const storePath = options.storePath;

  if (!storePath) {
    throw new Error('key storage path is required');
  }

  return {
    set(serviceKey, secretValue) {
      const data = readStore(storePath);
      if (!secretValue) {
        delete data[serviceKey];
      } else {
        data[serviceKey] = encryptValue(secretValue);
      }
      writeStore(storePath, data);
    },

    get(serviceKey) {
      const data = readStore(storePath);
      const cipher = data[serviceKey];
      if (!cipher) {
        return '';
      }

      try {
        return decryptValue(cipher);
      } catch (_error) {
        return '';
      }
    },
  };
}

module.exports = {
  createKeyStorage,
};
