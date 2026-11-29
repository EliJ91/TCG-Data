import { X } from "lucide-react";
import { inventoryTags } from "../lib/domain";

type Props = {
  value: string;
  draft: string;
  options: string[];
  disabled: boolean;
  autoFocus: boolean;
  onDraftChange: (value: string) => void;
  onAdd: (value: string) => void;
  onRemove: (tag: string) => void;
};

export default function InventoryTagEditor({value,draft,options,disabled,autoFocus,onDraftChange,onAdd,onRemove}: Props) {
  const tags=inventoryTags([value]);
  const selected=new Set(tags.map(tag=>tag.toLowerCase()));
  const available=options.filter(tag=>!selected.has(tag.toLowerCase()));
  const addDraft=()=>{
    onAdd(draft);
    onDraftChange("");
  };
  return <div className="inventory-tag-editor">
    {tags.length>0 && <ul className="inventory-tag-list" aria-label="Selected tags">
      {tags.map(tag=><li key={tag}>
        <span>{tag}</span>
        <button type="button" disabled={disabled} aria-label={"Remove "+tag} onClick={()=>onRemove(tag)}><X size={13}/></button>
      </li>)}
    </ul>}
    <div className="inventory-tag-entry">
      <label>
        New tag
        <input type="text" value={draft} disabled={disabled} autoFocus={autoFocus}
          onChange={event=>onDraftChange(event.target.value)}
          onKeyDown={event=>{
            if (event.key==="Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              addDraft();
            }
          }}/>
      </label>
      <button type="button" className="button small-button" disabled={disabled || !draft.trim()}
        onClick={addDraft}>Add</button>
    </div>
    <label>
      Existing tags
      <select value="" disabled={disabled || !available.length} onChange={event=>onAdd(event.target.value)}>
        <option value="" disabled>{available.length ? "Choose a tag" : "No tags available to add"}</option>
        {available.map(tag=><option key={tag} value={tag}>{tag}</option>)}
      </select>
    </label>
  </div>;
}
