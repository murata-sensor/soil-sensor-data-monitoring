const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function syntheticToken(claims) {
  return 'synthetic.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature';
}

function makeSheet(values) {
  return {
    getDataRange: () => ({ getValues: () => values }),
    getLastRow: () => values.length,
    getLastColumn: () => Math.max(0, ...values.map((row) => row.length)),
    getRange: (row, column, height, width) => ({
      getValues: () => values.slice(row - 1, row - 1 + height)
        .map((entry) => entry.slice(column - 1, column - 1 + width)),
    }),
  };
}

function loadScript(filename, services) {
  const context = vm.createContext(services);
  if (['admin_api.gs', 'read_proxy.gs'].includes(filename)) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'firebase_auth.gs'), 'utf8'), context);
  }
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', filename), 'utf8'), context);
  return context;
}

function proxyFixture() {
  const registry = {
    users: [['email', 'role', 'enabled'], ['viewer@example.test', 'viewer', 'TRUE'],
      ['other@example.test', 'admin', 'TRUE']],
    acl: [['email', 'sourceId'], ['viewer@example.test', 'allowed']],
    sources: [['sourceId', 'spreadsheetId', 'sheetName', 'headerRow', 'enabled', 'schemaType', 'notes'],
      ['allowed', 'synthetic-book', 'measurements', 2, 'TRUE', 'legacy-label', 'internal note'],
      ['denied', 'synthetic-book', 'private', 1, 'TRUE', 'pc-serial', 'private note']],
    theme: [['key', 'value'], ['theme', '{}']],
    layouts: [['sourceId', 'json', 'year'], ['allowed', '{"sourceId":"allowed"}', ''],
      ['denied', '{"sourceId":"denied"}', '']],
  };
  const data = {
    measurements: [['preamble'], ['Date', 'SerialNumber', 'MCC', 'cell id', 'latitude,longitude', 'Temperature(degC)', 'unknown_private'],
      ['2026-01-01', 'synthetic-device', 'synthetic-mcc', 'synthetic-cell', 'synthetic-coordinates', 20, 'private']],
    private: [['secret'], ['synthetic-private']],
    events: [['date', 'label'], ['2026-01-01', 'synthetic event']],
  };
  const properties = { FIREBASE_PROJECT_ID: 'synthetic-project', FIREBASE_API_KEY: 'synthetic-key' };
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    aud: 'synthetic-project', iss: 'https://securetoken.google.com/synthetic-project',
    sub: 'synthetic-uid', email: 'viewer@example.test', email_verified: true,
    exp: now + 3600, iat: now, auth_time: now - 60, firebase: { sign_in_provider: 'google.com' },
  };
  const account = {
    localId: claims.sub, email: claims.email, emailVerified: true,
    validSince: String(now - 120), providerUserInfo: [{ providerId: 'google.com' }],
  };
  let status = 200;
  let calls = 0;
  const token = () => syntheticToken(claims);
  const services = {
    Utilities: {
      base64DecodeWebSafe: (value) => Buffer.from(value, 'base64url'),
      newBlob: (value) => ({ getDataAsString: () => value.toString('utf8') }),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (key) => properties[key] ?? null,
      getKeys: () => Object.keys(properties),
    }) },
    UrlFetchApp: { fetch: (url, options) => {
      calls += 1;
      assert.equal(url, 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=synthetic-key');
      assert.equal(options.method, 'post');
      assert.equal(options.contentType, 'application/json');
      assert.equal(typeof JSON.parse(options.payload).idToken, 'string');
      return { getResponseCode: () => status, getContentText: () => JSON.stringify({ users: [account] }) };
    } },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: (name) => registry[name] ? makeSheet(registry[name]) : null }),
      openById: (id) => {
        assert.equal(id, 'synthetic-book');
        return { getSheetByName: (name) => data[name] ? makeSheet(data[name]) : null };
      },
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }) },
  };
  const context = loadScript('read_proxy.gs', services);
  const call = (body) => context.doPost({ postData: { contents: JSON.stringify({ idToken: token(), ...body }) } });
  return { registry, data, properties, claims, services, call, context, account, token,
    setEmail: (email) => { claims.email = email; account.email = email; },
    calls: () => calls, rejectToken: () => { status = 400; } };
}

const BROWSER_ONE = '00000000-0000-4000-8000-000000000001';
const BROWSER_TWO = '00000000-0000-4000-8000-000000000002';
const FID_ONE = 'c' + '1'.repeat(21);
const FID_TWO = 'c' + '2'.repeat(21);

function batteryFixture(schema, header, rows) {
  const fixture = proxyFixture();
  const { registry, data, properties, services, context, call } = fixture;
  registry.sources[1][5] = schema;
  data.measurements = [['preamble'], header, ...rows];
  properties.BATTERY_PUSH_PROJECT_ID = 'synthetic-project';
  services.PropertiesService.getScriptProperties = () => ({
    getProperty: (key) => properties[key] ?? null,
    getProperties: () => ({ ...properties }),
    setProperty: (key, value) => { properties[key] = value; },
    deleteProperty: (key) => { delete properties[key]; },
  });
  context.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
  context.Utilities = { ...context.Utilities, getUuid: () => crypto.randomUUID() };
  context.ScriptApp = { getOAuthToken: () => 'synthetic-oauth-token' };
  const push = { sent: [], failing: new Set(), expired: new Set() };
  const verify = context.UrlFetchApp.fetch;
  context.UrlFetchApp.fetch = (url, options) => {
    if (!url.startsWith('https://fcm.googleapis.com/')) return verify(url, options);
    assert.equal(url, 'https://fcm.googleapis.com/v1/projects/synthetic-project/messages:send');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-oauth-token');
    const { message } = JSON.parse(options.payload);
    if (push.expired.has(message.fid)) {
      return { getResponseCode: () => 404, getContentText: () => '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}' };
    }
    if (push.failing.has(message.fid)) return { getResponseCode: () => 503 };
    push.sent.push(message);
    return { getResponseCode: () => 200 };
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'battery_notifications.gs'), 'utf8'), context);
  return {
    ...fixture, push,
    read: () => call({ action: 'batteryNotifications', sourceId: 'allowed' }),
    warnings: () => call({ action: 'batteryWarnings', sourceId: 'allowed' }),
    save: (threshold, unit = 'V', extra = {}) => call({
      action: 'saveBatteryNotification', sourceId: 'allowed', deviceId: 'device-1', unit, threshold, ...extra,
    }),
    register: (browserId = BROWSER_ONE, installationId = FID_ONE, extra = {}) => call({
      action: 'registerBatteryPush', sourceId: 'allowed', browserId, installationId, ...extra,
    }),
    stop: (browserId = BROWSER_ONE) => call({ action: 'unregisterBatteryPush', sourceId: 'allowed', browserId }),
    testPush: (browserId = BROWSER_ONE) => call({ action: 'testBatteryPush', sourceId: 'allowed', browserId }),
    check: () => context.processBatteryNotifications(),
  };
}

test('personal notifications choose battery measurements by header without a source type', () => {
  const at = '2026-01-02 09:00:00';
  const cases = [
    ['wireless timestamp', ['Date', 'SerialNumber', 'Date from logger', 'Battery(V)'],
      [at, 'device-1', at, 4.83], 'V', 4.83],
    ['auxiliary voltage', ['Date', 'SerialNumber', 'Firmware', 'Battery(V)', 'Logger Battery(V)'],
      [at, 'device-1', '1.0', 5.064, 4.117], 'V', 5.064],
    ['pc-serial', ['Date', 'SerialNumber', 'Battery(V)'], [at, 'device-1', 3.31], 'V', 3.31],
    ['percentage only', ['Date', 'SerialNumber', 'Battery残量（%）'],
      [at, 'device-1', 12], '%', 12],
    ['millivolts', ['Date', 'SerialNumber', 'Battery_voltage(mV)'], [at, 'device-1', 6450], 'V', 6.45],
    ['remote-ftp', ['date', 'addr', 'number', 'battery1[V]', 'battery2[V]'],
      [`${at}+09:00`, 'device-1', 1, 3.2, 2.48], 'V', 2.48],
  ];
  for (const [schema, header, row, unit, value] of cases) {
    const older = ['2026-01-01 09:00:00', ...row.slice(1, -1), 0];
    const { read, save, check, warnings, register, push } = batteryFixture('', header, [row, older]);
    const result = read();
    assert.equal(result.unit, unit, schema);
    assert.deepEqual(result.devices, [{
      deviceId: 'device-1', measuredAt: '2026-01-02T00:00:00.000Z', value, subscription: null,
    }], schema);
    assert.equal(save(value, unit).ok, true, schema);
    assert.deepEqual(warnings().warnings, [], 'equality is not low: ' + schema);
    assert.equal(save(value + 0.2, unit).ok, true, schema);
    assert.deepEqual(warnings().warnings, [{
      deviceId: 'device-1', measuredAt: '2026-01-02T00:00:00.000Z', value, unit, threshold: value + 0.2,
    }], schema);
    check();
    assert.equal(push.sent.length, 0, 'screen warning does not require opting into push: ' + schema);
    assert.equal(register().ok, true, schema);
    check();
    assert.equal(push.sent.length, 1, schema);
    assert.deepEqual(push.sent[0].data, { browserId: BROWSER_ONE, kind: 'low' }, schema);
  }
});

