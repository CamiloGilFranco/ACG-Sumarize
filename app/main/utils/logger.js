function logInfo(message, payload) {
  return { level: 'info', message, payload };
}

module.exports = {
  logInfo,
};
