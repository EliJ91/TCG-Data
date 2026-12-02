"use client";

import { useState } from "react";
import Modal from "./Modal";

export type ManagementFiles = {
  owned: File | null;
  ownedComplete: boolean;
};
export type ImportProgress = {text: string; completed: number; total: number};

export default function ManagementImportDialog({progress,error,onClose,onImport}: {
  progress: ImportProgress | null;
  error: string;
  onClose: ()=>void;
  onImport: (files: ManagementFiles)=>void;
}) {
  const [files,setFiles]=useState<ManagementFiles>({owned:null,ownedComplete:false});
  const patch=(next: Partial<ManagementFiles>)=>setFiles(current=>({...current,...next}));
  const canImport=!progress && Boolean(files.owned);

  return <Modal title="Upload SortSwift CSV" error={error} onClose={()=>{if(!progress)onClose();}}>
    <form onSubmit={event=>{event.preventDefault();if(canImport)onImport(files);}}>
      <div className="modal-body management-form">
        <fieldset disabled={!!progress}>
          <legend>SortSwift inventory</legend>
          <label>SortSwift CSV
            <input type="file" accept=".csv,text/csv" required
              onChange={event=>patch({owned:event.currentTarget.files?.[0]??null})}/>
          </label>
          <label className="check-label">
            <input type="checkbox" checked={files.ownedComplete} onChange={event=>patch({ownedComplete:event.target.checked})}/>
            This file contains the complete SortSwift inventory
          </label>
        </fieldset>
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
