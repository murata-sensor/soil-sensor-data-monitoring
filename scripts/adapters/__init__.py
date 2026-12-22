"""Schema adapters that normalize per-source spreadsheet rows.

Each adapter exposes:
    KEY: str                           — format identifier for offline parsing
    HEADER_MAP: dict[str, str]         — raw header -> NormalizedRow attribute
    to_normalized(values: list[list[str]]) -> list[NormalizedRow]

`values` is the raw 2D array returned by Sheets API `values.get`:
the first row is the header row; subsequent rows are data.
"""

from __future__ import annotations

from . import pc_serial, remote_ftp, weather_logger, wireless_logger
from .normalized import NormalizedRow

ADAPTERS = {
    wireless_logger.KEY: wireless_logger,
    weather_logger.KEY: weather_logger,
    pc_serial.KEY: pc_serial,
    remote_ftp.KEY: remote_ftp,
}


def to_normalized(schema_type: str, values: list[list[str]]) -> list[NormalizedRow]:
    if schema_type not in ADAPTERS:
        raise ValueError(f"unknown measurement format {schema_type!r}; expected one of {', '.join(ADAPTERS)}")
    return ADAPTERS[schema_type].to_normalized(values)


__all__ = ["ADAPTERS", "NormalizedRow", "to_normalized"]
