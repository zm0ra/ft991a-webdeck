import type { MemoryPatch, MemoryFileDraft } from '../cat/memory-edit';

export interface MemoryDraft {
  patch: MemoryPatch;
  expectedRaw: string;
  epoch: string;
  source: 'edit' | 'file';
}

/** Local proposals owned by one station page, never a queue of radio writes. */
export interface MemoryWorkspace {
  drafts: Record<number, MemoryDraft>;
  fileDrafts: MemoryFileDraft[];
  fileName: string;
  chirpFile: boolean;
  fileStatus: string;
  chirpStatus: string;
  chirpExcluded: { number: number; reason: string }[];
  selected: number | null;
  editing: boolean;
  editorName: string;
  editorMHz: string;
  editorMode: string;
  editorRaw: string;
  editorEpoch: string;
  diffOnly: boolean;
}

export function createMemoryWorkspace(): MemoryWorkspace {
  return {
    drafts: {}, fileDrafts: [], fileName: '', chirpFile: false, fileStatus: '',
    chirpStatus: '', chirpExcluded: [], selected: null, editing: false,
    editorName: '', editorMHz: '', editorMode: 'FM', editorRaw: '', editorEpoch: '', diffOnly: false
  };
}
