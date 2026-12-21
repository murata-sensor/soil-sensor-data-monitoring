/**
 * Personal battery and soil alerts. Deploy with read_proxy.gs and install a
 * time-driven trigger for processBatteryNotifications in the same project.
 */
const BATTERY_SUBSCRIPTION_PREFIX = 'battery-subscription:';
const BATTERY_SOURCE_RULE_PREFIX = 'battery-source-rule:';
const BATTERY_SOURCE_STATE_PREFIX = 'battery-source-state:';
const BATTERY_PUSH_PREFIX = 'battery-push:';
const BATTERY_MAX_BROWSERS = 10;
const BATTERY_TEST_INTERVAL_MS = 60 * 1000;
const SOIL_NOTIFICATION_CONDITIONS = [
  'vwc-low', 'vwc-high', 'ec-low', 'ec-high',
  'vwc-coco-low', 'vwc-coco-high', 'vwc-rock-low', 'vwc-rock-high',
  'ec-pore-low', 'ec-pore-high', 'ec-pore-coco-low', 'ec-pore-coco-high',
  'temperature-low', 'temperature-high',
];

function _notificationPrefixes(scope, condition) {
  const suffix = condition ? 'soil:' + condition + ':' + scope : scope;
  return {
    prefix: BATTERY_SUBSCRIPTION_PREFIX + suffix,
    sourceKey: BATTERY_SOURCE_RULE_PREFIX + suffix,
    statePrefix: BATTERY_SOURCE_STATE_PREFIX + suffix,
  };
}

function _notificationOutside(value, threshold, condition) {
  return condition?.endsWith('-high') ? value > threshold : value < threshold;
}

function _notificationMetric(condition) {
  return condition ? condition.replace(/-(?:low|high)$/, '') : 'battery';
}

function _notificationUnit(metric) {
  if (metric === 'vwc' || metric.startsWith('vwc-')) return '%';
  if (metric === 'ec' || metric.startsWith('ec-')) return 'dS/m';
  return metric === 'temperature' ? '°C' : undefined;
}

function _batteryScope(email, sourceId) {
  return encodeURIComponent(email) + ':' + encodeURIComponent(_proxyNormalizeSourceId(sourceId)) + ':';
}

function _batteryPushProject(properties) {
  const project = (properties.getProperty('BATTERY_PUSH_PROJECT_ID') || '').trim();
  if (project && !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) {
    throw new Error('Invalid BATTERY_PUSH_PROJECT_ID');
  }
  return project;
}

function _batteryTimestamp(value, tz) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string') return NaN;
  const text = value.trim().replace(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?=[ T]|$)/,
    (_, y, m, d) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'));
  const local = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(text);
  if (!local) return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? Date.parse(text.replace(' ', 'T')) : NaN;
  const time = (local[2] || '00:00') + ':' + (local[3] || '00') + '.' + (local[4] || '').padEnd(3, '0');
  if (tz === 'Asia/Tokyo') return Date.parse(local[1] + 'T' + time + '+09:00');
  return Utilities.parseDate(local[1] + ' ' + time, tz, 'yyyy-MM-dd HH:mm:ss.SSS').getTime();
}

function _batteryColumns(schema, headers) {
  const col = (...names) => names.map((name) => headers.indexOf(name)).find((index) => index >= 0) ?? -1;
  const serial = { date: col('Date'), device: col('SerialNumber') };
  switch (schema) {
    case 'm5stack':
    case 'pc-serial':
      return { ...serial, battery: col('Battery(V)'), unit: 'V', divisor: 1, suggestedThreshold: null };
    case 'mechatrax': {
      const percent = col('Battery\u6b8b\u91cf(%)', 'Battery_percentage(%)');
      return percent >= 0 || !headers.length
        ? { ...serial, battery: percent, unit: '%', divisor: 1, suggestedThreshold: 20 }
        : { ...serial, battery: col('Battery_voltage(mV)'), unit: 'V', divisor: 1000, suggestedThreshold: null };
    }
    case 'remote-ftp':
      return { date: col('date'), device: col('addr'), battery: col('battery2', 'battery2[V]'),
        unit: 'V', divisor: 1, suggestedThreshold: 2.5 };
    default:
      throw new Error('Unsupported battery schema');
  }
}

function _batteryValue(cell, columns) {
  const raw = typeof cell === 'number' || (typeof cell === 'string' && cell.trim()) ? Number(cell) : NaN;
  const value = raw / columns.divisor;
  return Number.isFinite(value) && (columns.allowNegative || value >= 0)
    && (columns.unit !== '%' || value <= 100) ? value : null;
}

