export const maxSortSwiftCsvBytes=32*1024*1024;
export const maxSortSwiftCsvPayload=4*1024*1024;

export type SortSwiftCsvVersion = {
  revision: string;
  filename: string;
  importedAt: number;
  complete: boolean;
};

export type SortSwiftCsvDownload = SortSwiftCsvVersion & {payload: string};
