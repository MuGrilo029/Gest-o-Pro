import React, { useRef, useState } from 'react';
import { FileText, Trash2, Upload } from 'lucide-react';
import { AttachmentLink } from '../AttachmentLink';
import { BOLETO_ACCEPT, removeBoletoFiles, uploadBoleto } from '../../lib/boletoStorage';

type Notify = (message: string, type: 'success' | 'error') => void;

/**
 * Envios de anexo de um formulário aberto. `finish(anexoSalvo)` apaga só o que foi enviado neste
 * formulário e não foi salvo: o arquivo do boleto original nunca entra nessa lista.
 */
export const useBoletoUploads = (storeId: string | undefined, notify: Notify) => {
  const uploads = useRef<string[]>([]);
  const session = useRef(0);
  const [isUploading, setIsUploading] = useState(false);

  const upload = async (file: File, onDone: (path: string) => void) => {
    const current = session.current;
    setIsUploading(true);
    try {
      const path = await uploadBoleto(storeId, file);
      if (current !== session.current) {
        // O formulário foi fechado durante o envio.
        removeBoletoFiles([path]);
        return;
      }
      uploads.current.push(path);
      onDone(path);
      notify('Boleto enviado com sucesso!', 'success');
    } catch (error: any) {
      if (current === session.current) notify(error?.message || 'Erro no upload. Tente novamente.', 'error');
    } finally {
      if (current === session.current) setIsUploading(false);
    }
  };

  const finish = (saved?: string) => {
    session.current += 1;
    setIsUploading(false);
    const unused = uploads.current.filter(path => path !== saved);
    uploads.current = [];
    removeBoletoFiles(unused);
  };

  return { isUploading, upload, finish };
};

/** Anexo no formulário de cópia do celular: abrir, trocar ou remover. */
export const BoletoAttachmentField: React.FC<{
  attachment?: string;
  canAccess: boolean;
  isUploading: boolean;
  onFile: (file: File) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}> = ({ attachment, canAccess, isUploading, onFile, onRemove, onError }) => {
  if (!canAccess) return null;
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
        <label className={`${action} border-white/15 text-slate-200 focus-within:ring-2 focus-within:ring-rose-500/50 ${isUploading ? 'opacity-50' : 'cursor-pointer'}`}>
          <Upload size={16} aria-hidden="true" /> {isUploading ? 'Enviando...' : attachment ? 'Trocar arquivo' : 'Selecionar arquivo'}
          <input
            type="file"
            accept={BOLETO_ACCEPT}
            disabled={isUploading}
            className="sr-only"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) onFile(file);
              e.target.value = '';
            }}
          />
        </label>
        {attachment && (
          <button type="button" onClick={onRemove} disabled={isUploading} className={`${action} border-rose-500/30 text-rose-300`}>
            <Trash2 size={16} aria-hidden="true" /> Remover
          </button>
        )}
      </div>
    </div>
  );
};
