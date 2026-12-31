import React, { useState, useEffect, useMemo } from 'react';
import { Product } from '../types';
import { Button, Badge, alertDialog } from './UI';
import { Upload, Trash2, Loader2, AlertCircle } from 'lucide-react';
import { useStore } from '../contexts/StoreContext';
import { uploadProductImage, PRODUCT_IMAGE_ACCEPT } from '../lib/productImage';
import { loadCustomProductionModels } from '../lib/customProductionModels';
import {
  ConfigModel,
  CustomProductionAnswers,
  ModelFieldsRenderer,
  collectRequiredFields,
  isAnswerFilled,
} from './CustomProductionConfigurator';

interface LegacyCustomSpecs {
  description?: string;
  measures?: string;
  material?: string;
  modelName?: string;
  observations?: string;
  visualReference?: string;
}

interface ServiceConfigFormProps {
  item: Product & { cartQty?: number };
  initialSpecs?: string;
  onConfirm: (type: 'INTERNAL' | 'OUTSOURCED', specs: string) => void;
}

export const ServiceConfigForm: React.FC<ServiceConfigFormProps> = ({ item, initialSpecs, onConfirm }) => {
  const { isModuleEnabled, activeStore } = useStore();
  // "Por produção" só aparece quando o módulo Produção sob medida está ativo para a loja.
  const detailed = isModuleEnabled('custom_production');
  const [type, setType] = useState<'INTERNAL' | 'OUTSOURCED'>(detailed ? 'INTERNAL' : 'OUTSOURCED');
  const [specs, setSpecs] = useState('');
  const [models, setModels] = useState<ConfigModel[]>(() =>
    (loadCustomProductionModels(activeStore?.id) as ConfigModel[]).filter(m => m.status === 'PUBLICADO')
  );
  const [selectedModelId, setSelectedModelId] = useState('');
  const [answers, setAnswers] = useState<CustomProductionAnswers>({});
  const [visualReference, setVisualReference] = useState('');
  const [observations, setObservations] = useState('');
  const [legacyCustomSpecs, setLegacyCustomSpecs] = useState<LegacyCustomSpecs | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    setModels(
      (loadCustomProductionModels(activeStore?.id) as ConfigModel[]).filter(m => m.status === 'PUBLICADO')
    );
    setSelectedModelId('');
    setAnswers({});
    setVisualReference('');
    setObservations('');
    setLegacyCustomSpecs(null);
  }, [activeStore?.id]);

  useEffect(() => {
    if (!detailed) {
      setType('OUTSOURCED');
    }
    if (initialSpecs) {
      try {
        const parsed = JSON.parse(initialSpecs);
        if (typeof parsed === 'object' && parsed !== null) {
          if (detailed && parsed.custom && parsed.modelId) {
            setLegacyCustomSpecs(null);
            setSelectedModelId(String(parsed.modelId));
            setAnswers(parsed.answers || {});
            setVisualReference(parsed.visualReference || '');
            setObservations(parsed.observations || '');
            setType('INTERNAL');
          } else if (detailed && parsed.custom) {
            setLegacyCustomSpecs({
              description: parsed.description,
              measures: parsed.measures,
              material: parsed.material,
              modelName: parsed.modelName,
              observations: parsed.observations,
              visualReference: parsed.visualReference,
            });
            setObservations(parsed.observations || '');
            setVisualReference(parsed.visualReference || '');
            setType('INTERNAL');
          } else if (detailed) {
            setLegacyCustomSpecs(null);
            setObservations(parsed.observations || '');
            setVisualReference(parsed.visualReference || '');
            setType('INTERNAL');
          }
        } else {
          setLegacyCustomSpecs(null);
          setSpecs(initialSpecs);
          setType('OUTSOURCED');
        }
      } catch {
        setLegacyCustomSpecs(null);
        setSpecs(initialSpecs);
        setType('OUTSOURCED');
      }
    }
  }, [initialSpecs, detailed]);

  const selectedModel = models.find(m => m.id === selectedModelId);
  const requiredFields = useMemo(() => collectRequiredFields(selectedModel), [selectedModel]);
  const canConfirmInternal =
    !!selectedModel &&
    requiredFields.every(field => isAnswerFilled(field, answers[field.id]));

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];

    setIsUploading(true);
    try {
      const publicUrl = await uploadProductImage(activeStore?.id, file, 'os-ref-');
      setVisualReference(publicUrl);
    } catch (error: any) {
      console.error('Upload failed', error);
      alertDialog(error?.message || 'Não foi possível enviar a referência. Tente novamente.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = () => {
    if (!detailed) {
      onConfirm('OUTSOURCED', specs || initialSpecs || '');
      return;
    }
    if (type === 'INTERNAL') {
      if (!selectedModel) {
        alertDialog('Escolha um modelo publicado da loja antes de confirmar.');
        return;
      }
      if (!canConfirmInternal) {
        alertDialog('Preencha todos os campos obrigatórios do modelo.');
        return;
      }
      onConfirm(
        'INTERNAL',
        JSON.stringify({
          custom: true,
          modelId: selectedModel.id,
          modelName: selectedModel.name,
          modelVersion: selectedModel.version,
          answers,
          visualReference: visualReference || undefined,
          observations: observations.trim() || undefined,
        })
      );
      return;
    }
    onConfirm('OUTSOURCED', specs);
  };

  return (
    <div className="space-y-4 max-h-[80vh] overflow-y-auto p-1 custom-scrollbar">
      <div className="p-3 bg-wine-50 dark:bg-slate-700/50 rounded border border-wine-100 dark:border-slate-600">
        <h4 className="font-bold text-wine-900 dark:text-white">{item.name}</h4>
        <p className="text-xs text-wine-ink dark:text-slate-300">Defina os detalhes da Ordem de Serviço:</p>
      </div>

      {detailed && (
        <div className="grid grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => setType('INTERNAL')}
            className={`p-3 rounded-lg border-2 text-center text-sm transition-all ${
              type === 'INTERNAL'
                ? 'border-wine-900 bg-wine-100 text-wine-900 font-bold dark:bg-wine-800 dark:text-white dark:border-wine-500'
                : 'border-wine-100 text-wine-ink dark:text-wine-400 dark:border-slate-600'
            }`}
          >
            Por produção
          </button>
          <button
            type="button"
            onClick={() => setType('OUTSOURCED')}
            className={`p-3 rounded-lg border-2 text-center text-sm transition-all ${
              type === 'OUTSOURCED'
                ? 'border-wine-900 bg-wine-100 text-wine-900 font-bold dark:bg-wine-800 dark:text-white dark:border-wine-500'
                : 'border-wine-100 text-wine-ink dark:text-wine-400 dark:border-slate-600'
            }`}
          >
            Terceirizado
          </button>
        </div>
      )}

      {detailed && type === 'INTERNAL' ? (
        <div className="space-y-4 animate-fade-in text-wine-900 dark:text-white">
          {!selectedModel ? (
            <div className="space-y-3">
              {legacyCustomSpecs && (
                <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 space-y-1.5">
                  <p className="text-xs font-bold uppercase text-amber-900 dark:text-amber-200">
                    Dados do modelo anterior{legacyCustomSpecs.modelName ? `: ${legacyCustomSpecs.modelName}` : ''}
                  </p>
                  {legacyCustomSpecs.description && (
                    <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-line">
                      <span className="font-semibold">Descrição:</span> {legacyCustomSpecs.description}
                    </p>
                  )}
                  {legacyCustomSpecs.measures && (
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      <span className="font-semibold">Medidas:</span> {legacyCustomSpecs.measures}
                    </p>
                  )}
                  {legacyCustomSpecs.material && (
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      <span className="font-semibold">Material:</span> {legacyCustomSpecs.material}
                    </p>
                  )}
                  {legacyCustomSpecs.observations && (
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      <span className="font-semibold">Observações:</span> {legacyCustomSpecs.observations}
                    </p>
                  )}
                  {legacyCustomSpecs.visualReference && (
                    <img src={legacyCustomSpecs.visualReference} alt="Referência anterior" className="w-20 h-20 object-cover rounded border mt-1" />
                  )}
                </div>
              )}
              <div className="p-3 rounded-lg bg-wine-50/70 dark:bg-slate-700/40 border border-wine-100 dark:border-slate-600">
                <p className="text-sm font-bold text-wine-900 dark:text-white">Escolha um modelo da loja</p>
                <p className="text-xs text-wine-ink dark:text-slate-300 mt-0.5">
                  As categorias, subcategorias, campos e checklists serão carregados do modelo escolhido.
                </p>
              </div>
              <div className="grid gap-2.5">
                {models.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedModelId(m.id);
                      setAnswers({});
                    }}
                    className="text-left p-3.5 rounded-lg border border-wine-100 dark:border-slate-600 hover:border-wine-600 hover:bg-wine-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">{m.name}</span>
                      <Badge color="green">v{m.version}</Badge>
                    </div>
                    {m.description && <p className="text-xs text-wine-ink dark:text-slate-300 mt-1">{m.description}</p>}
                  </button>
                ))}
                {models.length === 0 && (
                  <div className="p-4 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 flex items-start gap-3">
                    <AlertCircle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-sm text-amber-900 dark:text-amber-200">
                      <p className="font-bold">Ainda não há modelos disponíveis</p>
                      <p className="text-xs mt-1">Crie e publique um modelo em Configurações &gt; Produção sob medida.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-wine-50 dark:bg-slate-700/50 border border-wine-100 dark:border-slate-600">
                <div>
                  <span className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">Modelo selecionado</span>
                  <p className="font-bold text-sm">
                    {selectedModel.name} <span className="text-xs font-normal text-slate-500">v{selectedModel.version}</span>
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setSelectedModelId('')}>
                  Trocar modelo
                </Button>
              </div>

              <ModelFieldsRenderer
                model={selectedModel}
                answers={answers}
                onChange={(key, val) => setAnswers(prev => ({ ...prev, [key]: val }))}
              />

              <div className="space-y-2">
                <label className="text-xs font-bold uppercase">Referência Visual</label>
                <div className="flex items-center gap-4">
                  {visualReference && (
                    <div className="relative w-24 h-24 rounded border overflow-hidden group">
                      <img src={visualReference} alt="Ref" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setVisualReference('')}
                        className="absolute top-0 right-0 bg-red-500 text-white p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                  <label className="flex flex-col items-center justify-center w-32 h-24 border-2 border-wine-200 border-dashed rounded cursor-pointer hover:bg-wine-50 transition-colors">
                    {isUploading ? (
                      <Loader2 className="animate-spin text-wine-ink dark:text-wine-500" />
                    ) : (
                      <>
                        <Upload className="text-wine-400 mb-1" size={20} />
                        <span className="text-[10px] text-wine-ink dark:text-wine-500 font-bold">Enviar Foto</span>
                      </>
                    )}
                    <input type="file" className="hidden" accept={PRODUCT_IMAGE_ACCEPT} onChange={handleImageUpload} disabled={isUploading} />
                  </label>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase">Observações do Serviço</label>
                <textarea
                  className="w-full p-2 text-sm border rounded-lg h-20 bg-white dark:bg-slate-800 dark:border-slate-600 dark:text-white"
                  placeholder="Outros detalhes..."
                  value={observations}
                  onChange={e => setObservations(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2 animate-fade-in">
          <label className="text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider">Observações (Opcional)</label>
          <textarea
            className="w-full h-32 p-3 border border-wine-200 dark:border-slate-600 rounded-lg outline-none focus:ring-2 focus:ring-wine-500 text-black dark:text-white bg-white dark:bg-slate-700 placeholder-wine-300"
            placeholder={detailed ? 'Observações sobre a terceirização...' : 'Detalhes do serviço (medidas, materiais, prazos...)'}
            value={specs}
            onChange={e => setSpecs(e.target.value)}
          />
        </div>
      )}

      <Button
        onClick={handleSubmit}
        disabled={detailed && type === 'INTERNAL' && !canConfirmInternal}
        className="w-full mt-4 h-12 text-lg"
      >
        Confirmar Configuração
      </Button>
    </div>
  );
};