test('mixed battery columns offer volts by default and evaluate each saved rule in its own unit', () => {
  const at = '2026-01-02 09:00:00';
  const { check, data, push, read, register, save, warnings } = batteryFixture('',
    ['Date', 'SerialNumber', 'Battery残量（%）', 'Battery_voltage(mV)'], [
      [at, 'device-1', 15, 4800],
      [at, 'device-2', 40, 3600],
      [at, 'device-3', 2, ''],
    ]);

  const unset = read();
  assert.equal(unset.unit, 'V');
  assert.equal(unset.suggestedThreshold, null);
  assert.equal(unset.devices[0].value, 4.8);
  assert.deepEqual(unset.batteryOptions, [{ unit: 'V', suggestedThreshold: null }, { unit: '%', suggestedThreshold: 20 }]);
  assert.deepEqual(unset.devices.map(({ batteryValues }) => batteryValues),
    [{ V: 4.8, '%': 15 }, { V: 3.6, '%': 40 }, { V: null, '%': 2 }]);

  assert.equal(save(20, '%', { deviceId: null }).ok, true);
  assert.equal(save(4, 'V', { deviceId: 'device-2' }).ok, true);
  assert.equal(save(4, 'V', { deviceId: 'device-3' }).ok, true);
  const saved = read();
  assert.deepEqual(saved.defaultRule, { unit: '%', threshold: 20 });
  assert.equal(saved.unit, '%');
  assert.equal(saved.devices[0].value, 15);
  const warned = () => warnings().warnings.map(({ deviceId, value, unit, threshold }) => [deviceId, value, unit, threshold]);
  assert.deepEqual(warned(), [['device-1', 15, '%', 20], ['device-2', 3.6, 'V', 4]]);

  assert.equal(register().ok, true);
  check();
  assert.deepEqual(push.sent.map(({ data }) => data.kind), ['low', 'low']);
  data.measurements.push(['2026-01-02 09:01:00', 'device-2', 10, 4200]);
  check();
  assert.deepEqual(warned(), [['device-1', 15, '%', 20]]);
  assert.deepEqual(push.sent.map(({ data }) => data.kind), ['low', 'low', 'recovered']);
});

test('soil bounds have independent overrides, warnings and push recovery', () => {
  const { call, check, data, push, read, register, save, warnings } = batteryFixture('remote-ftp',
    ['date', 'addr', 'battery2[V]', 'vwc[%]', 'bulk_ec[dS/m]'], [
      ['2026-01-02 09:00:00', 'device-1', 3, 20, 2],
      ['2026-01-02 09:00:00', 'device-2', 3, 19, 2.1],
    ]);
  assert.deepEqual(read().conditions, ['vwc-low', 'vwc-high', 'ec-low', 'ec-high']);
  const saveCommon = (condition, threshold, unit) => save(threshold, unit, { condition, deviceId: null });
  assert.equal(saveCommon('vwc-low', 101, '%').error, 'notification_invalid_threshold');
  assert.equal(saveCommon('ec-high', -0.1, 'dS/m').error, 'notification_invalid_threshold');
  assert.equal(saveCommon('ec-low', 0, 'dS/m').ok, true);
  assert.equal(saveCommon('vwc-low', 20, '%').ok, true);
  assert.equal(saveCommon('vwc-high', 35, '%').ok, true);
  assert.equal(saveCommon('ec-high', 2, 'dS/m').ok, true);
  assert.equal(save(2.2, 'dS/m', { condition: 'ec-high', deviceId: 'device-2' }).ok, true);
  assert.equal(call({ action: 'batteryNotifications', sourceId: 'allowed', condition: 'ec-high' })
    .devices[1].subscription.threshold, 2.2);
  assert.deepEqual(warnings().warnings.map(({ deviceId, condition }) => [deviceId, condition]), [['device-2', 'vwc-low']]);
  assert.equal(register().ok, true);
  check();
  check();
  assert.deepEqual(push.sent.map(({ data: payload }) => payload.kind), ['vwc-low']);

  data.measurements.push(['2026-01-02 10:00:00', 'device-2', 3, '', 2.3]);
  data.measurements.push(['2026-01-02 10:00:00', 'device-1', 3, 36, 2]);
  check();
  assert.deepEqual(push.sent.map(({ data: payload }) => payload.kind), ['vwc-low', 'vwc-high', 'ec-high']);
  data.measurements.push(['2026-01-02 11:00:00', 'device-2', 3, 20, 2.2]);
  data.measurements.push(['2026-01-02 11:00:00', 'device-1', 3, 35, 2]);
  check();
  check();
  assert.deepEqual(push.sent.slice(3).map(({ data: payload }) => payload), [
    { browserId: BROWSER_ONE, kind: 'vwc-low-recovered' },
    { browserId: BROWSER_ONE, kind: 'vwc-high-recovered' },
    { browserId: BROWSER_ONE, kind: 'ec-high-recovered' },
  ]);
  assert.deepEqual(warnings().warnings, []);
});

test('soil notifications select the general VWC and bulk EC columns without requiring a battery column', () => {
  const { call, read, save, warnings } = batteryFixture('',
    ['Date', 'SerialNumber', 'VWC（%）', 'VWC_coco(%)', 'EC bulk(dS/m)', 'EC_pore(dS/m)'],
    [['2026-01-02 09:00:00', 'device-1', 30, 70, 0.6, 3]]);
  assert.equal(read().available, false);
  assert.equal(save(5, 'V').error, 'notification_metric_unavailable');
  assert.equal(save(31, '%', { condition: 'vwc-low' }).ok, true);
  assert.equal(save(1, 'dS/m', { condition: 'ec-high' }).ok, true);
  assert.deepEqual(warnings().warnings.map(({ condition, value }) => [condition, value]), [['vwc-low', 30]]);
  assert.equal(call({ action: 'batteryNotifications', sourceId: 'allowed', condition: 'ec-high' }).devices[0].value, 0.6);
});

test('all supported substrate, pore-water EC and soil temperature bounds notify and recover', () => {
  const { check, data, push, read, register, save, warnings } = batteryFixture('',
    ['Date', 'SerialNumber', 'Temperature(degC)', 'VWC Coconut Peat(%)', 'VWC Rock Wool(%)',
      'EC pore(dS/m)', 'EC pore Coco(dS/m)'],
    [['2026-01-02 09:00:00', 'device-1', -2, 20, 40, 1, 4],
      ['2026-01-02 09:00:00', 'device-2', 34, '', '', '', '']]);
  const conditions = [
    ['vwc-coco-low', 25, '%'], ['vwc-rock-high', 35, '%'],
    ['ec-pore-low', 1.5, 'dS/m'], ['ec-pore-coco-high', 3, 'dS/m'],
    ['temperature-low', -1, '°C'], ['temperature-high', 30, '°C'],
  ];
  assert.deepEqual(read().conditions, [
    'vwc-coco-low', 'vwc-coco-high', 'vwc-rock-low', 'vwc-rock-high',
    'ec-pore-low', 'ec-pore-high', 'ec-pore-coco-low', 'ec-pore-coco-high',
    'temperature-low', 'temperature-high',
  ]);
  for (const [condition, threshold, unit] of conditions) {
    const deviceId = condition === 'temperature-high' ? 'device-2' : 'device-1';
    assert.equal(save(threshold, unit, { condition, deviceId }).ok, true, condition);
  }
  assert.equal(save(-1, '%', { condition: 'vwc-coco-low' }).error, 'notification_invalid_threshold');
  assert.equal(save(1, 'dS/m', { condition: 'temperature-low' }).error, 'notification_unit_changed');
  assert.deepEqual(warnings().warnings.map(({ condition }) => condition), conditions.map(([condition]) => condition));
  assert.equal(register().ok, true);
  check();
  assert.deepEqual(push.sent.map(({ data: payload }) => payload.kind).sort(),
    conditions.map(([condition]) => condition).sort());

  data.measurements.push(['2026-01-02 10:00:00', 'device-1', -1, 25, 35, 1.5, 3]);
  data.measurements.push(['2026-01-02 10:00:00', 'device-2', 30, '', '', '', '']);
  check();
  assert.deepEqual(push.sent.slice(6).map(({ data: payload }) => payload.kind).sort(),
    conditions.map(([condition]) => condition + '-recovered').sort());
  assert.deepEqual(warnings().warnings, []);
});

