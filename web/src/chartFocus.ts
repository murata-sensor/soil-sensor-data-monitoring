interface FocusableDataset {
  deviceId?: string;
  borderColor: string;
  backgroundColor?: string;
  borderWidth?: number;
}

export function applyDeviceFocus<T extends FocusableDataset>(
  datasets: T[],
  focusedDeviceId: string | null,
) {
  if (!focusedDeviceId) return datasets;

  return datasets.map((dataset) => {
    if (!dataset.deviceId) return dataset;
    if (dataset.deviceId === focusedDeviceId) {
      return { ...dataset, borderWidth: 2.5 };
    }
    return {
      ...dataset,
      borderColor: "#94a3b8",
      backgroundColor: "rgba(148, 163, 184, 0.08)",
      borderWidth: 1,
    };
  });
}
