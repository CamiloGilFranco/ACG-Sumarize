/**
 * Minimal preload contract for bootstrap.
 * Future modules will be added per domain (settings, sessions, processing).
 */

const channels = {
  APP_PING: 'app:ping',
};

module.exports = {
  channels,
};