test('notifications require the corresponding measurement column, even before a source has headers', () => {
  const { data, read, save } = batteryFixture('remote-ftp', [], []);
  data.measurements.pop();
  const common = { deviceId: null };
  const soil = { ...common, condition: 'temperature-low' };

  assert.deepEqual(read().conditions, []);
  assert.equal(save(-1, '°C', soil).error, 'notification_metric_unavailable');
  assert.equal(save(2.5, 'V', common).error, 'notification_metric_unavailable');

  data.measurements.push(['date', 'addr', 'battery2', 'soil_temp[℃]']);
  assert.deepEqual(read().conditions, ['temperature-low', 'temperature-high']);
  assert.equal(save(-1, '°C', soil).ok, true);

  data.measurements[1].pop();
  assert.deepEqual(read().conditions, ['temperature-low']);
  assert.equal(save(null, '°C', soil).ok, true);
  assert.deepEqual(read().conditions, []);
});

test('battery pushes retry only failed browsers and recover only on a valid measurement', () => {
  const { check, data, push, read, register, stop, save } = batteryFixture('',
    ['Date', 'SerialNumber', 'Battery(V)'], [['2026-01-02 09:00:00', 'device-1', 4.2]]);
  assert.equal(save(4.5).ok, true);
  assert.equal(register().ok, true);
  assert.equal(register(BROWSER_TWO, FID_TWO).ok, true);
  push.failing.add(FID_TWO);
  assert.throws(check, /Battery notification failures: 1/);
  assert.equal(read().devices[0].subscription.failed, true);
  assert.deepEqual(push.sent.map(({ fid }) => fid), [FID_ONE]);
  push.failing.clear();
  check();
  assert.deepEqual(push.sent.map(({ fid }) => fid), [FID_ONE, FID_TWO]);
  assert.equal(read().devices[0].subscription.failed, false);
  assert(read().devices[0].subscription.lastSentAt);
  for (const [time, value] of [['09:01:00', 4.1], ['09:02:00', '']]) {
    data.measurements.push([`2026-01-02 ${time}`, 'device-1', value]);
    check();
    assert.equal(push.sent.length, 2);
  }
  data.measurements.push(['2026-01-02 09:03:00', 'device-1', 4.5]);
  check();
  check();
  assert.equal(push.sent.length, 4);
  assert(push.sent.slice(2).every((message) => message.data.kind === 'recovered'));
  assert.equal(stop(BROWSER_TWO).enabled, false);
  assert.equal(save(null).ok, true);
  data.measurements.push(['2026-01-02 09:04:00', 'device-1', 4]);
  check();
  assert.equal(push.sent.length, 4);
  assert.equal(read().devices[0].subscription, null);
});

test('one source rule covers future devices and takes effect only where there is no device override', () => {
  const { call, setEmail, check, data, push, read, register, save, warnings } = batteryFixture('',
    ['Date', 'SerialNumber', 'Battery(V)'], []);
  const saveAll = (threshold, unit = 'V', sourceId = 'allowed') => save(threshold, unit, { deviceId: null, sourceId });
  assert.equal(saveAll(4, 'V', 'denied').error, 'forbidden');
  assert.equal(saveAll(20, '%').error, 'notification_unit_changed');
  assert.equal(saveAll(4).ok, true);
  assert.deepEqual(read().defaultRule, { unit: 'V', threshold: 4 });
  assert.deepEqual(read().devices, []);

  setEmail('other@example.test');
  assert.equal(read().defaultRule, null);
  setEmail('viewer@example.test');
  data.measurements.push(['2026-01-02 09:00:00', 'device-1', 3.8]);
  assert.equal(save(3.5).ok, true);
  data.measurements.push(['2026-01-02 09:01:00', 'device-2', 3.8]);
  const warnedDevices = () => warnings().warnings.map(({ deviceId, threshold }) => [deviceId, threshold]);
  assert.deepEqual(warnedDevices(), [['device-2', 4]]);
  assert.equal(register().ok, true);
  check();
  check();
  assert.deepEqual(push.sent.map(({ data }) => data.kind), ['low']);
  const [specific, inherited] = read().devices;
  assert.equal(specific.subscription.threshold, 3.5);
  assert.equal(inherited.subscription, null);
  assert(inherited.inheritedDelivery.lastSentAt);

  assert.equal(saveAll(4.5).ok, true);
  assert.deepEqual(warnedDevices(), [['device-2', 4.5]]);
  assert.equal(saveAll(null).ok, true);
  assert.deepEqual(warnedDevices(), []);
  assert.equal(read().devices[0].subscription.threshold, 3.5);
  assert.equal(saveAll(4).ok, true);
  assert.equal(save(null).ok, true);
  assert.deepEqual(warnedDevices(), [['device-1', 4], ['device-2', 4]]);
  setEmail('other@example.test');
  assert.deepEqual(call({ action: 'batteryWarnings', sourceId: 'allowed' }).warnings, []);
});

test('inherited push transitions stay independent across devices and do not create device overrides', () => {
  const { check, data, push, read, register, save, warnings } = batteryFixture('',
    ['Date', 'SerialNumber', 'Battery(V)'], [
      ['2026-01-02 09:00:00', 'device-1', 3.8],
      ['2026-01-02 09:00:00', 'device-2', 4.2],
    ]);
  assert.equal(save(4, 'V', { deviceId: null }).ok, true);
  assert.equal(register().ok, true);
  const sentKinds = () => push.sent.map(({ data }) => data.kind);
  check();
  assert.deepEqual(sentKinds(), ['low']);
  assert.equal(save(4, 'V', { deviceId: null }).ok, true);
  data.measurements.push(['2026-01-02 09:01:00', 'device-2', 3.9]);
  check();
  check();
  assert.deepEqual(sentKinds(), ['low', 'low']);
  data.measurements.push(['2026-01-02 09:02:00', 'device-1', '']);
  check();
  assert.deepEqual(sentKinds(), ['low', 'low']);
  data.measurements.push(['2026-01-02 09:03:00', 'device-1', 4]);
  check();
  assert.deepEqual(sentKinds(), ['low', 'low', 'recovered']);
  assert.deepEqual(warnings().warnings.map(({ deviceId }) => deviceId), ['device-2']);
  data.measurements.push(['2026-01-02 09:04:00', 'device-2', 4.1]);
  check();
  check();
  assert.deepEqual(sentKinds(), ['low', 'low', 'recovered', 'recovered']);
  assert(read().devices.every(({ subscription }) => subscription === null));
});

test('push registrations and tests are account-scoped and delivery stops when access is revoked', () => {
  const { check, setEmail, push, read, register, testPush, registry, save, warnings } = batteryFixture('',
    ['Date', 'SerialNumber', 'Battery(V)'], [['2026-01-02 09:00:00', 'device-1', 4.2]]);
  const forgedRecipient = { email: 'third-party@example.test' };
  assert.equal(save(4.5, 'V', { sourceId: 'denied' }).ok, false);
  assert.equal(save(4.5, 'V', { deviceId: 'unknown' }).ok, false);
  assert.equal(save(4.5, '%').ok, false);
  assert.equal(save(4.5, 'V', forgedRecipient).ok, true);
  assert.equal(register(BROWSER_ONE, FID_ONE, forgedRecipient).enabled, true);
  setEmail('other@example.test');
  assert.equal(read().devices[0].subscription, null);
  assert.equal(testPush().error, 'notification_invalid_browser');
  setEmail('viewer@example.test');
  assert.equal(testPush().sent, true);
  assert.equal(testPush().error, 'notification_test_limit');
  registry.acl.splice(1, 1);
  check();
  assert.equal(push.sent.length, 1);
  assert.equal(read().ok, false);
  assert.equal(warnings().ok, false);
  registry.acl.push(['viewer@example.test', 'allowed']);
  check();
  assert.equal(push.sent.length, 2);
  assert.deepEqual(push.sent.map(({ fid, data }) => [fid, data]), [
    [FID_ONE, { browserId: BROWSER_ONE, kind: 'test' }],
    [FID_ONE, { browserId: BROWSER_ONE, kind: 'low' }],
  ]);
});

test('an expired FCM registration is removed without discarding the screen warning', () => {
  const { check, push, register, save, testPush, warnings } = batteryFixture('pc-serial',
    ['Date', 'SerialNumber', 'Battery(V)'], [['2026-01-02 09:00:00', 'device-1', 3]]);
  assert.equal(save(3.2).ok, true);
  assert.equal(register().enabled, true);
  push.expired.add(FID_ONE);
  check();
  assert.equal(testPush().error, 'notification_invalid_browser');
  assert.equal(warnings().warnings[0].value, 3);
});

test('source permission does not grant arbitrary tabs in its spreadsheet', () => {
  const { call } = proxyFixture();
  assert.equal(call({ sourceId: 'denied' }).ok, false);
  assert.equal(call({ sourceId: 'allowed', sheetName: 'private' }).ok, false);
});

test('explicit main tab keeps configured header row and permitted measurements', () => {
  const { call } = proxyFixture();
  const result = call({ sourceId: 'allowed', sheetName: 'measurements' });
  assert.equal(result.ok, true);
  assert.equal(result.values[0][0], 'Date');
  assert(result.values[0].includes('Temperature(degC)'));
});

