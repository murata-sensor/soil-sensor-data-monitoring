/**
 * Read-proxy WebApp (SPEC §6).
 *
 * Deploy in a dedicated GAS project, separate from admin_api.gs.
 * For standalone projects, set REGISTRY_SPREADSHEET_ID in Script Properties.
 * The frontend POSTs
 *   { idToken, sourceId }
 * and the proxy:
 *   1. Verifies the caller's Firebase ID token (and ADMIN_ALLOWED_EMAILS-style ACL,
 *      but checked against the registry `acl` sheet).
 *   2. Looks up the source row from the registry `sources` sheet.
 *   3. Reads the target spreadsheet with the GAS owner's permissions.
 *   4. Returns only allowed tabs and display columns for normalization.
 */

const PROXY_SOURCES_SHEET = 'sources';
const PROXY_ACL_SHEET = 'acl';
const PROXY_USERS_SHEET = 'users';

function _proxyNormalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function _proxyNormalizeSourceId(value) {
  return String(value || '').trim().toLowerCase();
}

function _proxyEnabled(value) {
  return /^(true|1|yes|y)$/i.test(String(value === undefined ? '' : value).trim());
}

function _proxyRegistrySpreadsheet() {
  const id = PropertiesService.getScriptProperties().getProperty('REGISTRY_SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function _proxyAllowedSheets(src) {
  const names = [String(src.sheetName || '').trim(), 'events'];
  // Keep the tabs granted to existing archives until they are explicitly listed.
  if (src.schemaType === 'remote-ftp') names.push('sensor_raw', 'sensor_9am');
  if (src.allowedSheetNames) {
    const extra = JSON.parse(src.allowedSheetNames);
    if (!Array.isArray(extra) || extra.some((name) => typeof name !== 'string' || !name.trim())) {
      throw new Error('invalid allowedSheetNames');
    }
    names.push.apply(names, extra.map((name) => name.trim()));
  }
  return Array.from(new Set(names.filter(Boolean)));
}

function _proxyHeaderName(value) {
  return String(value).trim().replace(/\uFF08/g, '(').replace(/\uFF09/g, ')');
}

const PROXY_MEASUREMENT_HEADERS = {
  ts: ['Date', 'date'],
  deviceId: ['SerialNumber', 'addr'],
  sensorNumber: ['number'],
  temperature_c: ['Temperature(degC)', 'soil_temp[\u2103]', 'soil_temp'],
  vwc_pct: ['VWC(%)', 'vwc[%]', 'vwc'],
  vwc_coco_pct: ['VWC Coconut Peat(%)', 'VWC coco(%)', 'VWC_coco(%)', 'vwc_coco[%]', 'vwc_coco'],
  vwc_rock_pct: ['VWC Rock Wool(%)', 'VWC rock(%)', 'VWC_rock(%)', 'vwc_rock[%]', 'vwc_rock'],
  ec_bulk_dsm: ['EC bulk(dS/m)', 'bulk_ec[dS/m]', 'bulk_ec'],
  ec_pore_dsm: ['EC pore(dS/m)', 'EC_pore(dS/m)', 'pore_ec[dS/m]', 'pore_ec'],
  ec_pore_coco_dsm: ['EC pore Coco(dS/m)', 'EC pore coco(dS/m)', 'EC_porecoco(dS/m)',
    'pore_ec_coco[dS/m]', 'pore_ec_coco'],
  battery_v: ['Battery(V)', 'Battery_voltage(mV)', 'battery2[V]', 'battery2', 'battery1[V]', 'battery1'],
  battery_pct: ['Battery\u6b8b\u91cf(%)', 'Battery_percentage(%)'],
  error_flag: ['Error flag', 'Error'],
  rssi_dbm: ['WiFi RSSI(dBm)', 'WiFi RSI(dBm)'],
  air_temp_c: ['\u5916\u6c17\u6e29', 'air_temp[\u2103]', 'air_tmp[\u2103]', 'air_temp', 'air_tmp'],
  precip_1h_mm: ['1h\u306e\u964d\u6c34\u91cf', 'precip_1h[mm]', 'precip_1h'],
  sunshine_1h_h: ['1h\u306e\u65e5\u7167\u6642\u9593', 'sunshine_1h[h]', 'sunshine_1h'],
};

function _proxyMeasurementColumns(header) {
  const headers = header.map(_proxyHeaderName);
  const indexes = new Map(headers.map((name, index) => [name, index]));
  return Object.fromEntries(Object.entries(PROXY_MEASUREMENT_HEADERS).flatMap(([field, aliases]) => {
    const name = [field, ...aliases].find((candidate) => indexes.has(candidate));
    return name === undefined ? [] : [[field, {
      name, index: indexes.get(name), divisor: name === 'Battery_voltage(mV)' ? 1000 : 1,
    }]];
  }));
}

function _proxyDisplayValues(values, columns, normalized) {
  const fields = Object.entries(columns).sort(([, a], [, b]) => a.index - b.index);
  if (!fields.length) return [];
  const rows = normalized ? values.slice(1) : values;
  const display = rows.map((row) => fields.map(([, { index, divisor }]) => {
    const cell = String(row[index] ?? '');
    if (!normalized || divisor === 1 || !cell.trim()) return cell;
    const number = Number(cell);
    return Number.isFinite(number) ? String(number / divisor) : '';
  }));
  return normalized ? [fields.map(([field]) => field), ...display] : display;
}

function doPost(e) {
  try {
    const contents = (e && e.postData && e.postData.contents) || '{}';
    if (contents.length > 16384) return _proxyJson({ ok: false, error: 'request too large' });
    const body = JSON.parse(contents);
    const email = _firebaseVerifyIdToken(body.idToken);

    // Registry read action: return registry sheets for the authenticated user.
    if (body.action === 'registry') {
      return _handleRegistryRead(email);
    }

    // Default: source data read.
    const sourceId = String(body.sourceId || '').trim();
    if (!sourceId) return _proxyJson({ ok: false, error: 'missing sourceId' });

    const ss = _proxyRegistrySpreadsheet();
    const sourceRows = _proxySheetAsObjects(ss, PROXY_SOURCES_SHEET);
    if (!_proxyAuthorize(ss, email, sourceId, sourceRows)) {
      return _proxyJson({ ok: false, error: 'forbidden' });
    }
    const src = _proxyFindSource(ss, sourceId, sourceRows);
    if (!src) return _proxyJson({ ok: false, error: 'unknown sourceId' });

    if (['batteryNotifications', 'batteryWarnings', 'saveBatteryNotification',
      'registerBatteryPush', 'unregisterBatteryPush', 'testBatteryPush'].includes(body.action)) {
      if (typeof _handleBatteryNotification !== 'function') {
        return _proxyJson({ ok: false, error: 'notification_unavailable' });
      }
      try {
        return _proxyJson(_handleBatteryNotification(ss, email, src, body));
      } catch {
        console.error('Personal notification request failed: ' + body.action);
        return _proxyJson({ ok: false, error: 'notification_request_failed' });
      }
    }

    const remote = SpreadsheetApp.openById(src.spreadsheetId);
    const mainSheetName = String(src.sheetName).trim();
    const allowedSheets = _proxyAllowedSheets(src).filter((name) => name === mainSheetName
      || !sourceRows.some((other) => other.spreadsheetId === src.spreadsheetId
        && String(other.sheetName).trim() === name
        && (!_proxyEnabled(other.enabled) || !_proxyAuthorize(ss, email, other.sourceId, sourceRows))));
    const normalized = body.action === 'measurements';
    const tabs = new Map();
    if (normalized || body.action === 'sheetNames') {
      for (const name of allowedSheets) {
        if (name === 'events') continue;
        const sheet = remote.getSheetByName(name);
        if (sheet) tabs.set(name, sheet);
      }
    }
    if (body.action === 'sheetNames') {
      return _proxyJson({ ok: true, names: [...tabs.keys()] });
    }
    const preferred = String(body.preferredSheetName || '').trim();
    const sheetName = normalized
      ? (tabs.has(preferred) ? preferred : tabs.has(mainSheetName) ? mainSheetName : tabs.keys().next().value ?? mainSheetName)
      : body.sheetName ? String(body.sheetName).trim() : mainSheetName;
    if (!allowedSheets.includes(sheetName)) return _proxyJson({ ok: false, error: 'forbidden' });
    const sh = normalized ? tabs.get(sheetName) : remote.getSheetByName(sheetName);
    if (!sh) return _proxyJson({ ok: false, error: 'sheetName not found' });
    const result = normalized ? { sheetName, sheetNames: [...tabs.keys()] } : {};
    const headerRow = sheetName === mainSheetName ? Math.max(1, Number(src.headerRow) || 1) : 1;
    const last = sh.getLastRow();
    if (last < headerRow) return _proxyJson({ ok: true, ...result, values: [] });
    const values = sh.getRange(headerRow, 1, last - headerRow + 1, sh.getLastColumn())
      .getValues();
    const columns = sheetName === 'events'
      ? Object.fromEntries(values[0].flatMap((header, index) => {
        const field = _proxyHeaderName(header);
        return ['date', 'label', 'color', 'deviceId', 'enabled', 'oldDeviceId', 'newDeviceId'].includes(field)
          ? [[field, { index }]] : [];
      }))
      : _proxyMeasurementColumns(values[0]);
    if (normalized && !columns.ts) return _proxyJson({ ok: false, ...result, error: 'measurement timestamp header not found' });
    if (normalized && !Object.keys(columns).some((field) => !['ts', 'deviceId', 'sensorNumber'].includes(field))) {
      return _proxyJson({ ok: false, ...result, error: 'measurement metric header not found' });
    }
    return _proxyJson({ ok: true, ...result, values: _proxyDisplayValues(values, columns, normalized) });
  } catch (err) {
    return _proxyJson({ ok: false, error: 'request denied' });
  }
}

/**
 * Registry read: admins receive settings; viewers receive only their own scope.
 */
function _handleRegistryRead(email) {
  const ss = _proxyRegistrySpreadsheet();

  // Verify user is registered and enabled
  const me = _proxyFindUser(ss, email);
  if (!me || !_proxyEnabled(me.enabled)) {
    return _proxyJson({ ok: false, error: 'user_not_registered' });
  }

  const role = String(me.role || '').trim().toLowerCase();
  if (role !== 'admin' && role !== 'viewer') return _proxyJson({ ok: false, error: 'forbidden' });
  const batteryMonitoring = typeof _handleBatteryNotification === 'function';
  if (role === 'viewer') {
    const sourceRows = _proxySheetAsObjects(ss, PROXY_SOURCES_SHEET);
    const sources = sourceRows
      .filter((src) => _proxyEnabled(src.enabled) && _proxyAuthorize(ss, email, src.sourceId, sourceRows));
    const sourceIds = new Set(sources.map((src) => _proxyNormalizeSourceId(src.sourceId)));
    const acl = _proxySheetAsObjects(ss, PROXY_ACL_SHEET).filter((entry) =>
      _proxyNormalizeEmail(entry.email) === email
      && (_proxyNormalizeSourceId(entry.sourceId) === '*' || sourceIds.has(_proxyNormalizeSourceId(entry.sourceId))));
    const layouts = _proxySheetAsObjects(ss, 'layouts')
      .map((layout) => ({ ...layout, json: layout.json || layout.config }))
      .filter((layout) => {
        try {
          const sourceId = _proxyNormalizeSourceId(layout.sourceId);
          return sourceIds.has(sourceId) && _proxyNormalizeSourceId(JSON.parse(layout.json).sourceId) === sourceId;
        } catch (err) {
          return false;
        }
      });
    return _proxyJson({
      ok: true,
      batteryMonitoring,
      sources: _proxyProjectRows(sources, ['sourceId', 'displayName', 'schemaType', 'spreadsheetId',
        'sheetName', 'headerRow', 'siteId', 'tz', 'accessMode', 'enabled']),
      users: _proxyProjectRows([me], ['email', 'role', 'enabled']),
      acl: _proxyProjectRows(acl, ['email', 'sourceId', 'permission']),
      theme: _proxySheetValues(ss, 'theme'),
      layouts: _proxyProjectRows(layouts, ['sourceId', 'json', 'year']),
    });
  }
  const result = {
    ok: true,
    batteryMonitoring,
    sources: _proxySheetValues(ss, 'sources'),
    users: _proxySheetValues(ss, 'users'),
    acl: _proxySheetValues(ss, 'acl'),
    theme: _proxySheetValues(ss, 'theme'),
    layouts: _proxySheetValues(ss, 'layouts'),
  };
  return _proxyJson(result);
}

function _proxyProjectRows(rows, fields) {
  return [fields].concat(rows.map((row) => fields.map((field) =>
    row[field] === null || row[field] === undefined ? '' : String(row[field]))));
}

/** Returns sheet data as string[][] (header + rows), same format as Sheets API values. */
function _proxySheetValues(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 1) return [];
  return sh.getRange(1, 1, last, sh.getLastColumn())
    .getValues()
    .map((row) => row.map((c) => (c === null || c === undefined) ? '' : String(c)));
}