function _batteryReadings(src) {
  const sheet = SpreadsheetApp.openById(src.spreadsheetId).getSheetByName(String(src.sheetName).trim());
  if (!sheet) throw new Error('Battery source sheet not found');
  const headerRow = Number(src.headerRow || 1);
  if (!Number.isSafeInteger(headerRow) || headerRow < 1) throw new Error('Invalid battery source header row');
  const last = sheet.getLastRow();
  const headers = last < headerRow ? [] : sheet.getRange(headerRow, 1, 1, sheet.getLastColumn())
    .getValues()[0].map(_proxyHeaderName);
  const battery = _batteryColumns(src.schemaType, headers);
  const ftp = src.schemaType === 'remote-ftp';
  const metrics = {
    battery: { index: battery.battery, unit: battery.unit, divisor: battery.divisor,
      suggestedThreshold: battery.suggestedThreshold },
    vwc: { names: ftp ? ['vwc', 'vwc[%]'] : ['VWC(%)'], unit: '%', divisor: 1 },
    ec: { names: ftp ? ['bulk_ec', 'bulk_ec[dS/m]'] : ['EC bulk(dS/m)'], unit: 'dS/m', divisor: 1 },
    'vwc-coco': { names: ftp ? ['vwc_coco', 'vwc_coco[%]'] : ['VWC Coconut Peat(%)', 'VWC_coco(%)'],
      unit: '%', divisor: 1 },
    'vwc-rock': { names: ftp ? ['vwc_rock', 'vwc_rock[%]'] : ['VWC Rock Wool(%)', 'VWC_rock(%)'],
      unit: '%', divisor: 1 },
    'ec-pore': { names: ftp ? ['pore_ec', 'pore_ec[dS/m]'] : ['EC pore(dS/m)', 'EC_pore(dS/m)'],
      unit: 'dS/m', divisor: 1 },
    'ec-pore-coco': { names: ftp ? ['pore_ec_coco', 'pore_ec_coco[dS/m]'] : ['EC pore Coco(dS/m)', 'EC_porecoco(dS/m)'],
      unit: 'dS/m', divisor: 1 },
    temperature: { names: ftp ? ['soil_temp', 'soil_temp[℃]'] : ['Temperature(degC)'],
      unit: '°C', divisor: 1, allowNegative: true },
  };
  for (const [metric, columns] of Object.entries(metrics)) {
    if (metric === 'battery') continue;
    columns.index = headers.findIndex((name) => columns.names.includes(name));
    columns.suggestedThreshold = null;
  }
  for (const [metric, columns] of Object.entries(metrics)) {
    columns.devices = new Map();
    columns.available = columns.index >= 0 || (metric === 'battery' && !headers.length);
  }
  if (headers.length) {
    const active = Object.values(metrics).filter((columns) => columns.available);
    const indices = [battery.date, battery.device, ...active.map((columns) => columns.index)];
    const first = Math.min(...indices);
    if (first < 0) throw new Error('Notification timestamp or device column not found');
    const tz = String(src.tz || 'Asia/Tokyo').trim();
    const rows = last === headerRow ? [] : sheet
      .getRange(headerRow + 1, first + 1, last - headerRow, Math.max(...indices) - first + 1).getValues();
    const latest = new Map();
    for (const row of rows) {
      const deviceId = String(row[battery.device - first] ?? '').trim();
      if (!deviceId) continue;
      const time = _batteryTimestamp(row[battery.date - first], tz);
      if (!Number.isFinite(time) || time < (latest.get(deviceId)?.time ?? -Infinity)) continue;
      latest.set(deviceId, { time, row });
    }
    for (const [deviceId, { time, row }] of latest) {
      for (const columns of Object.values(metrics)) {
        columns.devices.set(deviceId, { time, value: columns.available ? _batteryValue(row[columns.index - first], columns) : null });
      }
    }
  }
  return metrics;
}

function _batteryPublicDelivery(state) {
  return { lastSentAt: state.lastPushAt ?? null, failed: state.pushFailed === true };
}

function _batteryPublicSubscription(subscription) {
  return subscription ? {
    unit: subscription.unit, threshold: subscription.threshold, ..._batteryPublicDelivery(subscription),
  } : null;
}

function _batteryInheritedState(raw, rule) {
  if (!raw || !rule) return null;
  const state = JSON.parse(raw);
  return state.ruleId === rule.ruleId ? state : null;
}

function _batterySavedSettings(entries, prefix) {
  const saved = new Map();
  for (const key of Object.keys(entries)) {
    if (key.startsWith(prefix)) {
      const subscription = JSON.parse(entries[key]);
      saved.set(subscription.deviceId, subscription);
    }
  }
  return saved;
}