test('proxy never returns private or unknown measurement columns', () => {
  const { call } = proxyFixture();
  const result = call({ sourceId: 'allowed' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.values, [
    ['Date', 'SerialNumber', 'Temperature(degC)'], ['2026-01-01', 'synthetic-device', '20'],
  ]);
});

test('normalizes known measurement columns across logger formats without schemaType', () => {
  const { call, registry, data } = proxyFixture();
  registry.sources.forEach((row) => row.splice(5, 1));
  assert.equal(call({ action: 'registry' }).sources[1][0], 'allowed');
  const at = '2026-01-02T09:00:00+09:00';
  const cases = [
    [['EC pore coco(dS/m)', 'SerialNumber', 'Date', 'VWC coco(%)', 'VWC rock(%)', 'WiFi RSSI(dBm)',
      'Error', 'Firmware', 'Logger Battery(V)', 'Battery(V)', 'Date from previous device'],
    [0.087, 'device-1', at, 2.1, 4.9, -74, 0, 'private', 4.117, 5.064, 'device-time'],
    { ec_pore_coco_dsm: '0.087', deviceId: 'device-1', ts: at, vwc_coco_pct: '2.1',
      vwc_rock_pct: '4.9', rssi_dbm: '-74', error_flag: '0', battery_v: '5.064' }],
    [['Date', 'SerialNumber', 'Battery_voltage(mV)', 'Battery残量（%）', '座標(latitude,longitude)',
      'addr', 'locPrec', 'locPrec_id', 'locTemp', '外気温', '1hの日照時間'],
    [at, 'device-2', 6450, 20, 'private', 'private-address', 12345, 'private-id', 12345, 28, 0.6],
    { ts: at, deviceId: 'device-2', battery_v: '6.45', battery_pct: '20', air_temp_c: '28', sunshine_1h_h: '0.6' }],
    [['Date', 'SerialNumber', 'VWC(%)', 'EC pore(dS/m)', 'Temperature(degC)'],
    [at, 'device-3', 40, 0.23, 21],
    { ts: at, deviceId: 'device-3', vwc_pct: '40', ec_pore_dsm: '0.23', temperature_c: '21' }],
    [['date', 'addr', 'number', 'battery2[V]', 'battery1[V]', 'bulk_ec[dS/m]', 'vwc[%]', 'air_tmp[℃]'],
    [at, 'device-4', '01', 2.48, 3.2, 0.474, 55.4, 25.1],
    { ts: at, deviceId: 'device-4', sensorNumber: '01', battery_v: '2.48',
      ec_bulk_dsm: '0.474', vwc_pct: '55.4', air_temp_c: '25.1' }],
    [['ts', 'deviceId', 'temperature_c', 'battery_pct', 'unknown'],
    [at, 'device-5', 22, 18, 'private'],
    { ts: at, deviceId: 'device-5', temperature_c: '22', battery_pct: '18' }],
  ];
  for (const [headers, cells, expected] of cases) {
    data.measurements = [['preamble'], headers, cells];
    const result = call({ action: 'measurements', sourceId: 'allowed' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.sheetNames, ['measurements']);
    const [fields, row] = result.values;
    assert.deepEqual(Object.fromEntries(fields.map((field, index) => [field, row[index]])), expected);
    assert.equal(fields.length, Object.keys(expected).length);
  }
});

test('measurement tab preference only applies to authorized tabs and reports unsupported headers', () => {
  const { call, registry, data } = proxyFixture();
  registry.sources[0].push('allowedSheetNames');
  registry.sources[1].push('["history","private"]');
  data.history = [['date', 'addr', 'vwc'], ['2026-01-01', 'device-1', 42]];
  const measure = (preferredSheetName) => call({ action: 'measurements', sourceId: 'allowed', preferredSheetName });

  assert.equal(measure('private').sheetName, 'measurements');
  assert.deepEqual(measure('events').sheetNames, ['measurements', 'history']);
  assert.equal(measure('history').sheetName, 'history');
  assert.deepEqual(measure('history').values, [['ts', 'deviceId', 'vwc_pct'], ['2026-01-01', 'device-1', '42']]);
  data.history = [['unknown'], ['not a measurement']];
  assert.deepEqual(measure('history'), { ok: false, sheetName: 'history', sheetNames: ['measurements', 'history'],
    error: 'measurement timestamp header not found' });
  data.history = [['date', 'addr', 'unknown'], ['2026-01-01', 'device-1', 'not a measurement']];
  assert.equal(measure('history').error, 'measurement metric header not found');
});

test('registry exposes only the viewer and authorized sources and layouts', () => {
  const { call } = proxyFixture();
  const result = call({ action: 'registry' });
  assert.equal(result.ok, true);
  assert.equal(result.users.length, 2);
  assert.equal(result.sources.length, 2);
  assert.equal(result.acl.length, 2);
  assert.equal(result.layouts.length, 2);
  assert(!JSON.stringify(result).includes('other@example.test'));
  assert(!JSON.stringify(result).includes('denied'));
  assert(!JSON.stringify(result).includes('internal note'));
});

test('viewer layouts accept json and documented config headers without widening source access', () => {
  for (const header of ['json', 'config']) {
    const { call, registry } = proxyFixture();
    registry.layouts[0][1] = header;
    registry.layouts[1][2] = '2026';
    registry.layouts.push(['allowed', '{"sourceId":"denied"}', '']);
    registry.layouts.push(['denied', '{"sourceId":"allowed"}', '']);
    registry.layouts.push(['allowed', '{"broken":}', '']);
    const result = call({ action: 'registry' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.layouts, [
      ['sourceId', 'json', 'year'], ['allowed', '{"sourceId":"allowed"}', '2026'],
    ], header);
  }
});

test('disabled users cannot read data or registry', () => {
  const { call, registry } = proxyFixture();
  for (const disabled of ['FALSE', '0', '', 'no', 'FALSE ']) {
    registry.users[1][2] = disabled;
    assert.equal(call({ sourceId: 'allowed' }).ok, false, String(disabled));
    assert.equal(call({ action: 'registry' }).ok, false, String(disabled));
  }
});

test('events remain available but missing tokens are rejected', () => {
  const { call } = proxyFixture();
  assert.equal(call({ sourceId: 'allowed', sheetName: 'events' }).ok, true);
  assert.equal(call({ sourceId: 'allowed', idToken: '' }).ok, false);
});

test('FTP history tabs require explicit configuration and still respect other-source ACLs', () => {
  const { call, registry, data } = proxyFixture();
  registry.sources[1][5] = 'remote-ftp';
  data.sensor_raw = [['date', 'addr'], ['2026-01-01', 'synthetic-device']];
  data.sensor_2025 = data.sensor_raw;
  assert.equal(call({ sourceId: 'allowed', sheetName: 'sensor_raw' }).ok, true);
  assert.equal(call({ sourceId: 'allowed', sheetName: 'sensor_2025' }).ok, false);
  registry.sources[0].push('allowedSheetNames');
  registry.sources[1].push('["sensor_2025","private"]');
  assert.equal(call({ sourceId: 'allowed', sheetName: 'sensor_2025' }).ok, true);
  assert.equal(call({ sourceId: 'allowed', sheetName: 'private' }).ok, false);
  const result = call({ sourceId: 'allowed', action: 'sheetNames' });
  assert.deepEqual(result.names, ['measurements', 'sensor_raw', 'sensor_2025']);
});

test('proxy rejects duplicate source identities regardless of row order or enabled state', () => {
  for (const enabled of ['TRUE', 'FALSE']) {
    for (const duplicateFirst of [false, true]) {
      const { call, registry, setEmail } = proxyFixture();
      const duplicate = [' ALLOWED ', 'synthetic-book', 'private', 1, enabled, 'pc-serial', ''];
      registry.sources.splice(duplicateFirst ? 1 : 2, 0, duplicate);
      registry.acl.push(['viewer@example.test', 'denied']);
      assert.equal(call({ sourceId: 'allowed' }).ok, false);
      assert.equal(call({ sourceId: 'denied' }).ok, true);
      const result = call({ action: 'registry' });
      assert.equal(result.ok, true);
      assert.deepEqual(result.sources.slice(1).map((row) => row[0]), ['denied']);
      assert.deepEqual(result.layouts.slice(1).map((row) => row[0]), ['denied']);
      setEmail('other@example.test');
      assert.equal(call({ sourceId: 'allowed' }).ok, false);
    }
  }
});

test('proxy rejects missing or duplicate source and ACL security headers', () => {
  const required = { sources: ['sourceId', 'spreadsheetId', 'sheetName', 'enabled'],
    acl: ['email', 'sourceId'] };
  for (const [sheet, fields] of Object.entries(required)) {
    for (const field of fields) {
      for (const duplicate of [false, true]) {
        const { call, registry } = proxyFixture();
        const index = registry[sheet][0].indexOf(field);
        registry[sheet].forEach((row) => duplicate ? row.push(row[index]) : row.splice(index, 1));
        assert.equal(call({ sourceId: 'allowed' }).ok, false, sheet + ':' + field);
        assert.equal(call({ action: 'registry' }).ok, false, sheet + ':' + field);
      }
    }
  }
  for (const field of ['headerRow', 'allowedSheetNames', 'schemaType']) {
    const { call, registry } = proxyFixture();
    if (field === 'allowedSheetNames') {
      registry.sources[0].push(field);
      registry.sources.slice(1).forEach((row) => row.push('[]'));
    }
    const index = registry.sources[0].indexOf(field);
    registry.sources.forEach((row) => row.push(row[index]));
    assert.equal(call({ sourceId: 'allowed' }).ok, false, field);
  }
});

test('proxy keeps reordered unique source headers, blank padding and wildcard ACLs working', () => {
  const { call, registry } = proxyFixture();
  registry.sources = registry.sources.map((row) => [...row].reverse());
  registry.sources.push(Array(registry.sources[0].length).fill(''));
  registry.acl = [['sourceId', 'email'], ['*', 'viewer@example.test'], ['', '']];
  assert.equal(call({ sourceId: 'allowed' }).ok, true);
  assert.equal(call({ sourceId: 'denied' }).ok, true);
  assert.deepEqual(call({ action: 'registry' }).sources.slice(1).map((row) => row[0]), ['allowed', 'denied']);
});

function adminFixture() {
  const fixture = proxyFixture();
  fixture.registry.users[1][1] = 'admin';
  fixture.properties.ADMIN_ALLOWED_EMAILS = 'viewer@example.test';
  let written;
  let cleared = false;
  let released = false;
  const target = {
    ...makeSheet([['key', 'value'], ['old', 'value'], ['stale', 'value']]),
    getDataRange: () => ({ getValues: () => written || [['key', 'value'], ['old', 'value'], ['stale', 'value']] }),
    clearContents: () => { cleared = true; },
    getRange: () => ({ setValues: (rows) => { written = rows; } }),
  };
  const services = {
    ...fixture.services,
    Utilities: {
      ...fixture.services.Utilities,
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algorithm, text) => Array.from(crypto.createHash(algorithm).update(text).digest()),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { released = true; } }) },
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ({ getSheetByName: (name) =>
      name === 'users' ? {
        ...makeSheet(fixture.registry.users),
        getDataRange: () => ({ getValues: () => fixture.registry.users }),
        getRange: () => ({ setValues: (rows) => { fixture.registry.users = rows; written = rows; } }),
      } : target }) },
  };
  const context = loadScript('admin_api.gs', services);
  const initialRevision = context._adminRevision(target.getDataRange().getValues());
  const call = (body) => context.doPost({ postData: { contents: JSON.stringify({
    idToken: fixture.token(), action: 'putRows', sheet: 'theme', expectedRevision: initialRevision, ...body,
  }) } });
  return { ...fixture, services, target, context, call, state: () => ({ written, cleared, released }) };
}