function _proxyAuthorize(ss, email, sourceId, sourceRows) {
  const normalizedEmail = _proxyNormalizeEmail(email);
  const normalizedSourceId = _proxyNormalizeSourceId(sourceId);
  // user enabled?
  const user = _proxyFindUser(ss, normalizedEmail);
  if (!user) return false;
  if (!_proxyEnabled(user.enabled)) return false;
  const role = String(user.role || '').trim().toLowerCase();
  if (role !== 'admin' && role !== 'viewer') return false;
  if (!_proxyFindSource(ss, normalizedSourceId, sourceRows)) return false;
  if (role === 'admin') return true;
  const acl = _proxySheetAsObjects(ss, PROXY_ACL_SHEET);
  return acl.some((a) =>
    _proxyNormalizeEmail(a.email) === normalizedEmail
    && (_proxyNormalizeSourceId(a.sourceId) === '*' || _proxyNormalizeSourceId(a.sourceId) === normalizedSourceId)
  );
}

function _proxyFindUser(ss, email) {
  const sh = ss.getSheetByName(PROXY_USERS_SHEET);
  if (!sh) return null;
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return null;
  const header = values[0];
  if (['email', 'role', 'enabled'].some((field) =>
    header.filter((value) => value === field).length !== 1)) return null;
  const users = values.slice(1).filter((row) =>
    _proxyNormalizeEmail(row[header.indexOf('email')]) === _proxyNormalizeEmail(email));
  if (users.length !== 1) return null;
  return {
    email: users[0][header.indexOf('email')],
    role: users[0][header.indexOf('role')],
    enabled: users[0][header.indexOf('enabled')],
  };
}

