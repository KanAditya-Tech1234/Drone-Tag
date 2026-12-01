// API tests: `npm test` (Node 18+ built-in test runner; no extra packages).
// The server runs on a random port with a temporary DATA_DIR. No access keys are used.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'drone-tag-test-'));
process.env.DATA_DIR = DATA_DIR;
process.env.CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const { start, loadConfig } = require('../server');
const JPEG = fs.readFileSync(path.join(__dirname, '..', 'postman', 'sample-photo.jpg'));

let server;
let base;

before(async () => {
  server = start(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await new Promise(resolve => setTimeout(resolve, 500));   // let the batched db.json save finish
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const postJson = (url, body, headers = {}) =>
  fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('GET /health answers', async () => {
  const res = await fetch(base + '/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.message, 'Drone Tag API is running');
});

test('devices send data without any key', async () => {
  const position = { TrackerId: 'TEST-01', Latitude: '23.0580', Longitude: '72.5210' };
  const ok = await postJson('/api/data', position);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).status, 'ok');
  // A leftover key header from older firmware is simply ignored.
  assert.equal((await postJson('/api/data', position, { 'X-Device-Key': 'old-key' })).status, 200);
  const image = await fetch(`${base}/api/data?trackerId=TEST-01&lat=23.06&lon=72.52&key=old-key`, {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG,
  });
  assert.equal(image.status, 200);
});

test('reads include tracking sessions; out-of-range coordinates are refused', async () => {
  assert.equal((await postJson('/api/data', { TrackerId: 'SES-01', Latitude: 123, Longitude: 72.5 })).status, 400);
  await postJson('/api/data', { TrackerId: 'SES-01', Latitude: 23.0, Longitude: 72.5 });
  await postJson('/api/data', { TrackerId: 'SES-01', Latitude: 23.001, Longitude: 72.5 });
  const one = await (await fetch(`${base}/api/data/SES-01`)).json();
  assert.equal(one.sessions.length, 1);
  assert.equal(one.session.status, 'live');
  assert.equal(one.session.start.lat, 23.0);
  assert.equal(one.session.current.lat, 23.001);
  assert.equal(one.session.end, null);
  assert.equal(one.offlineAfterMs, 300000);          // default: a flight ends after 5 minutes of silence
  assert.match(one.points[0].recordedAt, /^\d{4}-/);
  const all = await (await fetch(`${base}/api/data`)).json();
  assert.equal(all.trackerStatus.find(t => t.trackerId === 'SES-01').session.status, 'live');
});

test('reads include the distance flown per flight and per point', async () => {
  // A 3-leg path: 0.001° north (~111 m), then ~102 m east, then ~111 m south.
  for (const [lat, lon] of [[23.0, 72.5], [23.001, 72.5], [23.001, 72.501], [23.0, 72.501]]) {
    await postJson('/api/data', { TrackerId: 'DIST-01', Latitude: lat, Longitude: lon });
  }
  const one = await (await fetch(`${base}/api/data/DIST-01`)).json();
  const d = one.session.distance;
  assert.ok(Math.abs(d.flownM - 324.8) < 2, `flown ${d.flownM}`);
  assert.ok(Math.abs(d.straightLineM - 102.4) < 2, `straight ${d.straightLineM}`);
  assert.ok(d.areaBox.widthM > 100 && d.areaBox.heightM > 110);
  assert.deepEqual(one.points.map(p => Math.round(p.distanceFromStartM)), [0, 111, 214, 325]);
  assert.ok(one.points.every(p => p.gpsJump === undefined));
  // A bad fix 5 km away that comes straight back is marked and not counted.
  await postJson('/api/data', { TrackerId: 'DIST-01', Latitude: 23.05, Longitude: 72.55 });
  await postJson('/api/data', { TrackerId: 'DIST-01', Latitude: 23.0, Longitude: 72.5011 });
  const after = await (await fetch(`${base}/api/data/DIST-01`)).json();
  assert.equal(after.points[4].gpsJump, true);
  assert.ok(Math.abs(after.session.distance.flownM - 324.8 - 10.2) < 2, `flown ${after.session.distance.flownM}`);
  const all = await (await fetch(`${base}/api/data`)).json();
  assert.ok(all.trackerStatus.find(t => t.trackerId === 'DIST-01').session.distance.flownM > 300);
  assert.ok(all.points.filter(p => p.trackerId === 'DIST-01').every(p => typeof p.distanceFromStartM === 'number'));
});

test('POST /api/data takes FlightId, BatteryHealth and BatteryStatus (JSON, form-data and raw image)', async () => {
  // JSON
  assert.equal((await postJson('/api/data', { TrackerId: 'BAT-01', Latitude: 23.05, Longitude: 72.52, FlightId: 12, BatteryHealth: 96, BatteryStatus: 'GOOD' })).status, 200);
  // form-data with an image, numbers as text, negative value
  const fd = new FormData();
  for (const [k, v] of Object.entries({ TrackerId: 'BAT-01', Latitude: '23.051', Longitude: '72.521', FlightId: '12', BatteryHealth: '-5', BatteryStatus: 'LOW' })) fd.append(k, v);
  fd.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await fetch(base + '/api/data', { method: 'POST', body: fd })).status, 200);
  // raw image, fields in the URL, very large number
  const raw = await fetch(`${base}/api/data?trackerId=BAT-01&lat=23.052&lon=72.522&FlightId=9007199254740991&BatteryHealth=88&BatteryStatus=CHARGING`,
    { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG });
  assert.equal(raw.status, 200);
  // older reports without the fields still work
  assert.equal((await postJson('/api/data', { TrackerId: 'BAT-01', Latitude: 23.053, Longitude: 72.523 })).status, 200);

  const one = await (await fetch(base + '/api/data/BAT-01')).json();
  assert.deepEqual(one.points.map(p => [p.flightId, p.batteryHealth, p.batteryStatus]),
    [[12, 96, 'GOOD'], [12, -5, 'LOW'], [9007199254740991, 88, 'CHARGING'], [null, null, null]]);
  assert.deepEqual(one.photos.map(p => [p.flightId, p.batteryHealth, p.batteryStatus]), [[12, -5, 'LOW'], [9007199254740991, 88, 'CHARGING']]);

  // bad values: refused with clear messages, and no image is stored
  const photosBefore = one.photoCount;
  const bad = await fetch(`${base}/api/data?trackerId=BAT-01&lat=23.05&lon=72.52&FlightId=1.5&BatteryHealth=high`,
    { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).message, 'FlightId must be a whole number; BatteryHealth must be a whole number');
  assert.equal((await (await fetch(base + '/api/data/BAT-01')).json()).photoCount, photosBefore);
});