function firebaseFixture(createFixture) {
  const fixture = createFixture();
  return { ...fixture, request: () => fixture.call({ action: 'getSheet', sheet: 'theme', sourceId: 'allowed' }) };
}

for (const createFixture of [proxyFixture, adminFixture]) {
  test(createFixture.name + ': Firebase verification preserves Registry authorization', () => {
    const fixture = firebaseFixture(createFixture);
    assert.equal(fixture.request().ok, true);
    assert.equal(fixture.calls(), 1);
    fixture.registry.users[1][2] = 'FALSE';
    assert.equal(fixture.request().ok, false);
    assert.equal(fixture.calls(), 2);
  });

  test(createFixture.name + ': Firebase claims require Google verification, not just decoding', () => {
    const fixture = firebaseFixture(createFixture);
    fixture.rejectToken();
    assert.equal(fixture.request().ok, false);
    assert.equal(fixture.calls(), 1);
  });

  test(createFixture.name + ': wrong-project, expired and non-Google Firebase tokens fail closed', () => {
    for (const changes of [
      { aud: 'other-project' }, { iss: 'https://securetoken.google.com/other-project' },
      { exp: 1 }, { exp: 'invalid' }, { email_verified: false }, { email_verified: 'true' }, { email: '' }, { sub: '' },
      { firebase: { sign_in_provider: 'password' } },
      { firebase: { sign_in_provider: 'google.com', tenant: 'another-tenant' } },
    ]) {
      const fixture = firebaseFixture(createFixture);
      Object.assign(fixture.claims, changes);
      assert.equal(fixture.request().ok, false);
      assert.equal(fixture.calls(), 0);
    }
  });

  test(createFixture.name + ': disabled, revoked and inconsistent Firebase accounts fail closed', () => {
    for (const changes of [
      { disabled: true }, { validSince: String(Math.floor(Date.now() / 1000)) },
      { validSince: undefined }, { emailVerified: false }, { localId: 'other-uid' },
      { email: 'other@example.test' }, { providerUserInfo: [] },
    ]) {
      const fixture = firebaseFixture(createFixture);
      Object.assign(fixture.account, changes);
      assert.equal(fixture.request().ok, false);
      assert.equal(fixture.calls(), 1);
    }
  });

  test(createFixture.name + ': Firebase configuration never falls back to Google tokeninfo', () => {
    for (const property of ['FIREBASE_API_KEY', 'FIREBASE_PROJECT_ID']) {
      const fixture = firebaseFixture(createFixture);
      delete fixture.properties[property];
      assert.equal(fixture.request().ok, false);
      assert.equal(fixture.calls(), 0);
    }
  });

  test(createFixture.name + ': rejects a legacy Google identity even with old properties still set', () => {
    const fixture = createFixture();
    fixture.properties.AUTH_PROVIDER = 'google';
    fixture.properties.GOOGLE_OAUTH_CLIENT_ID = 'synthetic-google-client';
    const idToken = syntheticToken({
      iss: 'https://accounts.google.com', aud: 'synthetic-google-client',
      exp: fixture.claims.exp, email: fixture.claims.email, email_verified: true,
    });
    assert.deepEqual(fixture.call({ idToken, sourceId: 'allowed' }), { ok: false, error: 'request denied' });
    assert.equal(fixture.calls(), 0);
  });
}

test('malformed admin rows never clear or write existing settings', () => {
  for (const rows of [undefined, null, {}, [null], [['key'], [{}]], [[]]]) {
    const { call, state } = adminFixture();
    assert.equal(call({ rows }).ok, false);
    assert.equal(state().cleared, false);
    assert.equal(state().written, undefined);
  }
});

test('admin replacement uses one literal write including stale-cell cleanup', () => {
  const { call, state } = adminFixture();
  assert.equal(call({ rows: [['key', 'value'], ['name', '=1+1']] }).ok, true);
  assert.equal(state().cleared, false);
  assert.deepEqual(JSON.parse(JSON.stringify(state().written)), [['key', 'value'], ['name', "'=1+1"], ['', '']]);
  assert.equal(state().released, true);
});

test('admin rejects stale or missing revisions without overwriting newer settings', () => {
  const { call, state } = adminFixture();
  const snapshot = call({ action: 'getSheet' });
  assert.equal(typeof snapshot.revision, 'string');
  const saved = call({ rows: [['key'], ['new value']], expectedRevision: snapshot.revision });
  assert.equal(saved.ok, true);
  assert.notEqual(saved.revision, snapshot.revision);
  const firstWrite = state().written;
  for (const revision of [snapshot.revision, undefined]) {
    const result = call({ rows: [['key'], ['stale value']], expectedRevision: revision });
    assert.equal(result.error, 'conflict');
    assert.equal(state().written, firstWrite);
    assert.equal(state().released, true);
  }
  assert.equal(call({ rows: [['key'], ['next value']], expectedRevision: saved.revision }).ok, true);
});

test('users updates cannot remove the last enabled allowlisted admin', () => {
  const header = ['email', 'role', 'enabled'];
  for (const rows of [[], [header], [header, ['viewer@example.test', 'viewer', 'TRUE']],
    [header, ['viewer@example.test', 'admin', 'FALSE']],
    [header, ['other@example.test', 'admin', 'TRUE']], [['email'], ['viewer@example.test']]]) {
    const { call, state } = adminFixture();
    const revision = call({ action: 'getSheet', sheet: 'users' }).revision;
    assert.equal(call({ sheet: 'users', rows, expectedRevision: revision }).error, 'admin_required');
    assert.equal(state().written, undefined);
    assert.equal(state().cleared, false);
  }
});

test('users updates can transfer administration to another enabled allowlisted admin', () => {
  const { call, properties, state } = adminFixture();
  properties.ADMIN_ALLOWED_EMAILS = 'viewer@example.test,other@example.test';
  const revision = call({ action: 'getSheet', sheet: 'users' }).revision;
  const rows = [['email', 'role', 'enabled'], ['viewer@example.test', 'viewer', 'TRUE'],
    ['other@example.test', 'admin', 'TRUE']];
  assert.equal(call({ sheet: 'users', rows, expectedRevision: revision }).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(state().written)), rows);
  assert.equal(call({ action: 'getSheet', sheet: 'users' }).ok, false);
});

