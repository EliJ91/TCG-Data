/// <reference lib="webworker" />
import { parseCSV, mapColumns, prepareImport } from "./csv";
import { prepareDemandCsv } from "./tournament-demand";
import { parseManagementInventory, parseDailyMarketFile } from "./tcg-management";
self.onmessage = (event: MessageEvent) => {
  try {
    if (event.data.operation === "analyze") {
      const parsed = parseCSV(event.data.text);
      self.postMessage({
        headers: parsed.headers,
        mapping: mapColumns(parsed.headers),
        count: parsed.records.length,
        preview: parsed.records.slice(0, 3),
      });
    } else if (event.data.operation === "tournament") {
      self.postMessage(prepareDemandCsv(event.data.text));
    } else if (event.data.operation === "management-seller" || event.data.operation === "management-sortswift") {
      self.postMessage(parseManagementInventory(event.data.text,event.data.operation==="management-seller" ? "seller" : "sortswift"));
    } else if (event.data.operation === "management-prices") {
      self.postMessage(parseDailyMarketFile(event.data.text));
    } else self.postMessage(prepareImport(event.data.text, event.data.mapping));
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error ? error.message : "Could not read this CSV.",
    });
  }
};