function _handleBatteryNotification(ss, email, src, body) {
  const properties = PropertiesService.getScriptProperties();
  const scope = _batteryScope(email, src.sourceId);
  const { condition } = body;
  if (condition !== undefined && !SOIL_NOTIFICATION_CONDITIONS.includes(condition)) {
    return { ok: false, error: 'notification_invalid_condition' };
  }
  const { prefix, sourceKey, statePrefix } = _notificationPrefixes(scope, condition);

  if (body.action === 'batteryWarnings') {
    const entries = properties.getProperties();
    const warnings = [];
    let metrics;
    for (const ruleCondition of [undefined, ...SOIL_NOTIFICATION_CONDITIONS]) {
      const keys = _notificationPrefixes(scope, ruleCondition);
      const saved = _batterySavedSettings(entries, keys.prefix);
      const defaultRule = entries[keys.sourceKey] ? JSON.parse(entries[keys.sourceKey]) : null;
      if (!saved.size && !defaultRule) continue;
      if (!metrics) metrics = _batteryReadings(src);
      const readings = metrics[_notificationMetric(ruleCondition)];
      for (const [deviceId, reading] of readings.devices) {
        const setting = saved.get(deviceId) ?? defaultRule;
        if (reading.value !== null && setting?.unit === readings.unit
            && _notificationOutside(reading.value, setting.threshold, ruleCondition)) {
          warnings.push({ deviceId, value: reading.value, unit: setting.unit, threshold: setting.threshold,
            ...(ruleCondition ? { condition: ruleCondition } : {}),
            measuredAt: new Date(reading.time).toISOString() });
        }
      }
    }
    return { ok: true, warnings };
  }

  if (body.action === 'batteryNotifications') {
    const entries = properties.getProperties();
    const saved = _batterySavedSettings(entries, prefix);
    const defaultRule = entries[sourceKey] ? JSON.parse(entries[sourceKey]) : null;
    const metrics = _batteryReadings(src);
    const readings = metrics[_notificationMetric(condition)];
    const ids = [...new Set([...readings.devices.keys(), ...saved.keys()])].sort();
    return {
      ok: true, unit: readings.unit, suggestedThreshold: readings.suggestedThreshold,
      available: readings.available,
      conditions: SOIL_NOTIFICATION_CONDITIONS.filter((item) => {
        const keys = _notificationPrefixes(scope, item);
        return metrics[_notificationMetric(item)].available || Boolean(entries[keys.sourceKey])
          || Object.keys(entries).some((entry) => entry.startsWith(keys.prefix));
      }),
      defaultRule: defaultRule ? { unit: defaultRule.unit, threshold: defaultRule.threshold } : null,
      pushAvailable: Boolean(_batteryPushProject(properties)),
      devices: ids.map((deviceId) => {
        const reading = readings.devices.get(deviceId);
        const subscription = _batteryPublicSubscription(saved.get(deviceId));
        const state = subscription ? null : _batteryInheritedState(entries[statePrefix + encodeURIComponent(deviceId)], defaultRule);
        return {
          deviceId, value: reading?.value ?? null,
          measuredAt: reading ? new Date(reading.time).toISOString() : null,
          subscription, ...(state ? { inheritedDelivery: _batteryPublicDelivery(state) } : {}),
        };
      }),
    };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'notification_busy' };
  try {
    const sourceRows = _proxySheetAsObjects(ss, PROXY_SOURCES_SHEET);
    if (!_proxyAuthorize(ss, email, src.sourceId, sourceRows)) return { ok: false, error: 'forbidden' };
    if (body.action !== 'saveBatteryNotification') return _handleBatteryPush(properties, email, body);

    const { deviceId, threshold, unit } = body;
    const allDevices = deviceId === null;
    if (!allDevices && (typeof deviceId !== 'string' || !deviceId || deviceId.length > 200)) {
      return { ok: false, error: 'notification_unknown_device' };
    }
    const suffix = allDevices ? '' : encodeURIComponent(deviceId);
    const key = allDevices ? sourceKey : prefix + suffix;
    if (threshold === null) {
      properties.deleteProperty(key);
      if (allDevices) {
        for (const entry of Object.keys(properties.getProperties())) {
          if (entry.startsWith(statePrefix)) properties.deleteProperty(entry);
        }
      }
      return { ok: true, subscription: null };
    }
    const metric = _notificationMetric(condition);
    const expectedUnit = condition ? _notificationUnit(metric) : null;
    if (condition && unit !== expectedUnit) return { ok: false, error: 'notification_unit_changed' };
    if (typeof threshold !== 'number' || !Number.isFinite(threshold)
        || (condition ? (metric !== 'temperature' && threshold < 0) : threshold <= 0)
        || (!condition && !['V', '%'].includes(unit))
        || (unit === '%' && threshold > 100)) {
      return { ok: false, error: 'notification_invalid_threshold' };
    }
    const currentSource = _proxyFindSource(ss, src.sourceId, sourceRows);
    const readings = _batteryReadings(currentSource)[_notificationMetric(condition)];
    if (!readings.available) return { ok: false, error: 'notification_metric_unavailable' };
    if (unit !== readings.unit) return { ok: false, error: 'notification_unit_changed' };
    if (!allDevices && !readings.devices.has(deviceId)) return { ok: false, error: 'notification_unknown_device' };
    const raw = properties.getProperty(key);
    const previous = raw ? JSON.parse(raw) : null;
    if (previous?.threshold === threshold && previous.unit === unit) {
      return { ok: true, subscription: _batteryPublicSubscription(previous) };
    }
    const subscription = {
      email, sourceId: _proxyNormalizeSourceId(src.sourceId), deviceId, threshold, unit,
      ...(condition ? { condition } : {}),
      ...(allDevices ? { ruleId: Utilities.getUuid() } : {}),
    };
    properties.setProperty(key, JSON.stringify(subscription));
    if (!allDevices) properties.deleteProperty(statePrefix + suffix);
    return { ok: true, subscription: _batteryPublicSubscription(subscription) };
  } finally {
    lock.releaseLock();
  }
}