test('disabled or non-admin registry users cannot use the admin allowlist', () => {
  const { call, registry, state } = adminFixture();
  registry.users[1][2] = '0';
  assert.equal(call({ action: 'getSheet' }).ok, false);
  registry.users[1][2] = 'TRUE';
  registry.users[1][1] = 'viewer';
  assert.equal(call({ rows: [] }).ok, false);
  assert.equal(state().written, undefined);
});

for (const filename of ['read_proxy.gs', 'admin_api.gs']) {
  test(filename + ' rejects duplicate user identities regardless of enabled or role order', () => {
    const email = 'viewer@example.test';
    for (const pair of [
      [[email, 'admin', 'TRUE'], [email, 'admin', 'FALSE']],
      [[email, 'admin', 'FALSE'], [email, 'admin', 'TRUE']],
      [[email, 'viewer', 'TRUE'], [email, 'admin', 'TRUE']],
      [[email, 'admin', 'TRUE'], [email, 'viewer', 'TRUE']],
      [[email, 'admin', 'TRUE'], [' Viewer@Example.Test ', 'admin', 'TRUE']],
    ]) {
      const fixture = filename === 'admin_api.gs' ? adminFixture() : proxyFixture();
      const action = filename === 'admin_api.gs' ? 'getSheet' : 'registry';
      assert.equal(fixture.call({ action }).ok, true);
      fixture.registry.users.splice(1, 1, ...pair);
      assert.equal(fixture.call({ action }).ok, false, JSON.stringify(pair));
      if (filename === 'read_proxy.gs') {
        assert.equal(fixture.call({ sourceId: 'allowed' }).ok, false, JSON.stringify(pair));
      }
    }
  });

  test(filename + ' rejects duplicate identity headers', () => {
    for (const header of ['email', 'role', 'enabled']) {
      const fixture = filename === 'admin_api.gs' ? adminFixture() : proxyFixture();
      const index = fixture.registry.users[0].indexOf(header);
      fixture.registry.users.forEach((row) => row.push(row[index]));
      const action = filename === 'admin_api.gs' ? 'getSheet' : 'registry';
      assert.equal(fixture.call({ action }).ok, false, header);
      if (filename === 'read_proxy.gs') {
        assert.equal(fixture.call({ sourceId: 'allowed' }).ok, false, header);
      }
    }
  });
}

test('users updates reject duplicate email identities while retaining the existing admin', () => {
  const { call, state } = adminFixture();
  const revision = call({ action: 'getSheet', sheet: 'users' }).revision;
  const rows = [['email', 'role', 'enabled'], ['viewer@example.test', 'admin', 'TRUE'],
    ['other@example.test', 'viewer', 'TRUE'], [' Other@Example.Test ', 'viewer', 'FALSE']];
  assert.equal(call({ sheet: 'users', rows, expectedRevision: revision }).ok, false);
  assert.equal(state().written, undefined);
});

test('users updates reject duplicate identity headers without writing', () => {
  for (const header of ['email', 'role', 'enabled']) {
    const { call, state } = adminFixture();
    const revision = call({ action: 'getSheet', sheet: 'users' }).revision;
    const rows = [['email', 'role', 'enabled'], ['viewer@example.test', 'admin', 'TRUE']];
    const index = rows[0].indexOf(header);
    rows.forEach((row) => row.push(row[index]));
    assert.equal(call({ sheet: 'users', rows, expectedRevision: revision }).ok, false, header);
    assert.equal(state().written, undefined);
  }
});

test('users updates preserve unique identities with reordered columns and blank padding rows', () => {
  const { call } = adminFixture();
  const revision = call({ action: 'getSheet', sheet: 'users' }).revision;
  const rows = [['enabled', 'email', 'role'], ['TRUE', 'viewer@example.test', 'admin'],
    ['FALSE', 'other@example.test', 'viewer'], ['', '', ''], ['', '', '']];
  assert.equal(call({ sheet: 'users', rows, expectedRevision: revision }).ok, true);
  assert.equal(call({ action: 'getSheet', sheet: 'users' }).ok, true);
});

test('sources updates reject duplicate normalized identities without writing', () => {
  for (const enabled of ['TRUE', 'FALSE']) {
    const { call, state } = adminFixture();
    const rows = [['sourceId', 'spreadsheetId', 'sheetName', 'enabled', 'schemaType'],
      ['allowed', 'synthetic-book', 'measurements', 'TRUE', 'legacy-label'],
      [' ALLOWED ', 'synthetic-book', 'private', enabled, 'pc-serial']];
    const revision = call({ action: 'getSheet', sheet: 'sources' }).revision;
    assert.equal(call({ sheet: 'sources', rows, expectedRevision: revision }).error, 'invalid_sources');
    assert.equal(state().written, undefined);
  }
});

test('sources and ACL updates reject missing or duplicate security headers without writing', () => {
  const examples = {
    sources: [['sourceId', 'spreadsheetId', 'sheetName', 'enabled', 'schemaType', 'headerRow', 'allowedSheetNames'],
      ['allowed', 'synthetic-book', 'measurements', 'TRUE', 'legacy-label', 2, '[]']],
    acl: [['email', 'sourceId'], ['viewer@example.test', '*']],
  };
  const required = { sources: ['sourceId', 'spreadsheetId', 'sheetName', 'enabled'],
    acl: ['email', 'sourceId'] };
  for (const [sheet, template] of Object.entries(examples)) {
    for (const field of template[0]) {
      for (const duplicate of [false, true]) {
        if (!duplicate && !required[sheet].includes(field)) continue;
        const { call, state } = adminFixture();
        const rows = template.map((row) => [...row]);
        const index = rows[0].indexOf(field);
        rows.forEach((row) => duplicate ? row.push(row[index]) : row.splice(index, 1));
        const revision = call({ action: 'getSheet', sheet }).revision;
        assert.equal(call({ sheet, rows, expectedRevision: revision }).error, 'invalid_' + sheet, sheet + ':' + field);
        assert.equal(state().written, undefined, sheet + ':' + field);
      }
    }
  }
});

test('sources and ACL updates retain reordered headers, blank rows and wildcard grants', () => {
  for (const [sheet, rows] of Object.entries({
    sources: [['enabled', 'sheetName', 'spreadsheetId', 'sourceId'],
      ['TRUE', 'measurements', 'synthetic-book', 'allowed'], ['', '', '', ''], ['', '', '', '']],
    acl: [['sourceId', 'email', 'permission'], ['*', 'viewer@example.test', 'read'], ['', '', ''], ['', '', '']],
  })) {
    const { call } = adminFixture();
    const revision = call({ action: 'getSheet', sheet }).revision;
    assert.equal(call({ sheet, rows, expectedRevision: revision }).ok, true, sheet);
  }
});

test('a distinct unique admin can repair duplicate users without removing the last admin', () => {
  const { call, setEmail, properties, registry } = adminFixture();
  setEmail('other@example.test');
  properties.ADMIN_ALLOWED_EMAILS = 'viewer@example.test,other@example.test';
  registry.users.splice(1, 0, ['viewer@example.test', 'viewer', 'FALSE']);
  const snapshot = call({ action: 'getSheet', sheet: 'users' });
  assert.equal(snapshot.ok, true);
  const rows = [['email', 'role', 'enabled'], ['viewer@example.test', 'viewer', 'FALSE'],
    ['other@example.test', 'admin', 'TRUE']];
  assert.equal(call({ sheet: 'users', rows, expectedRevision: snapshot.revision }).ok, true);
  assert.equal(call({ action: 'getSheet', sheet: 'users' }).ok, true);
  setEmail('viewer@example.test');
  assert.equal(call({ action: 'getSheet', sheet: 'users' }).ok, false);
});

test('admin lock contention does not write and a failed write releases the lock without clearing', () => {
  const busy = adminFixture();
  busy.services.LockService.getScriptLock = () => ({ tryLock: () => false });
  assert.equal(busy.call({ rows: [['key']] }).ok, false);
  assert.equal(busy.state().written, undefined);
  const failed = adminFixture();
  failed.target.getRange = () => ({ setValues: () => { throw new Error('synthetic write failure'); } });
  assert.equal(failed.call({ rows: [['key']] }).ok, false);
  assert.equal(failed.state().cleared, false);
  assert.equal(failed.state().released, true);
});

test('admin saves reject callers removed from the allowlist while waiting for the lock', () => {
  const { call, properties, services, state } = adminFixture();
  properties.ADMIN_ALLOWED_EMAILS = 'viewer@example.test,other@example.test';
  const getLock = services.LockService.getScriptLock;
  services.LockService.getScriptLock = () => {
    const lock = getLock();
    return { ...lock, tryLock: (...args) => {
      const acquired = lock.tryLock(...args);
      properties.ADMIN_ALLOWED_EMAILS = 'other@example.test';
      return acquired;
    } };
  };
  assert.equal(call({ rows: [['key', 'value'], ['synthetic', 'saved']] }).error, 'forbidden');
  assert.equal(state().written, undefined);
  assert.equal(state().cleared, false);
  assert.equal(state().released, true);
});

