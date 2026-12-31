import React, { useState, useEffect, useMemo } from 'react';
import { Product } from '../types';
import { Button, Badge, alertDialog, confirmDialog } from './UI';
import { Upload, Trash2, Loader2, AlertCircle } from 'lucide-react';
import { useStore } from '../contexts/StoreContext';
import { uploadProductImage, PRODUCT_IMAGE_ACCEPT } from '../lib/productImage';
import { useCustomProductionModels } from '../lib/useCustomProductionModels';
import {
  ConfigModel,
  CustomProductionAnswers,
  ModelFieldsRenderer,
  ModelsLoadStatus,
  buildModelSnapshot,
  cleanLegacyChecklistText,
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
  /** Só escolha de modelo publicado, sem a opção "Terceirizado" (item avulso da venda). */
  modelOnly?: boolean;
  onConfirm: (type: 'INTERNAL' | 'OUTSOURCED', specs: string) => void;
}

export interface ServiceFormDraft {
  type: 'INTERNAL' | 'OUTSOURCED';
  specs: string;
  selectedModelId: string;
  /** Snapshot gravado no orçamento: mostra o modelo mesmo quando ele não está mais publicado (ex.: editado para rascunho). */
  snapshotModel: ConfigModel | null;
  answers: CustomProductionAnswers;
  visualReference: string;
  observations: string;
  legacyCustomSpecs: LegacyCustomSpecs | null;
}

const isModelSnapshot = (value: unknown): value is ConfigModel =>
  !!value && typeof value === 'object' && Array.isArray((value as ConfigModel).blocks);

/** Estado inicial do formulário a partir do JSON já salvo no serviço. Função pura: sem efeitos colaterais. */
export const draftFromSpecs = (initialSpecs: string | undefined, detailed: boolean): ServiceFormDraft => {
  const blank: ServiceFormDraft = {
    type: detailed ? 'INTERNAL' : 'OUTSOURCED',
    specs: '',
    selectedModelId: '',
    snapshotModel: null,
    answers: {},
    visualReference: '',
    observations: '',
    legacyCustomSpecs: null,
  };
  if (!initialSpecs) return blank;
  try {
    const parsed = JSON.parse(initialSpecs);
    if (typeof parsed === 'object' && parsed !== null) {
      if (detailed && parsed.custom && parsed.modelId) {
        const hasSnapshot = isModelSnapshot(parsed.modelSnapshot);
        return {
          ...blank,
          type: 'INTERNAL',
          selectedModelId: String(parsed.modelId),
          snapshotModel: hasSnapshot ? parsed.modelSnapshot : null,
          // Sem snapshot (orçamento antigo) mostra o resumo salvo se o modelo sair da lista.
          legacyCustomSpecs: hasSnapshot ? null : {
            description: parsed.description,
            measures: parsed.measures,
            material: parsed.material,
            modelName: parsed.modelName,
            observations: parsed.observations,
            visualReference: parsed.visualReference,
          },
          answers: parsed.answers || {},
          visualReference: parsed.visualReference || '',
          observations: parsed.observations || '',
        };
      }
      if (detailed && parsed.custom) {
        return {
          ...blank,
          type: 'INTERNAL',
          legacyCustomSpecs: {
            description: parsed.description,
            measures: parsed.measures,
            material: parsed.material,
            modelName: parsed.modelName,
            observations: parsed.observations,
            visualReference: parsed.visualReference,
          },
          observations: parsed.observations || '',
          visualReference: parsed.visualReference || '',
        };
      }
      if (detailed) {
        return {
          ...blank,
          type: 'INTERNAL',
          observations: parsed.observations || '',
          visualReference: parsed.visualReference || '',
        };
      }
      // Módulo desligado: o JSON salvo continua no textarea. Sem isso, digitar apagaria os dados sem aviso.
      return { ...blank, specs: initialSpecs };
    }
    return { ...blank, specs: initialSpecs, type: 'OUTSOURCED' };
  } catch {
    return { ...blank, specs: initialSpecs, type: 'OUTSOURCED' };
  }
};

