import { apiFetch } from "./client-api";
import { runImportWorker } from "./import-client";
import type { ManagementInventory, ParsedManagementInventory } from "./tcg-management";
import { maxSortSwiftCsvBytes, maxSortSwiftCsvPayload, type SortSwiftCsvDownload, type SortSwiftCsvVersion } from "./sortswift-csv";

const path="/api/management/sortswift";
const base64Chunk=24*1024;

async function responseError(response: Response) {
  const body=await response.json().catch(()=>null) as {error?: string}|null;
  return Error(body?.error||"Your SortSwift CSV could not be synced.");
}

export async function uploadSortSwiftCsv(inventory: ManagementInventory, revision: string | null, {
  signal, keepExisting=false,
}: {signal?: AbortSignal;keepExisting?: boolean}={}) {
  const file=inventory.file;
  if (!file || file.size>maxSortSwiftCsvBytes) throw Error("Choose a SortSwift CSV of up to 32 MiB.");
  const compressed=await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  if (Math.ceil(compressed.byteLength/3)*4>maxSortSwiftCsvPayload) {
    throw Error("The compressed SortSwift CSV is too large to sync. Export fewer columns or rows and try again.");
  }
  const bytes=new Uint8Array(compressed);
  let payload="";
  for (let start=0;start<bytes.length;start+=base64Chunk) {
    payload+=btoa(String.fromCharCode(...bytes.subarray(start,start+base64Chunk)));
  }
  const response=await apiFetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({filename:inventory.filename,complete:inventory.complete,revision,payload}),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(25_000)]):AbortSignal.timeout(25_000)});
  if (keepExisting && response.status===409) return null;
  if (!response.ok) throw await responseError(response);
  const saved=await response.json() as SortSwiftCsvVersion;
  return {...inventory,importedAt:saved.importedAt,csvRevision:saved.revision};
}

async function downloadSortSwiftCsv(revision: string | undefined, signal: AbortSignal) {
  const response=await apiFetch(revision?path+"?revision="+encodeURIComponent(revision):path,
    {signal:AbortSignal.any([signal,AbortSignal.timeout(25_000)])});
  if (response.status===304) return undefined;
  if (response.status===204) return null;
  if (!response.ok) throw await responseError(response);
  const saved=await response.json() as SortSwiftCsvDownload;
  const zipped=Uint8Array.from(atob(saved.payload),value=>value.charCodeAt(0));
  let size=0;
  const file=await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
      transform(chunk,controller) {
        size+=chunk.byteLength;
        if (size>maxSortSwiftCsvBytes) throw Error("The saved SortSwift CSV exceeds the file size limit.");
        controller.enqueue(chunk);
      },
    })),{headers:{"Content-Type":"text/csv"}}).blob();
  signal.throwIfAborted();
  const parsed=await runImportWorker<ParsedManagementInventory>(await file.text(),"management-sortswift");
  return {...parsed,file,filename:saved.filename,importedAt:saved.importedAt,complete:saved.complete,
    csvRevision:saved.revision};
}

export async function restoreSortSwiftCsv(local: ManagementInventory | null, signal: AbortSignal) {
  const saved=await downloadSortSwiftCsv(local?.csvRevision,signal);
  if (saved!==null || !local?.file || local.csvRevision) return saved;
  // An older browser copy may create the shared file once. A competing upload wins.
  const migrated=await uploadSortSwiftCsv(local,null,{signal,keepExisting:true});
  return migrated??await downloadSortSwiftCsv(undefined,signal);
}
