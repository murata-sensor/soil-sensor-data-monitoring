import { isMetric } from "../configValidation";
import { toFloat, type NormalizedField, type NormalizedRow } from "./normalized";

function isField(field: string): field is NormalizedField {
  return field === "ts" || field === "deviceId" || field === "sensorNumber" || isMetric(field);
}

export function toNormalized(values: string[][]): { fields: NormalizedField[]; rows: NormalizedRow[] } {
  const [header = [], ...measurements] = values;
  const fields: NormalizedField[] = [];
  const columns = header.flatMap((field, index) => {
    if (!isField(field)) return [];
    fields.push(field);
    return [{ field, index }];
  });
  const rows: NormalizedRow[] = [];
  for (const cells of measurements) {
    const row: NormalizedRow = {};
    for (const { field, index } of columns) {
      if (field === "ts" || field === "deviceId" || field === "sensorNumber") {
        const text = (cells[index] ?? "").trim();
        if (text) row[field] = text;
      } else {
        const number = toFloat(cells[index]);
        if (number !== undefined) row[field] = number;
      }
    }
    if (row.ts !== undefined || row.deviceId !== undefined) rows.push(row);
  }
  return { fields, rows };
}

export type { NormalizedField, NormalizedRow };
