import type { Mapping } from "./csv";
import ImportWorker from "./import.worker?worker";

export function runImportWorker<T = any>(
  text: string,
  operation: "analyze" | "prepare" | "tournament" | "management-seller" | "management-sortswift" | "management-prices",
  mapping?: Mapping,
): Promise<T> {
  return new Promise((resolve,reject)=>{
    const worker=new ImportWorker();
    worker.onmessage=event=>{
      worker.terminate();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data);
    };
    worker.onerror=()=>{
      worker.terminate();
      reject(new Error("The CSV parser could not start. Reload the page and try again."));
    };
    worker.postMessage({text,operation,mapping});
  });
}
