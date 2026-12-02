'use strict';

// Also sent to the renderer so editing and persisted preferences agree.
function parseMinMinutes(value) {
  if (typeof value === 'string') {
    value = value.normalize('NFKC').trim().replace(',', '.');
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
    value = Number(value);
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 60) return null;
  return Math.round(value * 100) / 100;
}

module.exports = { parseMinMinutes };
