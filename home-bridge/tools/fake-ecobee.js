// A pretend ecobee: a real HomeKit thermostat accessory (hap-nodejs), for testing pairing and control
// without the real thermostat.  node tools/fake-ecobee.js [port]   → HomeKit code 031-45-154
const os = require('os');
const path = require('path');
const fs = require('fs');
const { Accessory, Service, Characteristic, uuid, Categories, HAPStorage } = require('hap-nodejs');

const C = Characteristic;
let STORE = null;
function create({ port = 51826, pincode = '031-45-154', username = 'CC:22:3D:E3:CE:F6', storage } = {}) {
  if (!STORE) { STORE = storage || fs.mkdtempSync(path.join(os.tmpdir(), 'fake-ecobee-')); HAPStorage.setCustomStoragePath(STORE); }   // once per process
  const dir = STORE;
  const t = { current: 20.5, target: 21, heatTh: 20, coolTh: 24, mode: 1, humidity: 41, units: 0 };   // mode: 0 off 1 heat 2 cool 3 auto
  const acc = new Accessory('My ecobee', uuid.generate(`fake-ecobee-${username}`));
  acc.getService(Service.AccessoryInformation).setCharacteristic(C.Manufacturer, 'ecobee Inc.').setCharacteristic(C.Model, 'EB-STATE6L-01');
  const s = acc.addService(Service.Thermostat, 'Thermostat');
  const running = () => (t.mode === 0 ? 0 : t.mode === 1 ? (t.current < t.target ? 1 : 0) : t.mode === 2 ? (t.current > t.target ? 2 : 0) : (t.current < t.heatTh ? 1 : t.current > t.coolTh ? 2 : 0));
  s.getCharacteristic(C.CurrentTemperature).onGet(() => t.current);
  s.getCharacteristic(C.TargetTemperature).setProps({ minValue: 7, maxValue: 33, minStep: 0.5 }).onGet(() => t.target).onSet((v) => { t.target = v; });
  s.getCharacteristic(C.CurrentHeatingCoolingState).onGet(running);
  s.getCharacteristic(C.TargetHeatingCoolingState).onGet(() => t.mode).onSet((v) => { t.mode = v; });
  s.getCharacteristic(C.TemperatureDisplayUnits).onGet(() => t.units).onSet((v) => { t.units = v; });
  s.getCharacteristic(C.CurrentRelativeHumidity).onGet(() => t.humidity);
  s.getCharacteristic(C.HeatingThresholdTemperature).onGet(() => t.heatTh).onSet((v) => { t.heatTh = v; });
  s.getCharacteristic(C.CoolingThresholdTemperature).onGet(() => t.coolTh).onSet((v) => { t.coolTh = v; });
  return new Promise((resolve) => {
    acc.publish({ username, pincode, port, category: Categories.THERMOSTAT, bind: '127.0.0.1' }).then(() => resolve({
      port, pincode, username, t,
      // stop() also forgets every pairing, like a factory-reset thermostat
      stop: async () => { await acc.unpublish(); await acc.destroy?.(); for (const n of fs.readdirSync(dir)) if (n.includes(username.replace(/:/g, ''))) fs.rmSync(path.join(dir, n), { force: true }); },
    }));
  });
}
module.exports = { create };

if (require.main === module) {
  create({ port: Number(process.argv[2] || 51826) }).then((f) => console.log(`fake ecobee on 127.0.0.1:${f.port}, id ${f.username}, HomeKit code ${f.pincode}`));
}