function _handleBatteryPush(properties, email, body) {
  const { browserId, installationId } = body;
  if (typeof browserId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(browserId)) {
    return { ok: false, error: 'notification_invalid_browser' };
  }
  const prefix = BATTERY_PUSH_PREFIX + encodeURIComponent(email) + ':';
  const key = prefix + browserId;
  if (body.action === 'unregisterBatteryPush') {
    properties.deleteProperty(key);
    return { ok: true, enabled: false };
  }
  const project = _batteryPushProject(properties);
  if (!project) return { ok: false, error: 'notification_unavailable' };
  if (body.action === 'registerBatteryPush') {
    if (typeof installationId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(installationId)) {
      return { ok: false, error: 'notification_invalid_browser' };
    }
    const entries = properties.getProperties();
    const duplicates = Object.keys(entries).filter((entry) => entry !== key && entry.startsWith(prefix)
      && JSON.parse(entries[entry]).installationId === installationId);
    const count = Object.keys(entries).filter((entry) => entry !== key && entry.startsWith(prefix)
      && !duplicates.includes(entry)).length;
    if (count >= BATTERY_MAX_BROWSERS) return { ok: false, error: 'notification_browser_limit' };
    const previous = entries[key] ? JSON.parse(entries[key]) : null;
    properties.setProperty(key, JSON.stringify({
      email, browserId, installationId,
      deliveryId: previous?.installationId === installationId ? previous.deliveryId : Utilities.getUuid(),
    }));
    for (const duplicate of duplicates) properties.deleteProperty(duplicate);
    return { ok: true, enabled: true };
  }
  const saved = properties.getProperty(key);
  if (!saved) return { ok: false, error: 'notification_invalid_browser' };
  const testKey = 'battery-push-test:' + encodeURIComponent(email);
  const now = Date.now();
  if (now - Number(properties.getProperty(testKey) || 0) < BATTERY_TEST_INTERVAL_MS) {
    return { ok: false, error: 'notification_test_limit' };
  }
  if (!_sendBatteryPush(project, JSON.parse(saved), 'test')) {
    properties.deleteProperty(key);
    return { ok: false, error: 'notification_registration_expired' };
  }
  properties.setProperty(testKey, String(now));
  return { ok: true, sent: true };
}

