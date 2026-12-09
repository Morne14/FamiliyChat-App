// A pretend Smart Life (Tuya) device speaking the real local protocol 3.3, for tests.
// Uses tuyapi's own encoder so the bytes on the wire are what a real plug/bulb sends.
//   const f = await create({ port, id, key, dps: { '1': false } })
const net = require('net');
const { MessageParser, CommandType } = require('tuyapi/lib/message-parser');
const crc = require('tuyapi/lib/crc');

function withReturnCode(buf) {            // device → app packets carry a 4-byte return code after the header
  const payload = buf.slice(16, buf.length - 8);
  const out = Buffer.alloc(buf.length + 4);
  buf.copy(out, 0, 0, 16);
  out.writeUInt32BE(0, 16);                // return code 0 = ok
  payload.copy(out, 20);
  out.writeUInt32BE(payload.length + 12, 12);
  out.writeInt32BE(crc(out.slice(0, payload.length + 20)) & 0xffffffff, payload.length + 20);
  out.writeUInt32BE(0x0000aa55, payload.length + 24);
  return out;
}

function create({ port = 0, id = 'bf0000000000000000fake', key = '0123456789abcdef', dps = { 1: false }, version = '3.3' } = {}) {
  const parser = new MessageParser({ key, version });
  const state = { dps: { ...dps }, clients: new Set(), log: [] };
  const send = (sock, commandByte, data, sequenceN = 0) => sock.write(withReturnCode(parser.encode({ data, commandByte, sequenceN })));

  const server = net.createServer((sock) => {
    state.clients.add(sock);
    sock.on('data', (buf) => {
      let packets;
      try { packets = parser.parse(buf); } catch (e) { state.log.push(`bad packet: ${e.message}`); sock.destroy(); return; }   // wrong key → garbage
      for (const p of packets) {
        state.log.push(p.commandByte);
        // couldn't decrypt (wrong key): a real device hangs up
        if ([CommandType.DP_QUERY, CommandType.CONTROL].includes(p.commandByte) && (p.payload === undefined || typeof p.payload === 'string')) { state.log.push('undecodable'); sock.destroy(); return; }
        if (p.commandByte === CommandType.HEART_BEAT) send(sock, CommandType.HEART_BEAT, '', p.sequenceN);
        else if (p.commandByte === CommandType.DP_QUERY || p.commandByte === CommandType.DP_REFRESH) {
          send(sock, CommandType.DP_QUERY, { devId: id, gwId: id, dps: state.dps }, p.sequenceN);
        } else if (p.commandByte === CommandType.CONTROL) {
          const set = (p.payload && p.payload.dps) || {};
          Object.assign(state.dps, set);
          send(sock, CommandType.CONTROL, '', p.sequenceN);
          for (const c of state.clients) send(c, CommandType.STATUS, { devId: id, dps: set, t: Math.floor(Date.now() / 1000) });
        }
      }
    });
    sock.on('close', () => state.clients.delete(sock));
    sock.on('error', () => {});
  });

  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    port: server.address().port, id, key, state,
    press(dp, value) {                      // someone uses the physical button / Smart Life app
      state.dps[dp] = value;
      for (const c of state.clients) send(c, CommandType.STATUS, { devId: id, dps: { [dp]: value }, t: Math.floor(Date.now() / 1000) });
    },
    dropClients() { for (const c of state.clients) c.destroy(); },
    stop() { for (const c of state.clients) c.destroy(); return new Promise((r) => server.close(r)); },
  })));
}

module.exports = { create };
