/**
 * GAS WebApp receiver for wireless logger measurements (SPEC §4.2).
 *
 * POST JSON:
 *   {
 *     token: "<INGEST_TOKEN>",          // required, matches Script Property
 *     serialNumber: "24026902",         // required
 *     ts: "2026-01-08T10:08:27+09:00",  // optional, defaults to now
 *     deviceTs: "2026-01-08T10:08",     // optional logger timestamp
 *     battery_v: 4.83,
 *     temperature_c: 21.31,
 *     vwc_pct: 0.0,
 *     vwc_coco_pct: 0.1,
 *     vwc_rock_pct: 0.1,
 *     ec_bulk_dsm: 0.008,
 *     ec_pore_dsm: 0,
 *     ec_pore_coco_dsm: 65.5,
 *     error_flag: 0,
 *     rssi_dbm: -79
 *   }
 *
 * Appended to the sheet name set by `TARGET_SHEET` Script Property
 * (default: `soil_sensor`), creating header row A-M on first write.
 */

const WIRELESS_LOGGER_HEADER = [
  'Date', 'SerialNumber', 'Date from logger', 'Battery(V)',
  'Temperature(degC)', 'VWC(%)', 'VWC Coconut Peat(%)', 'VWC Rock Wool(%)',
  'EC bulk(dS/m)', 'EC pore(dS/m)', 'EC pore Coco(dS/m)',
  'Error flag', 'WiFi RSI(dBm)',
];

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const props = PropertiesService.getScriptProperties();
    const expected = props.getProperty('INGEST_TOKEN');
    if (!expected || body.token !== expected) {
      return _wirelessJson({ ok: false, error: 'unauthorized' });
    }
    if (!body.serialNumber) {
      return _wirelessJson({ ok: false, error: 'missing field: serialNumber' });
    }
    const tsRaw = body.ts ? new Date(body.ts) : new Date();
    if (isNaN(tsRaw.getTime())) return _wirelessJson({ ok: false, error: 'invalid ts' });
    const target = props.getProperty('TARGET_SHEET');
    if (!target && props.getKeys().some((key) => key.endsWith('_TARGET_SHEET') && props.getProperty(key))) {
      return _wirelessJson({ ok: false, error: 'target_sheet_migration_required' });
    }
    const date = Utilities.formatDate(tsRaw, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
    const deviceTs = body.deviceTs
      ? String(body.deviceTs)
      : Utilities.formatDate(tsRaw, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');

    const row = [
      date,
      String(body.serialNumber),
      deviceTs,
      _num(body.battery_v),
      _num(body.temperature_c),
      _num(body.vwc_pct),
      _num(body.vwc_coco_pct),
      _num(body.vwc_rock_pct),
      _num(body.ec_bulk_dsm),
      _num(body.ec_pore_dsm),
      _num(body.ec_pore_coco_dsm),
      _num(body.error_flag),
      _num(body.rssi_dbm),
    ];

    const sheetName = target || 'soil_sensor';
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return _wirelessJson({ ok: false, error: 'busy' });
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sh = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
      if (sh.getLastRow() === 0) sh.appendRow(WIRELESS_LOGGER_HEADER);
      sh.appendRow(row.map(_wirelessLiteralCell));
      _extendFilter(sh);
      return _wirelessJson({ ok: true });
    } finally {
      try {
        SpreadsheetApp.flush();
      } finally {
        lock.releaseLock();
      }
    }
  } catch {
    return _wirelessJson({ ok: false, error: 'request_failed' });
  }
}

/**
 * Extends (or creates) the BasicFilter on `sh` to cover all data rows.
 * Called after every appendRow so newly-added rows are always filtered.
 */
function _extendFilter(sh) {
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return;
  const fullRange = sh.getRange(1, 1, lastRow, lastCol);
  const existing = sh.getFilter();
  if (existing) {
    existing.remove();
  }
  fullRange.createFilter();
}

function _wirelessLiteralCell(value) {
  return typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : value;
}

function _num(v) {
  if (v === undefined || v === null || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? n : '';
}

function _wirelessJson(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