function processBatteryNotifications() {
  const properties = PropertiesService.getScriptProperties();
  const project = _batteryPushProject(properties);
  if (!project) throw new Error('BATTERY_PUSH_PROJECT_ID is not configured');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Battery notification job is busy');
  try {
    const entries = properties.getProperties();
    const keys = Object.keys(entries).filter((key) =>
      key.startsWith(BATTERY_SUBSCRIPTION_PREFIX) || key.startsWith(BATTERY_SOURCE_RULE_PREFIX));
    if (!keys.length) return;
    const browsersByEmail = new Map();
    for (const key of Object.keys(entries)) {
      if (!key.startsWith(BATTERY_PUSH_PREFIX)) continue;
      const browser = JSON.parse(entries[key]);
      if (!browsersByEmail.has(browser.email)) browsersByEmail.set(browser.email, new Map());
      browsersByEmail.get(browser.email).set(browser.deliveryId, { ...browser, key });
    }
    const ss = _proxyRegistrySpreadsheet();
    const sources = _proxySheetAsObjects(ss, PROXY_SOURCES_SHEET);
    const readingsBySource = new Map();
    let failed = 0;
    for (const key of keys) {
      try {
        const sub = JSON.parse(entries[key]);
        const browsers = browsersByEmail.get(sub.email);
        if (!browsers?.size) continue;
        const src = _proxyFindSource(ss, sub.sourceId, sources);
        if (!src || !_proxyAuthorize(ss, sub.email, sub.sourceId, sources)) continue;
        if (!readingsBySource.has(sub.sourceId)) readingsBySource.set(sub.sourceId, _batteryReadings(src));
        const { unit, devices, available } = readingsBySource.get(sub.sourceId)[_notificationMetric(sub.condition)];
        if (!available) continue;
        if (unit !== sub.unit) continue;
        if (!key.startsWith(BATTERY_SOURCE_RULE_PREFIX)) {
          failed += _processBatteryReading(properties, project, browsers, devices.get(sub.deviceId), sub, key, sub);
          continue;
        }
        const scope = _batteryScope(sub.email, sub.sourceId);
        const { prefix, statePrefix } = _notificationPrefixes(scope, sub.condition);
        for (const [deviceId, reading] of devices) {
          try {
            const suffix = encodeURIComponent(deviceId);
            if (Object.prototype.hasOwnProperty.call(entries, prefix + suffix)) continue;
            const stateKey = statePrefix + suffix;
            const state = _batteryInheritedState(entries[stateKey], sub) ?? { ruleId: sub.ruleId };
            failed += _processBatteryReading(properties, project, browsers, reading, sub, stateKey, state);
          } catch {
            console.error('Could not process an inherited battery notification');
            failed += 1;
          }
        }
      } catch {
        console.error('Could not process a battery notification subscription');
        failed += 1;
      }
    }
    if (failed) throw new Error('Battery notification failures: ' + failed);
  } finally {
    lock.releaseLock();
  }
}

function _processBatteryReading(properties, project, browsers, reading, rule, key, state) {
  if (!reading || reading.value === null) return 0;
  const measuredAt = new Date(reading.time).toISOString();
  if (state.lastPushMeasurementAt && measuredAt < state.lastPushMeasurementAt) return 0;
  const outside = _notificationOutside(reading.value, rule.threshold, rule.condition);
  const kind = rule.condition
    ? (outside ? rule.condition : rule.condition + '-recovered')
    : (outside ? 'low' : 'recovered');
  const previouslyDelivered = state.pushedLowTo || [];
  const delivered = new Set(previouslyDelivered.filter((id) => browsers.has(id)));
  let failures = 0;
  let sent = false;
  for (const [id, browser] of browsers) {
    if (delivered.has(id) === outside) continue;
    try {
      if (!_sendBatteryPush(project, browser, kind)) {
        properties.deleteProperty(browser.key);
        browsers.delete(id);
        delivered.delete(id);
        continue;
      }
      if (outside) delivered.add(id);
      else delivered.delete(id);
      sent = true;
    } catch {
      console.error('Battery Web Push delivery failed');
      failures += 1;
    }
  }
  const pushFailed = failures > 0;
  if (sent || pushFailed !== (state.pushFailed === true) || delivered.size !== previouslyDelivered.length) {
    const last = sent ? { lastPushAt: new Date().toISOString(), lastPushMeasurementAt: measuredAt } : {};
    properties.setProperty(key, JSON.stringify({ ...state, ...last, pushedLowTo: [...delivered], pushFailed }));
  }
  return failures;
}

function _sendBatteryPush(project, browser, kind) {
  const result = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + project + '/messages:send', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ message: {
      fid: browser.installationId, data: { browserId: browser.browserId, kind },
      webpush: { headers: { TTL: '3600', Urgency: 'high' } },
    } }),
    muteHttpExceptions: true,
  });
  const status = result.getResponseCode();
  if (status >= 200 && status < 300) return true;
  if (status === 404 && JSON.parse(result.getContentText()).error?.details?.some((detail) =>
    detail.errorCode === 'UNREGISTERED')) return false;
  console.error('FCM HTTP v1 delivery failed (' + status + ')');
  throw new Error('Battery push delivery failed');
}