/** Há alguma resposta preenchida? Usado para pedir confirmação antes de trocar de modelo. */
export const hasAnswerValues = (answers: CustomProductionAnswers): boolean =>
  Object.values(answers).some(v => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && v.length === 0));

export const ServiceConfigForm: React.FC<ServiceConfigFormProps> = ({ item, initialSpecs, modelOnly = false, onConfirm }) => {
  const { isModuleEnabled, activeStore } = useStore();
  // "Por produção" só aparece quando o módulo Produção sob medida está ativo para a loja.
  const detailed = isModuleEnabled('custom_production');
  const [init] = useState(() => draftFromSpecs(initialSpecs, detailed));
  const [draftType, setType] = useState<'INTERNAL' | 'OUTSOURCED'>(init.type);
  const type = modelOnly ? 'INTERNAL' : draftType;
  const [specs, setSpecs] = useState(init.specs);
  const { models: storeModels, loading: loadingModels, error: modelsError, reload: reloadModels } =
    useCustomProductionModels(detailed ? activeStore?.id : undefined);
  const models = useMemo(() => (storeModels as ConfigModel[]).filter(m => m.status === 'PUBLICADO'), [storeModels]);
  const [selectedModelId, setSelectedModelId] = useState(init.selectedModelId);
  const [snapshotModel, setSnapshotModel] = useState<ConfigModel | null>(init.snapshotModel);
  const [answers, setAnswers] = useState<CustomProductionAnswers>(init.answers);
  const [visualReference, setVisualReference] = useState(init.visualReference);
  const [observations, setObservations] = useState(init.observations);
  const [legacyCustomSpecs, setLegacyCustomSpecs] = useState<LegacyCustomSpecs | null>(init.legacyCustomSpecs);
  const [isUploading, setIsUploading] = useState(false);

  // Efeito de troca de loja. Roda também na montagem, antes do efeito do initialSpecs, que reaplica o rascunho.
  useEffect(() => {
    setSelectedModelId('');
    setSnapshotModel(null);
    setAnswers({});
    setVisualReference('');
    setObservations('');
    setLegacyCustomSpecs(null);
  }, [activeStore?.id]);

  // Sempre aplica o rascunho do serviço atual, inclusive vazio: nada de dados do serviço anterior.
  useEffect(() => {
    const draft = draftFromSpecs(initialSpecs, detailed);
    setType(draft.type);
    setSpecs(draft.specs);
    setSelectedModelId(draft.selectedModelId);
    setSnapshotModel(draft.snapshotModel);
    setAnswers(draft.answers);
    setVisualReference(draft.visualReference);
    setObservations(draft.observations);
    setLegacyCustomSpecs(draft.legacyCustomSpecs);
  }, [initialSpecs, detailed]);

  // Modelo publicado da loja tem prioridade; senão usa o snapshot salvo no orçamento.
  const liveModel = models.find(m => m.id === selectedModelId);
  const selectedModel = liveModel ?? (snapshotModel && snapshotModel.id === selectedModelId ? snapshotModel : undefined);

  const chooseModel = async (modelId: string) => {
    if (hasAnswerValues(answers)) {
      const ok = await confirmDialog('Trocar de modelo apaga as respostas já preenchidas. Deseja continuar?', {
        title: 'Trocar modelo',
        confirmLabel: 'Trocar',
      });
      if (!ok) return;
    }
    setSelectedModelId(modelId);
    setSnapshotModel(null);
    setAnswers({});
  };
  const requiredFields = useMemo(() => collectRequiredFields(selectedModel), [selectedModel]);
  const canConfirmInternal =
    !!selectedModel &&
    requiredFields.every(field => isAnswerFilled(field, answers[field.id]));

  // Orçamento legado com modelo fora da lista e sem snapshot: só pode ser reconfirmado sem alterações.
  const baseDraft = useMemo(() => draftFromSpecs(initialSpecs, detailed), [initialSpecs, detailed]);
  const legacyUnchanged =
    type === 'INTERNAL' &&
    !selectedModel &&
    !!baseDraft.legacyCustomSpecs &&
    observations === baseDraft.observations &&
    visualReference === baseDraft.visualReference;

  // Trocar para terceirizado descarta os dados de produção (o texto de terceirização começa vazio).
  const chooseType = async (next: 'INTERNAL' | 'OUTSOURCED') => {
    if (next === type) return;
    if (next === 'OUTSOURCED' && type === 'INTERNAL') {
      const hasInternalData =
        !!selectedModel || !!legacyCustomSpecs || hasAnswerValues(answers) || !!visualReference || observations.trim().length > 0;
      if (hasInternalData) {
        const ok = await confirmDialog('Trocar para terceirizado descarta os dados de produção preenchidos. Deseja continuar?', {
          title: 'Trocar para terceirizado',
          confirmLabel: 'Trocar',
        });
        if (!ok) return;
      }
    }
    setType(next);
  };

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
      if (modelOnly) return; // sem o módulo não há modelo para confirmar
      onConfirm('OUTSOURCED', specs || initialSpecs || '');
      return;
    }
    if (type === 'INTERNAL') {
      if (!selectedModel && legacyUnchanged && initialSpecs) {
        // Reconfirmação sem alterações: regrava o JSON original.
        onConfirm('INTERNAL', initialSpecs);
        return;
      }
      if (!selectedModel) {
        alertDialog(
          legacyCustomSpecs
            ? 'Para alterar este orçamento, escolha um modelo publicado da loja. Sem alterações, use "Confirmar Configuração".'
            : 'Escolha um modelo publicado da loja antes de confirmar.'
        );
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
          modelSnapshot: buildModelSnapshot(selectedModel, answers),
          answers,
          visualReference: visualReference || undefined,
          observations: observations.trim() || undefined,
        })
      );
      return;
    }
    onConfirm('OUTSOURCED', specs);
  };

  const legacyDescription = cleanLegacyChecklistText(legacyCustomSpecs?.description || '').trim();

  return (
    <div className="space-y-4 max-h-[80vh] overflow-y-auto p-1 custom-scrollbar">
      <div className="p-3 bg-wine-50 dark:bg-slate-700/50 rounded border border-wine-100 dark:border-slate-600">
        <h4 className="font-bold text-wine-900 dark:text-white">{item.name}</h4>
        <p className="text-xs text-wine-ink dark:text-slate-300">Defina os detalhes da Ordem de Serviço:</p>
      </div>

      {detailed && !modelOnly && (
        <div className="grid grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => chooseType('INTERNAL')}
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
            onClick={() => chooseType('OUTSOURCED')}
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
                  {legacyDescription && (
                    <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-line">
                      <span className="font-semibold">Descrição:</span> {legacyDescription}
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
                  Os blocos, campos e checklists serão carregados do modelo escolhido.
                </p>
              </div>
              <div className="grid gap-2.5">
                {models.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => chooseModel(m.id)}
                    className="text-left p-3.5 rounded-lg border border-wine-100 dark:border-slate-600 hover:border-wine-600 hover:bg-wine-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">{m.name}</span>
                      <Badge color="green">v{m.version}</Badge>
                    </div>
                    {m.description && <p className="text-xs text-wine-ink dark:text-slate-300 mt-1">{m.description}</p>}
                  </button>
                ))}
                <ModelsLoadStatus loading={loadingModels} error={modelsError} onRetry={reloadModels} />
                {!loadingModels && !modelsError && models.length === 0 && (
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
        disabled={detailed && type === 'INTERNAL' && !canConfirmInternal && !legacyUnchanged}
        className="w-full mt-4 h-12 text-lg"
      >
        Confirmar Configuração
      </Button>
    </div>
  );
};
