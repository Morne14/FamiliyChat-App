// Starts two fake Smart Life devices and writes a matching tuya-devices.json (for live tests only).
const fs = require('fs'); const path = require('path');
const fake = require('./fake-tuya');
(async () => {
  const plug = await fake.create({ id: 'bf11111111111111plug01', key: 'a1b2c3d4e5f6a7b8', dps: { 1: false } });
  const bulb = await fake.create({ id: 'bf22222222222222bulb02', key: 'q9w8e7r6t5y4u3i2', dps: { 20: false, 22: 500 } });
  fs.writeFileSync(path.join(__dirname, '..', 'tuya-devices.json'), JSON.stringify([
    { name: 'Christmas tree', id: plug.id, key: plug.key, category: 'cz', version: '3.3', ip: '127.0.0.1', port: plug.port, mapping: { 1: { code: 'switch_1' } } },
    { name: 'Bedroom lamp', id: bulb.id, key: bulb.key, category: 'dj', version: '3.3', ip: '127.0.0.1', port: bulb.port,
      mapping: { 20: { code: 'switch_led' }, 22: { code: 'bright_value_v2', values: '{"min":10,"max":1000}' } } },
  ], null, 2));
  console.log('ready');
  setInterval(() => fs.writeFileSync(path.join(__dirname, '..', '.fake-tuya-state.json'), JSON.stringify({ plug: plug.state.dps, bulb: bulb.state.dps })), 300);
})();