test('users saves require an admin in the latest allowlist after waiting for the lock', () => {
  const { call, properties, services, state } = adminFixture();
  properties.ADMIN_ALLOWED_EMAILS = 'viewer@example.test,other@example.test';
  const revision = call({ action: 'getSheet', sheet: 'users' }).revision;
  const getLock = services.LockService.getScriptLock;
  services.LockService.getScriptLock = () => {
    const lock = getLock();
    return { ...lock, tryLock: (...args) => {
      const acquired = lock.tryLock(...args);
      properties.ADMIN_ALLOWED_EMAILS = 'viewer@example.test';
      return acquired;
    } };
  };
  const rows = [['email', 'role', 'enabled'], ['viewer@example.test', 'viewer', 'TRUE'],
    ['other@example.test', 'admin', 'TRUE']];
  assert.equal(call({ sheet: 'users', rows, expectedRevision: revision }).error, 'admin_required');
  assert.equal(state().written, undefined);
  assert.equal(state().cleared, false);
  assert.equal(state().released, true);
});

test('standalone read and admin projects can explicitly open their registry', () => {
  for (const filename of ['read_proxy.gs', 'admin_api.gs']) {
    const fixture = filename === 'admin_api.gs' ? adminFixture() : proxyFixture();
    const registryBook = fixture.services.SpreadsheetApp.getActiveSpreadsheet();
    fixture.properties.REGISTRY_SPREADSHEET_ID = 'synthetic-registry';
    fixture.services.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('not bound'); };
    fixture.services.SpreadsheetApp.openById = (id) => {
      assert.equal(id, 'synthetic-registry');
      return registryBook;
    };
    assert.equal(fixture.call({ action: filename === 'admin_api.gs' ? 'getSheet' : 'registry' }).ok, true);
  }
});

for (const filename of ['read_proxy.gs', 'admin_api.gs']) {
  test(filename + ' rejects malformed ID tokens before contacting Google', () => {
    const fixture = filename === 'admin_api.gs' ? adminFixture() : proxyFixture();
    const originalFetch = fixture.services.UrlFetchApp.fetch;
    let fetches = 0;
    let responseCode = 200;
    fixture.services.UrlFetchApp.fetch = (...args) => {
      fetches++;
      return { ...originalFetch(...args), getResponseCode: () => responseCode };
    };
    const action = filename === 'admin_api.gs' ? 'getSheet' : 'registry';
    for (const token of [null, 42, true, {}, [], '', ' ', 'header.payload', 'header..signature',
      '.payload.signature', 'header.payload.', 'header.payload.signature.extra',
      'header.pay%20load.signature', 'header.pay\uFF41load.signature',
      'header.payload.signature\n', 'a'.repeat(8189) + '.b.c']) {
      assert.deepEqual(fixture.call({ action, idToken: token }), { ok: false, error: 'request denied' });
      assert.equal(fetches, 0);
    }
    const idToken = fixture.token();
    const boundaryToken = 'a'.repeat(8192 - idToken.length) + idToken;
    assert.equal(boundaryToken.length, 8192);
    assert.equal(fixture.call({ action, idToken: boundaryToken }).ok, true);
    assert.equal(fetches, 1);
    responseCode = 400;
    assert.deepEqual(fixture.call({ action, idToken }),
      { ok: false, error: 'request denied' });
    assert.equal(fetches, 2);
  });

  test(filename + ' bounds request size before authentication and accepts the exact limit', () => {
    const fixture = filename === 'admin_api.gs' ? adminFixture() : proxyFixture();
    const originalFetch = fixture.services.UrlFetchApp.fetch;
    let fetches = 0;
    fixture.services.UrlFetchApp.fetch = (...args) => { fetches++; return originalFetch(...args); };
    const limit = filename === 'admin_api.gs' ? 1000000 : 16384;
    const body = { idToken: fixture.token(),
      action: filename === 'admin_api.gs' ? 'getSheet' : 'registry', sheet: 'theme', padding: '' };
    body.padding = 'x'.repeat(limit - JSON.stringify(body).length);
    const boundary = JSON.stringify(body);
    assert.equal(boundary.length, limit);
    body.padding += 'x';
    assert.deepEqual(fixture.context.doPost({ postData: { contents: JSON.stringify(body) } }),
      { ok: false, error: 'request too large' });
    assert.equal(fetches, 0);
    assert.equal(fixture.context.doPost({ postData: { contents: boundary } }).ok, true);
    assert.equal(fetches, 1);
  });
}

