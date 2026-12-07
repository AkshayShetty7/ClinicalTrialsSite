import { parentPort, workerData } from "node:worker_threads";
import * as XLSX from "xlsx";

try {
  const wb = XLSX.read(Buffer.from(workerData), { type: "buffer", cellDates: true });
  const name = wb.SheetNames[0];
  if (!name) {
    parentPort.postMessage({ error: "no-sheets" });
  } else {
    const matrix = XLSX.utils.sheet_to_json(wb.Sheets[name], {
      header: 1,       // array of arrays; the first row is the headers
      raw: true,       // keep numbers and dates as real values
      defval: "",      // empty cells become "" so rows stay aligned
      blankrows: true, // keep blank rows so row numbers match the sheet
    });
    parentPort.postMessage({ matrix });
  }
} catch (err) {
  parentPort.postMessage({ error: err instanceof Error ? err.message : "read-failed" });
}