test('POST /api/data takes FlightAcres, SessionAcres and TotalAcres (decimals allowed)', async () => {
  // JSON numbers with decimals
  assert.equal((await postJson('/api/data', { TrackerId: 'ACRE-01', Latitude: 23.05, Longitude: 72.52, FlightAcres: 2.5, SessionAcres: 7.25, TotalAcres: 152.75 })).status, 200);
  // form-data: numbers as text, whole numbers too
  const fd = new FormData();
  for (const [k, v] of Object.entries({ TrackerId: 'ACRE-01', Latitude: '23.051', Longitude: '72.521', FlightAcres: '3', SessionAcres: '8.125', TotalAcres: '153.5' })) fd.append(k, v);
  assert.equal((await fetch(base + '/api/data', { method: 'POST', body: fd })).status, 200);
  // raw image, fields in the URL
  const raw = await fetch(`${base}/api/data?trackerId=ACRE-01&lat=23.052&lon=72.522&FlightAcres=0.75&SessionAcres=9&TotalAcres=154.0001`,
    { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG });
  assert.equal(raw.status, 200);
  // older reports without the fields still work
  assert.equal((await postJson('/api/data', { TrackerId: 'ACRE-01', Latitude: 23.053, Longitude: 72.523 })).status, 200);

  const one = await (await fetch(base + '/api/data/ACRE-01')).json();
  assert.deepEqual(one.points.map(p => [p.flightAcres, p.sessionAcres, p.totalAcres]),
    [[2.5, 7.25, 152.75], [3, 8.125, 153.5], [0.75, 9, 154.0001], [null, null, null]]);
  assert.deepEqual(one.photos.map(p => [p.flightAcres, p.sessionAcres, p.totalAcres]), [[0.75, 9, 154.0001]]);

  // not a number: refused with a clear message, nothing stored
  const bad = await postJson('/api/data', { TrackerId: 'ACRE-01', Latitude: 23.05, Longitude: 72.52, FlightAcres: 'two', TotalAcres: '12,5' });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).message,
    'FlightAcres must be a number (decimals allowed, e.g. 3.75); TotalAcres must be a number (decimals allowed, e.g. 3.75)');
  assert.equal((await (await fetch(base + '/api/data/ACRE-01')).json()).pointCount, 4);
});