function receiverFixture({
  filename = 'pc_serial_receiver.gs', failure, busy = false, onWrite, weatherLookup, properties = {}, header,
} = {}) {
  const fixture = proxyFixture();
  Object.assign(fixture.properties, { INGEST_TOKEN: 'synthetic-ingest' }, properties);
  const rows = header ? [header] : [];
  const events = [];
  let locked = false;
  let sheetExists = Boolean(header);
  let requestedSheet;
  let filterExists = false;
  let beforeWrite = onWrite;
  const critical = (operation, action) => {
    assert.equal(locked, true, operation + ' requires the lock');
    events.push(operation);
    if (operation === failure) throw new Error('synthetic storage failure');
    return action?.();
  };
  const sheet = {
    getLastRow: () => critical('lastRow', () => rows.length),
    getLastColumn: () => critical('lastColumn', () => rows[0]?.length || 0),
    appendRow: (row) => critical(rows.length === 0 ? 'header' : 'write', () => {
      if (rows.length > 0) {
        const callback = beforeWrite;
        beforeWrite = undefined;
        callback?.();
      }
      rows.push(Array.from(row));
    }),
    getFilter: () => critical('getFilter', () => filterExists
      ? { remove: () => critical('removeFilter', () => { filterExists = false; }) } : null),
    getRange: (row) => critical('range', () => ({
      setValues: (values) => critical('write', () => {
        const callback = beforeWrite;
        beforeWrite = undefined;
        callback?.();
        values.forEach((value, index) => { rows[row - 1 + index] = Array.from(value); });
      }),
      createFilter: () => critical('filter', () => { filterExists = true; }),
    })),
  };
  const context = loadScript(filename, {
    ...fixture.services,
    ...(weatherLookup ? { amedasLookup: weatherLookup } : {}),
    LockService: { getScriptLock: () => ({
      tryLock: (timeout) => {
        assert.equal(timeout, 10000);
        events.push('lock');
        if (busy || locked) return false;
        locked = true;
        return true;
      },
      releaseLock: () => critical('release', () => { locked = false; }),
    }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => critical('spreadsheet', () => ({
        getSheetByName: (name) => critical('findSheet', () => {
          requestedSheet = name;
          return sheetExists ? sheet : null;
        }),
        insertSheet: () => critical('createSheet', () => { sheetExists = true; return sheet; }),
      })),
      flush: () => critical('flush'),
    },
    Utilities: { formatDate: () => '2026-01-01 00:00:00' },
  });
  const call = (body = {}) => context.doPost({ postData: { contents: JSON.stringify({
    token: 'synthetic-ingest', serialNumber: 'synthetic-first', ...body,
  }) } });
  return { call, rows, events, isLocked: () => locked, sheetName: () => requestedSheet };
}

test('PC serial concurrent requests cannot overwrite a batch and can retry after release', () => {
  let competingResult;
  const fixture = receiverFixture({ onWrite: () => {
    competingResult = fixture.call({ serialNumber: 'synthetic-second' });
  } });
  assert.deepEqual(fixture.call({ rows: [{ serialNumber: 'synthetic-first' },
    { serialNumber: 'synthetic-third' }] }), { ok: true, written: 2 });
  assert.deepEqual(competingResult, { ok: false, error: 'busy' });
  assert.deepEqual(fixture.call({ serialNumber: 'synthetic-second' }), { ok: true, written: 1 });
  assert.deepEqual(fixture.rows.slice(1).map((row) => row[1]),
    ['synthetic-first', 'synthetic-third', 'synthetic-second']);
  assert.equal(fixture.events.filter((event) => event === 'createSheet').length, 1);
  assert.equal(fixture.events.filter((event) => event === 'header').length, 1);
  assert.equal(fixture.events.filter((event) => event === 'release').length, 2);
  assert.deepEqual(fixture.events.slice(-2), ['flush', 'release']);
  assert.equal(fixture.isLocked(), false);
});

test('PC serial lock contention never reads or changes the spreadsheet', () => {
  const fixture = receiverFixture({ busy: true });
  assert.deepEqual(fixture.call(), { ok: false, error: 'busy' });
  assert.deepEqual(fixture.events, ['lock']);
  assert.deepEqual(fixture.rows, []);
});

test('PC serial flushes and releases its lock even when storage or filtering fails', () => {
  for (const failure of ['spreadsheet', 'findSheet', 'createSheet', 'header', 'range', 'write', 'filter', 'flush']) {
    const fixture = receiverFixture({ failure });
    assert.deepEqual(fixture.call(), { ok: false, error: 'request_failed' }, failure);
    assert.equal(fixture.isLocked(), false, failure);
    assert.deepEqual(fixture.events.slice(-2), ['flush', 'release'], failure);
  }
});

test('PC serial rejects bad input and accepts empty batches without acquiring a lock', () => {
  const fixture = receiverFixture();
  for (const body of [{ token: 'wrong' }, { rows: [{ serialNumber: 'synthetic' }, {}] },
    { ts: 'invalid' }, { rows: Array.from({ length: 501 }, () => ({ serialNumber: 'synthetic' })) }]) {
    assert.equal(fixture.call(body).ok, false);
  }
  assert.deepEqual(fixture.call({ rows: [] }), { ok: true, written: 0 });
  assert.deepEqual(fixture.events, []);
  assert.deepEqual(fixture.rows, []);
});

const loggerReceivers = ['wireless_logger_receiver.gs', 'weather_logger_receiver.gs'];
for (const filename of loggerReceivers) {
  test(filename + ' serializes sheet creation, appends and filter replacement', () => {
    let competingResult;
    const fixture = receiverFixture({ filename, onWrite: () => {
      competingResult = fixture.call({ serialNumber: 'synthetic-second' });
    } });
    assert.deepEqual(fixture.call(), { ok: true });
    assert.deepEqual(competingResult, { ok: false, error: 'busy' });
    assert.deepEqual(fixture.call({ serialNumber: 'synthetic-second' }), { ok: true });
    const serialColumn = filename === 'weather_logger_receiver.gs' ? 13 : 1;
    assert.equal(fixture.rows[0][serialColumn + 1], 'Date from logger');
    assert.deepEqual(fixture.rows.slice(1).map((row) => row[serialColumn]),
      ['synthetic-first', 'synthetic-second']);
    for (const operation of ['createSheet', 'header', 'removeFilter']) {
      assert.equal(fixture.events.filter((event) => event === operation).length, 1, operation);
    }
    assert.equal(fixture.events.filter((event) => event === 'release').length, 2);
    assert.deepEqual(fixture.events.slice(-2), ['flush', 'release']);
    assert.equal(fixture.isLocked(), false);
    assert.equal(fixture.sheetName(), 'soil_sensor');
  });

  test(filename + ' preserves an existing target and header after configuration migration', () => {
    const properties = { LEGACY_TARGET_SHEET: 'history' };
    const blocked = receiverFixture({ filename, properties });
    assert.deepEqual(blocked.call(), { ok: false, error: 'target_sheet_migration_required' });
    assert.deepEqual(blocked.events, []);
    assert.deepEqual(blocked.rows, []);

    const originalHeader = ['Date', 'Existing logger header'];
    const migrated = receiverFixture({ filename, properties: { ...properties, TARGET_SHEET: 'history' }, header: originalHeader });
    assert.deepEqual(migrated.call({ deviceTs: '2026-01-01 01:23:00' }), { ok: true });
    assert.equal(migrated.sheetName(), 'history');
    assert.deepEqual(migrated.rows[0], originalHeader);
    assert.equal(migrated.rows.length, 2);
    assert.equal(migrated.rows[1][filename === 'weather_logger_receiver.gs' ? 14 : 2], '2026-01-01 01:23:00');
    assert(!migrated.events.includes('createSheet'));
    assert(!migrated.events.includes('header'));
  });

  test(filename + ' leaves storage untouched when its lock is busy', () => {
    const fixture = receiverFixture({ filename, busy: true });
    assert.deepEqual(fixture.call(), { ok: false, error: 'busy' });
    assert.deepEqual(fixture.events, ['lock']);
    assert.deepEqual(fixture.rows, []);
  });

  test(filename + ' flushes and releases its lock after storage failures', () => {
    for (const failure of ['spreadsheet', 'findSheet', 'createSheet', 'lastRow', 'header',
      'write', 'lastColumn', 'range', 'getFilter', 'filter', 'flush']) {
      const fixture = receiverFixture({ filename, failure });
      assert.deepEqual(fixture.call(), { ok: false, error: 'request_failed' }, failure);
      assert.deepEqual(fixture.events.slice(-2), ['flush', 'release'], failure);
      assert.equal(fixture.isLocked(), false, failure);
    }
    const removalFailure = receiverFixture({ filename, failure: 'removeFilter' });
    assert.deepEqual(removalFailure.call(), { ok: true });
    assert.deepEqual(removalFailure.call(), { ok: false, error: 'request_failed' });
    assert.deepEqual(removalFailure.events.slice(-2), ['flush', 'release']);
    assert.equal(removalFailure.isLocked(), false);
  });

  test(filename + ' validates tokens and input before acquiring a lock', () => {
    const fixture = receiverFixture({ filename });
    for (const body of [{ token: 'wrong' }, { serialNumber: '' }, { ts: 'invalid' }]) {
      assert.equal(fixture.call(body).ok, false);
    }
    assert.deepEqual(fixture.events, []);
    assert.deepEqual(fixture.rows, []);
  });
}

test('weather logger lookup stays outside the lock and remains best effort', () => {
  for (const failLookup of [false, true]) {
    let calls = 0;
    const fixture = receiverFixture({ filename: 'weather_logger_receiver.gs', weatherLookup: () => {
      calls++;
      assert.equal(fixture.isLocked(), false);
      if (failLookup) throw new Error('synthetic weather failure');
      return { airTemp: 12.5, precip: 1, sunshine: 0.5 };
    } });
    assert.deepEqual(fixture.call({ latitude: 0, longitude: 0 }), { ok: true });
    assert.equal(calls, 1);
    assert.deepEqual(fixture.rows[1].slice(-3), failLookup ? ['', '', ''] : [12.5, 1, 0.5]);
    assert.equal(fixture.rows[1][13], 'synthetic-first');
  }
});

for (const filename of [...loggerReceivers, 'pc_serial_receiver.gs']) {
  test(filename + ' rejects missing tokens and writes strings literally', () => {
    const fixture = proxyFixture();
    fixture.properties.INGEST_TOKEN = 'synthetic-ingest';
    let written;
    const sheet = {
      getLastRow: () => 1, getLastColumn: () => 31, getFilter: () => null,
      appendRow: (row) => { written = row; },
      getRange: () => ({ setValues: (rows) => { written = rows[0]; }, createFilter: () => {} }),
    };
    const context = loadScript(filename, {
      ...fixture.services,
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
      SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ({ getSheetByName: () => sheet }) },
      Utilities: { formatDate: () => '2026-01-01 00:00:00' },
    });
    const call = (body) => context.doPost({ postData: { contents: JSON.stringify(body) } });
    assert.deepEqual(call({ serialNumber: 'synthetic' }), { ok: false, error: 'unauthorized' });
    assert.deepEqual(call({ token: 'synthetic-ingest' }), { ok: false, error: 'missing field: serialNumber' });
    assert.deepEqual(call({ token: 'synthetic-ingest', serialNumber: 'synthetic', ts: 'invalid' }),
      { ok: false, error: 'invalid ts' });
    assert.equal(written, undefined);
    assert.deepEqual(call({ token: 'synthetic-ingest', serialNumber: '=1+1', deviceTs: '=1+1',
      battery_v: 'Infinity', temperature_c: -5 }), filename === 'pc_serial_receiver.gs'
      ? { ok: true, written: 1 } : { ok: true });
    assert(written.includes("'=1+1"));
    assert(!written.includes('=1+1'));
    assert(written.includes(-5));
    assert(!written.includes(Infinity));
  });

  test(filename + ' hides internal configuration and spreadsheet failures', () => {
    for (const stage of ['properties', 'spreadsheet']) {
      const fixture = proxyFixture();
      fixture.properties.INGEST_TOKEN = 'synthetic-ingest';
      const fail = () => { throw new Error('synthetic-private-configuration-and-book'); };
      const context = loadScript(filename, {
        ...fixture.services,
        ...(stage === 'properties' ? { PropertiesService: { getScriptProperties: fail } } : {}),
        LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
        SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: fail },
        Utilities: { formatDate: () => '2026-01-01 00:00:00' },
      });
      const result = context.doPost({ postData: { contents: JSON.stringify({
        token: 'synthetic-ingest', serialNumber: 'synthetic-device', temperature_c: 20,
      }) } });
      assert.deepEqual(result, { ok: false, error: 'request_failed' }, stage);
    }
  });

  test(filename + ' never echoes malformed request content', () => {
    const fixture = proxyFixture();
    fixture.properties.INGEST_TOKEN = 'synthetic-ingest';
    const context = loadScript(filename, fixture.services);
    for (const contents of ['{"token":"synthetic-sensitive-token","broken":}', 'null']) {
      const result = context.doPost({ postData: { contents } });
      assert.deepEqual(result, { ok: false, error: 'request_failed' });
    }
  });
}
