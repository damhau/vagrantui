/** Files with unsaved edits in the Files tab (lower-cased paths). */
const dirty = new Set<string>();

export function setFileDirty(path: string, isDirty: boolean) {
  if (isDirty) dirty.add(path.toLowerCase());
  else dirty.delete(path.toLowerCase());
}

export function isFileDirty(path: string): boolean {
  return dirty.has(path.toLowerCase());
}
