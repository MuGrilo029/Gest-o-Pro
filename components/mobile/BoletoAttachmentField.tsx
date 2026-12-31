import React from 'react';
import { FileText, Trash2, Upload } from 'lucide-react';
import { AttachmentLink } from '../AttachmentLink';
import { BOLETO_ACCEPT } from '../../lib/boletoStorage';

/** Anexo no formulário de cópia do celular: abrir, trocar ou remover. */
export const BoletoAttachmentField: React.FC<{
  attachment?: string;
  canAccess: boolean;
  isUploading: boolean;
  /** Gravação em andamento: o anexo não muda, senão o formulário ficaria apontando para um arquivo apagado. */
  isSaving: boolean;
  onFile: (file: File) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}> = ({ attachment, canAccess, isUploading, isSaving, onFile, onRemove, onError }) => {
  if (!canAccess) return null;
  const locked = isUploading || isSaving;
  const action = 'min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5';
  return (
    <div className="space-y-1.5" data-testid="boleto-attachment">
      <p className="text-xs text-slate-300">{attachment ? 'Arquivo anexado' : 'Sem arquivo anexado'}</p>
      <div className="flex flex-wrap gap-2">
        {attachment && (
          <AttachmentLink attachment={attachment} canAccess={canAccess} title="Abrir anexo" onError={onError} className={`${action} border-white/15 text-slate-200`}>
            <FileText size={16} aria-hidden="true" /> Abrir
          </AttachmentLink>
        )}
        <label className={`${action} border-white/15 text-slate-200 focus-within:ring-2 focus-within:ring-rose-500/50 ${locked ? 'opacity-50' : 'cursor-pointer'}`}>
          <Upload size={16} aria-hidden="true" /> {isUploading ? 'Enviando...' : attachment ? 'Trocar arquivo' : 'Selecionar arquivo'}
          <input
            type="file"
            accept={BOLETO_ACCEPT}
            disabled={locked}
            className="sr-only"
            onChange={e => {
              const file = e.target.files?.[0];
              // O seletor aberto antes de salvar ainda pode entregar um arquivo.
              if (file && !locked) onFile(file);
              e.target.value = '';
            }}
          />
        </label>
        {attachment && (
          <button type="button" onClick={onRemove} disabled={locked} className={`${action} border-rose-500/30 text-rose-300 disabled:opacity-50`}>
            <Trash2 size={16} aria-hidden="true" /> Remover
          </button>
        )}
      </div>
    </div>
  );
};
