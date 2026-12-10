# Export format

## JSON (`format: "inventory-hub.count-export"`, `schemaVersion: 1`)

```json
{
  "format": "inventory-hub.count-export",
  "schemaVersion": 1,
  "kind": "final",
  "exportedAt": "2026-12-02T14:38:00.000Z",
  "exportedBy": "Admin A",
  "workspace": { "name": "Workshop Demo" },
  "session": { "id": "uuid", "name": "Dec 2026 stock-take", "status": "closed", "dueDate": "2026-12-04", "closedAt": "…" },
  "customFields": [{ "key": "lot", "label": "Lot" }],
  "summary": { "lines": 5, "counted": 2, "notCounted": 3 },
  "lines": [
    {
      "sku": "A-1024",
      "name": "Mounting bracket",
      "category": "Finished goods",
      "location": "A-01",
      "quantity": null,
      "unit": "pcs",
      "note": null,
      "extra": { "lot": "L-7" },
      "countedBy": null,
      "countedAt": null,
      "updatedAt": "…"
    }
  ]
}
```

- `quantity: null` = not counted; `0` = counted zero. Lines are sorted by normalised SKU, then location.
- Deleted lines are excluded. `extra` contains only fields configured in the workspace at export time.
- The snapshot stored in the database is exactly this object; its SHA-256 over canonical JSON (sorted keys) is shown in the
  export history and verified before every download.
- Compatibility: new optional fields may be added within `schemaVersion: 1`; removals/renames bump the version.

## CSV

- UTF-8, CRLF, comma separated, RFC 4180 quoting; optional BOM (recommended for Microsoft Excel).
- Columns: SKU, Name, Category, Location, Quantity, Unit, State (`counted`/`not counted` or 入力済み/未入力), Note,
  one column per custom field, Counted by, Counted at (ISO 8601 UTC). Headers in Japanese or English.
- Text cells that start with `= + - @`, tab or carriage return (also full-width variants) are prefixed with `'` to stop
  spreadsheet formula execution. Quantity cells are plain integers or empty.
