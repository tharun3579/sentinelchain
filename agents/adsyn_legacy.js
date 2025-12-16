const fs = require('fs');
const path = require('path');

// Generate safe deterministic payload
const payload = { "cmd": "whoami" };

// Write to ledger/last_payload.json
const ledgerPath = path.join(__dirname, '..', 'ledger', 'last_payload.json');
const entry = {
  timestamp: new Date().toISOString(),
  payload: payload,
  type: 'adsyn'
};
fs.writeFileSync(ledgerPath, JSON.stringify(entry, null, 2));

// Print the payload
console.log('Payload:', JSON.stringify(payload));
