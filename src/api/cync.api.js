// Cync (GE lighting) cloud, read-only test. Unofficial API, same calls as the
// community "opencync" library. The phone talks straight to Cync: nothing is
// sent to our server and nothing is stored.
const BASE = 'https://api.gelighting.com';
const CORP_ID = '1007d2ad150c4000';

async function call(path, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Access-Token'] = token;
  const res = await fetch(`${BASE}${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const e = new Error(json?.error?.msg || `Cync said ${res.status}`);
    e.status = res.status; e.code = json?.error?.code;
    throw e;
  }
  return json;
}

// step 1: returns {user} if no code is needed, or {needsCode:true} after Cync emails a code
export async function cyncStart(email, password) {
  try {
    return { user: await call('/v2/user_auth', { body: { corp_id: CORP_ID, email, password } }) };
  } catch (e) {
    if (e.code === 4041011) throw new Error('No Cync account uses this email.');
    if (e.code === 4001001) throw new Error('Check the password and try again.');
    if (e.status !== 400) throw e;
    await call('/v2/two_factor/email/verifycode', { body: { corp_id: CORP_ID, email, local_lang: 'en-us' } });
    return { needsCode: true };
  }
}

// step 2: the emailed code
export async function cyncFinish(email, password, code) {
  try {
    return await call('/v2/user_auth/two_factor', { body: { corp_id: CORP_ID, email, password, two_factor: code, resource: 1 } });
  } catch (e) {
    if (e.code === 4001007) throw new Error('Wrong Cync password.');
    if (e.code === 4001379) throw new Error('That code didn’t work. Check the newest email from Cync.');
    throw e;
  }
}

// homes → devices (name, type, online). Live on/off needs Cync's socket connection, which comes later.
export async function cyncDevices(user) {
  const token = user.access_token;
  const all = await call(`/v2/user/${user.user_id}/subscribe/devices`, { token });
  const homes = all.filter((d) => d.source === 5);
  const out = [];
  for (const h of homes) {
    const prop = await call(`/v2/product/${h.product_id}/device/${h.id}/property`, { token });
    const rooms = (prop.groupsArray || []).filter((g) => g.isSubgroup === false);
    const devices = (prop.bulbsArray || []).map((b) => {
      const wifi = all.find((d) => d.id === b.switchID);
      const room = rooms.find((r) => (r.deviceIDArray || []).includes(b.deviceID));
      return {
        id: String(b.deviceID),
        name: b.displayName || wifi?.name || `Device ${b.deviceID}`,
        type: b.deviceType,
        room: room?.displayName || null,
        wifi: !!wifi,                       // false = Bluetooth-only, reached through a Wi-Fi Cync device
        online: wifi ? wifi.is_online !== false : null,
      };
    });
    out.push({ name: h.name, devices });
  }
  return out;
}
