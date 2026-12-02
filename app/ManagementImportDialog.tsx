"use client";

import { useState } from "react";
import Modal from "./Modal";

export type ManagementImportMode = "owned"|"market";
export type ManagementFiles = {
  owned: File | null;
  market: File[];
  ownedComplete: boolean;
};
export type ImportProgress = {text: string; completed: number; total: number};

const titles: Record<ManagementImportMode,string>={
  owned:"Upload SortSwift CSV",
  market:"Refresh Market Prices",
};

export default function ManagementImportDialog({mode,progress,error,onClose,onImport}: {
  mode: ManagementImportMode;
  progress: ImportProgress | null;
  error: string;
  onClose: ()=>void;
  onImport: (files: ManagementFiles)=>void;
}) {
  const [files,setFiles]=useState<ManagementFiles>({owned:null,market:[],ownedComplete:false});
  const patch=(next: Partial<ManagementFiles>)=>setFiles(current=>({...current,...next}));
  const canImport=!progress && (mode==="owned"?Boolean(files.owned):files.market.length>0);

  return <Modal title={titles[mode]} error={error} onClose={()=>{if(!progress)onClose();}}>
    <form onSubmit={event=>{event.preventDefault();if(canImport)onImport(files);}}>
      <div className="modal-body management-form">
        {mode==="owned" && <fieldset disabled={!!progress}>
          <legend>SortSwift inventory</legend>
          <label>SortSwift CSV
            <input type="file" accept=".csv,text/csv" required
              onChange={event=>patch({owned:event.currentTarget.files?.[0]??null})}/>
          </label>
          <label className="check-label">
            <input type="checkbox" checked={files.ownedComplete} onChange={event=>patch({ownedComplete:event.target.checked})}/>
            This file contains the complete SortSwift inventory
          </label>
        </fieldset>}
        {mode==="market" && <fieldset disabled={!!progress}>
          <legend>Daily market prices</legend>
          <p>Choose <strong>ProductsAndPrices.csv</strong> for each set from TCGCSV, or its prices JSON, to add product prices for rows without a storefront listing.</p>
          <a className="text-button" href="https://tcgcsv.com/" target="_blank" rel="noreferrer">Open TCGCSV downloads</a>
          <label>TCGCSV price files
            <input type="file" accept=".csv,.json,text/csv,application/json" multiple required
              onChange={event=>patch({market:Array.from(event.currentTarget.files??[])})}/>
          </label>
        </fieldset>}
        {progress && <div className="management-progress" role="status">
          <p>{progress.text}</p>
          <progress aria-label="Import progress" value={progress.completed} max={progress.total}/>
        </div>}
      </div>
      <div className="modal-footer">
        <button type="button" className="button" disabled={!!progress} onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={!canImport}>{progress?"Importing…":"Import files"}</button>
      </div>
    </form>
  </Modal>;
}