test('dashboard settings work without a key', async () => {
  const ok = await postJson('/api/data', { intervalMs: 10000 });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).intervalMs, 10000);
  assert.equal((await postJson('/api/data', { intervalMs: 5 })).status, 400);
});

test('an image is stored and listed in photos, also without GPS', async () => {
  const res = await fetch(`${base}/api/data?trackerId=CAM-T1&filename=field.jpg`, {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG,
  });
  assert.equal(res.status, 200);
  const { photoId } = await res.json();
  const data = await (await fetch(`${base}/api/data/CAM-T1`)).json();
  assert.equal(data.photos.at(-1).id, photoId);
  const image = await fetch(`${base}/api/data/CAM-T1?photo=${photoId}`);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.compare(Buffer.from(await image.arrayBuffer()), JPEG), 0);
});

test('a non-image upload is refused', async () => {
  const res = await fetch(`${base}/api/data?trackerId=CAM-T1`, {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: Buffer.from('not an image at all'),
  });
  assert.equal(res.status, 400);
});

test('telemetry is validated, stored and readable', async () => {
  const good = {
    TrackerId: 'DRONE-T1', Timestamp: '2026-10-27T10:00:00Z', BatteryPercent: 76.5, BatteryVoltage: 22.4,
    FlightStatus: 'flying', SprayStatus: 'ON', TankLevelPercent: 64, FlowRateLpm: 1.8, SpeedMps: 5.2,
    HeadingDeg: 270, Satellites: 14, SignalDbm: -71, Latitude: 23.058, Longitude: 72.521, Altitude: 12,
    Extra: { pumpPressureBar: 2.1, nozzle: 'A' }, Unknown: 1,
  };
  const res = await postJson('/api/telemetry', good);
  assert.equal(res.status, 201);
  const saved = await res.json();
  assert.deepEqual(saved.ignoredFields, ['Unknown']);

  const read = await (await fetch(`${base}/api/telemetry/DRONE-T1`)).json();
  assert.equal(read.latest.id, saved.telemetryId);
  assert.equal(read.latest.flightStatus, 'FLYING');
  assert.equal(read.latest.batteryPercent, 76.5);
  assert.deepEqual(read.latest.extra, { pumpPressureBar: 2.1, nozzle: 'A' });
  // The position also lands on the map trail.
  const data = await (await fetch(`${base}/api/data/DRONE-T1`)).json();
  assert.equal(data.latest.lat, 23.058);

  const all = await (await fetch(`${base}/api/telemetry`)).json();
  assert.ok(all.latest.some(t => t.trackerId === 'DRONE-T1'));
});

test('bad telemetry gets clear errors', async () => {
  const res = await postJson('/api/telemetry', { TrackerId: 'bad id!', BatteryPercent: 140, FlightStatus: 'JUMPING' });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.errors.length, 3);
  const empty = await postJson('/api/telemetry', { TrackerId: 'DRONE-T1' });
  assert.equal(empty.status, 400);
  const notJson = await fetch(base + '/api/telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(notJson.status, 400);
  assert.equal((await fetch(`${base}/api/telemetry/NOPE`)).status, 404);
});

test('configuration files: upload, list, download; bad files refused', async () => {
  const plan = JSON.stringify({ mission: { items: [{ lat: 23.05, lon: 72.52 }] } });
  const form = new FormData();
  form.append('TrackerId', 'DRONE-T1');
  form.append('Description', 'Test mission');
  form.append('file', new Blob([plan], { type: 'application/json' }), 'mission.plan');
  const res = await fetch(base + '/api/config', { method: 'POST', body: form });
  assert.equal(res.status, 201);
  const { config } = await res.json();
  assert.equal(config.originalName, 'mission.plan');
  assert.equal(config.size, Buffer.byteLength(plan));

  const raw = await fetch(`${base}/api/config?trackerId=DRONE-T1&filename=params.txt`, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'SPRAY_RATE=1.8\n',
  });
  assert.equal(raw.status, 201);

  const list = await (await fetch(`${base}/api/config/DRONE-T1`)).json();
  assert.equal(list.count, 2);
  const download = await fetch(base + config.url);
  assert.equal(await download.text(), plan);

  const badJson = await fetch(`${base}/api/config?trackerId=DRONE-T1&filename=broken.json`, { method: 'POST', body: '{not json' });
  assert.equal(badJson.status, 400);
  const badType = await fetch(`${base}/api/config?trackerId=DRONE-T1&filename=run.exe`, { method: 'POST', body: 'MZ' });
  assert.equal(badType.status, 400);
  const tooBig = await fetch(`${base}/api/config?trackerId=DRONE-T1&filename=big.txt`, {
    method: 'POST', body: 'x'.repeat(1024 * 1024 + 1),
  });
  assert.equal(tooBig.status, 413);
});

