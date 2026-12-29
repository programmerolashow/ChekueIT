import { useRef } from 'react';
import { FILE_ACCEPT, MAX_FILE_MB, MAX_FILES, type ComplaintFile } from '../../shared/complaints';
import { FileText, Image, Upload, X } from '../ui/icons';
import { Button, IconButton } from '../ui/primitives';

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Files chosen but not sent yet. */
export function FilePicker({ files, onChange, onProblem, already = 0, disabled }: { files: File[]; onChange: (f: File[]) => void; onProblem: (text: string | null) => void; already?: number; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const add = (picked: File[]) => {
    const small = picked.filter((f) => f.size <= MAX_FILE_MB * 1024 * 1024);
    const room = MAX_FILES - already - files.length;
    onProblem(small.length < picked.length ? `Each file must be under ${MAX_FILE_MB} MB.` : small.length > room ? `You can attach up to ${MAX_FILES} files.` : null);
    onChange([...files, ...small.slice(0, Math.max(0, room))]);
  };
  return (
    <div className="min-w-0">
      <input ref={input} type="file" multiple accept={FILE_ACCEPT} className="hidden" aria-label="Attach files" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <Button size="sm" icon={Upload} disabled={disabled || already + files.length >= MAX_FILES} onClick={() => input.current?.click()}>Attach files</Button>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}${i}`} className="flex items-center gap-2 text-[13px] text-ink">
              <FileText className="size-4 text-ink-faint shrink-0" />
              <span className="min-w-0 truncate" translate="no">{f.name}</span>
              <span className="text-ink-faint shrink-0">{size(f.size)}</span>
              <IconButton icon={X} label="Remove file" disabled={disabled} onClick={() => onChange(files.filter((_, x) => x !== i))} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FileList<T extends ComplaintFile>({ files, onOpen, note }: { files: T[]; onOpen: (f: T) => void; note?: (f: T) => string | null }) {
  return (
    <ul className="divide-y divide-line">
      {files.map((f) => {
        const Icon = f.mime.startsWith('image/') ? Image : FileText;
        return (
          <li key={f.id}>
            <button type="button" onClick={() => onOpen(f)} className="w-full text-start py-2.5 flex items-center gap-3 text-[13px] rounded-xl hover:bg-sunken">
              <Icon className="size-4.5 text-ink-faint shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-ink truncate" translate="no">{f.name}</span>
                <span className="block text-xs text-ink-faint">{size(f.size)}</span>
                {note?.(f) && <span className="block text-xs text-ink-muted">{note(f)}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