function _proxyFindSource(ss, sourceId, sourceRows) {
  const normalizedSourceId = _proxyNormalizeSourceId(sourceId);
  const matches = (sourceRows || _proxySheetAsObjects(ss, PROXY_SOURCES_SHEET))
    .filter((r) => _proxyNormalizeSourceId(r.sourceId) === normalizedSourceId);
  if (matches.length !== 1) return null;
  const src = matches[0];
  if (!_proxyEnabled(src.enabled)) return null;
  return src;
}

function _proxySheetAsObjects(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) return [];
  const values = sh.getDataRange().getValues();
  const header = values[0] || [];
  const required = name === PROXY_SOURCES_SHEET
    ? ['sourceId', 'spreadsheetId', 'sheetName', 'enabled']
    : name === PROXY_ACL_SHEET ? ['email', 'sourceId'] : [];
  const optional = name === PROXY_SOURCES_SHEET ? ['headerRow', 'allowedSheetNames', 'schemaType'] : [];
  if (required.some((field) => header.filter((value) => value === field).length !== 1)
      || optional.some((field) => header.filter((value) => value === field).length > 1)) {
    throw new Error('ambiguous registry columns');
  }
  if (values.length < 2) return [];
  return values.slice(1).map((row) => {
    const o = {};
    header.forEach((h, i) => { o[h] = row[i]; });
    return o;
  });
}

function _proxyJson(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