test('reset clears everything', async () => {
  assert.equal((await postJson('/api/data', { action: 'reset' })).status, 200);
  assert.equal((await fetch(`${base}/api/telemetry/DRONE-T1`)).status, 404);
  const all = await (await fetch(`${base}/api/data`)).json();
  assert.equal(all.photoCount, 0);
});

test('unknown /api paths answer 404 JSON', async () => {
  const res = await fetch(base + '/api/nothing');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).status, 'error');
});

// ---------------------------------------------------------------------
// Dashboard accounts, page protection and exports
// ---------------------------------------------------------------------
const cookieOf = res => (res.headers.getSetCookie()[0] || '').split(';')[0];
const ACCOUNT = {
  name: 'Test Pilot', email: 'pilot@example.com', phone: '9876543210', password: 'Secret123',
  trackerId: 'EXP-01', uin: 'uin-test-01', category: 'Small', application: 'Spraying', autonomy: 'Manual', range: 'Short',
};
let session;

test('dashboard pages need login; help pages and the device API do not', async () => {
  const home = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(home.status, 302);
  assert.match(home.headers.get('location'), /^\/login\?next=/);
  assert.equal((await fetch(base + '/drone', { redirect: 'manual' })).status, 302);
  for (const p of ['/login', '/register', '/about', '/help', '/support']) assert.equal((await fetch(base + p)).status, 200, p);
  assert.equal((await fetch(base + '/auth/me')).status, 401);
  assert.equal((await fetch(base + '/api/drones')).status, 401);
  assert.equal((await fetch(base + '/api/export/EXP-01/csv')).status, 401);
  assert.equal((await fetch(base + '/api/export/EXP-01/images.zip')).status, 401);
  assert.equal((await postJson('/api/data', { TrackerId: 'EXP-01', Latitude: 23.05, Longitude: 72.52 })).status, 200);
  assert.equal((await fetch(base + '/api/data/EXP-01')).status, 200);
});

test('register signs in, stores no plain password and rejects duplicates', async () => {
  const bad = await postJson('/auth/register', { ...ACCOUNT, phone: '123', password: 'short', trackerId: 'bad id!' });
  assert.equal(bad.status, 400);
  const errors = (await bad.json()).errors;
  assert.ok(errors.phone && errors.password && errors.trackerId);

  const res = await postJson('/auth/register', ACCOUNT);
  assert.equal(res.status, 201);
  assert.match(res.headers.get('set-cookie'), /HttpOnly/);
  session = cookieOf(res);
  const { user } = await res.json();
  assert.equal(user.drone.uin, 'UIN-TEST-01');
  assert.equal(user.passwordHash, undefined);
  assert.ok(!fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8').includes(ACCOUNT.password));

  const dup = await postJson('/auth/register', { ...ACCOUNT, trackerId: 'exp-01' });
  assert.equal(dup.status, 400);
  const dupErrors = (await dup.json()).errors;
  assert.ok(dupErrors.email && dupErrors.phone && dupErrors.trackerId);

  const home = await fetch(base + '/', { headers: { Cookie: session } });
  assert.equal(home.status, 200);
  const me = await (await fetch(base + '/auth/me', { headers: { Cookie: session } })).json();
  assert.equal(me.user.phone, ACCOUNT.phone);
  const drones = await (await fetch(base + '/api/drones', { headers: { Cookie: session } })).json();
  assert.equal(drones.drones.find(d => d.trackerId === 'EXP-01').application, 'Spraying');
});

test('login works with the right password only; a forged cookie is refused', async () => {
  assert.equal((await postJson('/auth/login', { phone: ACCOUNT.phone, password: 'Wrong1234' })).status, 401);
  const ok = await postJson('/auth/login', { phone: '+91 ' + ACCOUNT.phone, password: ACCOUNT.password });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(base + '/auth/me', { headers: { Cookie: cookieOf(ok) } })).status, 200);
  const forged = session.replace(/.$/, c => (c === 'a' ? 'b' : 'a'));
  assert.equal((await fetch(base + '/auth/me', { headers: { Cookie: forged } })).status, 401);
});

test('settings need the current password', async () => {
  const put = body => fetch(base + '/auth/me', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: session }, body: JSON.stringify(body),
  });
  const noPass = await put({ name: 'New Name' });
  assert.equal(noPass.status, 400);
  assert.ok((await noPass.json()).errors.currentPassword);
  const ok = await put({ name: 'New Name', range: 'Long', currentPassword: ACCOUNT.password });
  assert.equal(ok.status, 200);
  const { user } = await ok.json();
  assert.equal(user.name, 'New Name');
  assert.equal(user.drone.range, 'Long');
  assert.equal(user.drone.trackerId, 'EXP-01');
});

test('CSV export uses IST and neutralises formulas', async () => {
  await postJson('/api/data', { TrackerId: 'EXP-01', Latitude: 23.06, Longitude: 72.53, Timestamp: '=HYPERLINK("x")' });
  const res = await fetch(base + '/api/export/EXP-01/csv', { headers: { Cookie: session } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  const csv = await res.text();
  const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  assert.match(lines[0], /^"tracker_id","date_time_ist","latitude","longitude"/);
  assert.match(lines[0], /"distance_from_start_m","flight_id","battery_health","battery_status","flight_acres","session_acres","total_acres"$/);
  assert.match(lines[1], /,"0","","","","","",""$/);   // first point of a flight: 0 m from the start; no battery / acres fields sent
  assert.match(lines[1], /^"EXP-01","\d\d-\d\d-\d{4} \d\d:\d\d:\d\d",/);
  assert.ok(!/,"=HYPERLINK/.test(csv));
  assert.equal((await fetch(base + '/api/export/NOPE/csv', { headers: { Cookie: session } })).status, 404);
});

test('images export is a valid ZIP with one entry per photo', async () => {
  for (let i = 0; i < 2; i++) {
    await fetch(`${base}/api/data?trackerId=EXP-01&lat=23.06&lon=72.53`, {
      method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG,
    });
  }
  const res = await fetch(base + '/api/export/EXP-01/images.zip', { headers: { Cookie: session } });
  assert.equal(res.status, 200);
  const zip = Buffer.from(await res.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0);
  assert.equal(zip.readUInt16LE(end + 10), 2);
  assert.ok(zip.includes(Buffer.from('_IST.jpg')));
});

test('logout ends the session cookie; repeated wrong logins are blocked', async () => {
  const out = await fetch(base + '/auth/logout', { method: 'POST', headers: { Cookie: session } });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  let last;
  for (let i = 0; i < 11; i++) last = await postJson('/auth/login', { phone: ACCOUNT.phone, password: 'Wrong1234' });
  assert.equal(last.status, 429);
});

// ---------------------------------------------------------------------
// Per-drone transmission interval (each drone gets its own "intervalMs" back)
// ---------------------------------------------------------------------
const putInterval = (id, intervalMs, cookie = session) => fetch(`${base}/api/interval/${id}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify({ intervalMs }),
});

test('per-drone interval: login needed, values and Tracker IDs validated', async () => {
  assert.equal((await putInterval('CAM-01', 5000, null)).status, 401);
  assert.equal((await fetch(`${base}/api/interval/CAM-01`)).status, 401);
  for (const bad of [999, 300001, 1500.5, '5000', true]) assert.equal((await putInterval('CAM-01', bad)).status, 400, String(bad));
  assert.equal((await putInterval('bad id!', 5000)).status, 400);
});

test('each drone receives its own interval in every upload reply', async () => {
  assert.equal((await postJson('/api/data', { intervalMs: 10000 })).status, 200);   // the default
  const one = await (await putInterval('CAM-01', 5000)).json();
  assert.deepEqual([one.intervalMs, one.custom, one.defaultIntervalMs], [5000, true, 10000]);
  assert.equal((await (await putInterval('CAM-02', 15000)).json()).intervalMs, 15000);

  const gps = async id => (await (await postJson('/api/data', { TrackerId: id, Latitude: 23.05, Longitude: 72.52 })).json()).intervalMs;
  assert.equal(await gps('CAM-01'), 5000);
  assert.equal(await gps('cam-01'), 5000);            // Tracker IDs ignore case
  assert.equal(await gps('CAM-02'), 15000);
  assert.equal(await gps('CAM-09'), 10000);           // no own setting: the default

  const raw = await fetch(`${base}/api/data?trackerId=CAM-02&lat=23.05&lon=72.52`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG });
  assert.equal((await raw.json()).intervalMs, 15000);
  const form = new FormData();
  form.append('TrackerId', 'CAM-01');
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  assert.equal((await (await fetch(`${base}/api/data`, { method: 'POST', body: form })).json()).intervalMs, 5000);
  const tel = await postJson('/api/telemetry', { TrackerId: 'CAM-02', BatteryPercent: 80 });
  assert.equal((await tel.json()).intervalMs, 15000);
  const cfg = await fetch(`${base}/api/config?trackerId=CAM-01&filename=p.txt`, { method: 'POST', body: 'A=1' });
  assert.equal((await cfg.json()).intervalMs, 5000);
  assert.equal((await (await fetch(`${base}/api/data/CAM-02`)).json()).intervalMs, 15000);

  // Changing CAM-01 leaves CAM-02 alone; changing the default keeps both.
  await putInterval('CAM-01', 30000);
  assert.equal(await gps('CAM-02'), 15000);
  assert.equal(await gps('CAM-01'), 30000);
  await postJson('/api/data', { intervalMs: 20000 });
  assert.equal(await gps('CAM-01'), 30000);
  assert.equal(await gps('CAM-09'), 20000);
});

test('per-drone intervals are saved and survive a restart; old config files still load', () => {
  const saved = JSON.parse(fs.readFileSync(process.env.CONFIG_PATH, 'utf8'));
  assert.deepEqual(saved.trackerIntervalsMs, { 'CAM-01': 30000, 'CAM-02': 15000 });
  const reloaded = loadConfig();                     // what a restarted server reads
  assert.equal(reloaded.intervalMs, 20000);
  assert.deepEqual(reloaded.trackerIntervalsMs, { 'CAM-01': 30000, 'CAM-02': 15000 });

  const original = fs.readFileSync(process.env.CONFIG_PATH);
  try {
    fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ intervalMs: 7000 }));
    assert.deepEqual(loadConfig(), { intervalMs: 7000, trackerIntervalsMs: {} });
    fs.writeFileSync(process.env.CONFIG_PATH, JSON.stringify({ intervalMs: 7000, trackerIntervalsMs: { 'OK-1': 4000, 'bad id': 4000, 'OK-2': 5 } }));
    assert.deepEqual(loadConfig().trackerIntervalsMs, { 'OK-1': 4000 });
  } finally {
    fs.writeFileSync(process.env.CONFIG_PATH, original);
  }
});

test('a drone can go back to the default interval', async () => {
  const res = await (await putInterval('cam-01', null)).json();
  assert.deepEqual([res.intervalMs, res.custom], [20000, false]);
  const gps = await postJson('/api/data', { TrackerId: 'CAM-01', Latitude: 23.05, Longitude: 72.52 });
  assert.equal((await gps.json()).intervalMs, 20000);
  assert.deepEqual(JSON.parse(fs.readFileSync(process.env.CONFIG_PATH, 'utf8')).trackerIntervalsMs, { 'CAM-02': 15000 });
});

test('GPS records carry the time they were recorded (device IST time, else arrival)', async () => {
  await postJson('/api/data', { TrackerId: 'TIME-1', Latitude: 23.05, Longitude: 72.52, Timestamp: '2020-01-01 00:00:00' });
  const now = new Date(Date.now() - 60000);
  const ist = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 19).replace('T', ' ');   // firmware format, already IST
  await postJson('/api/data', { TrackerId: 'TIME-1', Latitude: 23.06, Longitude: 72.52, Timestamp: ist });
  const { points } = await (await fetch(`${base}/api/data/TIME-1`)).json();
  assert.equal(points[0].timeSource, 'server');            // too old to believe
  assert.equal(points[0].recordedAt, points[0].receivedAt);
  assert.equal(points[1].timeSource, 'device');
  assert.equal(points[1].recordedAt, new Date(Math.floor(now.getTime() / 1000) * 1000).toISOString());
});
