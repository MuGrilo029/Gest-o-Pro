// Exemplo do contrato 078 (copiado de gestao-pro-analise/contrato-dashboard-financeiro-exemplo.json).
export default {
  "churn": {
    "taxa_pct": {
      "valor": null,
      "motivo": "Não há foto dos pagantes no início do período. Vencimento sem renovação não é registrado no log.",
      "sem_dado": true
    },
    "encerradas_no_periodo": {
      "valor": 0,
      "motivo": null,
      "sem_dado": false
    }
  },
  "trials": {
    "ativos": 0,
    "vencem_em_7_dias": 0
  },
  "periodo": {
    "de": "2026-01-01",
    "ate": "2026-12-02"
  },
  "pagantes": {
    "por_plano": [
      {
        "plano": "inicio",
        "motivo": null,
        "rotulo": "Início",
        "sem_dado": false,
        "quantidade": 1,
        "mrr_centavos": 4900
      },
      {
        "plano": "crescimento",
        "motivo": "Nenhuma loja paga neste plano.",
        "rotulo": "Crescimento",
        "sem_dado": true,
        "quantidade": 0,
        "mrr_centavos": 0
      },
      {
        "plano": "avancado",
        "motivo": "Nenhuma loja paga neste plano.",
        "rotulo": "Avançado",
        "sem_dado": true,
        "quantidade": 0,
        "mrr_centavos": 0
      },
      {
        "plano": "customizado",
        "motivo": "Nenhuma loja paga neste plano.",
        "rotulo": "Personalizado",
        "sem_dado": true,
        "quantidade": 0,
        "mrr_centavos": 0
      }
    ],
    "quantidade": {
      "valor": 1,
      "motivo": null,
      "sem_dado": false
    },
    "planos_legados_fora_dos_numeros": 1
  },
  "recebido": {
    "origem": "registrado_manualmente",
    "por_mes": [
      {
        "mes": "2026-01",
        "centavos": 0
      },
      {
        "mes": "2026-02",
        "centavos": 0
      },
      {
        "mes": "2026-03",
        "centavos": 0
      },
      {
        "mes": "2026-04",
        "centavos": 0
      },
      {
        "mes": "2026-05",
        "centavos": 0
      },
      {
        "mes": "2026-06",
        "centavos": 0
      },
      {
        "mes": "2026-07",
        "centavos": 0
      },
      {
        "mes": "2026-08",
        "centavos": 0
      },
      {
        "mes": "2026-09",
        "centavos": 0
      },
      {
        "mes": "2026-10",
        "centavos": 0
      },
      {
        "mes": "2026-11",
        "centavos": 0
      },
      {
        "mes": "2026-12",
        "centavos": 0
      }
    ],
    "total_centavos": {
      "valor": 0,
      "motivo": "Nenhum pagamento registrado neste período. Os pagamentos entram aqui quando você os registra.",
      "sem_dado": true
    }
  },
  "atrasados": {
    "faixas": [
      {
        "faixa": "1-7",
        "quantidade": 0
      },
      {
        "faixa": "8-30",
        "quantidade": 0
      },
      {
        "faixa": "mais de 30",
        "quantidade": 0
      }
    ],
    "quantidade": {
      "valor": 0,
      "motivo": "Nenhuma loja atrasada.",
      "sem_dado": true
    },
    "mrr_centavos": 0,
    "inadimplencia_pct": {
      "nota": "Atrasados ÷ (pagantes + atrasados).",
      "valor": 0,
      "motivo": null,
      "sem_dado": false
    }
  },
  "gerado_em": "2026-12-02T22:21:48.056+00:00",
  "suspensos": {
    "suspensas_pelo_admin": 0,
    "encerradas_ou_vencidas": 0
  },
  "mrr_centavos": {
    "nota": "Assinatura mensal. Anual fora do cálculo por enquanto. Trial fora.",
    "valor": 4900,
    "motivo": null,
    "sem_dado": false
  },
  "novos_pagantes": {
    "valor": 0,
    "motivo": null,
    "sem_dado": false
  },
  "base_por_situacao": {
    "itens": [
      {
        "situacao": "pagante",
        "quantidade": 1
      },
      {
        "situacao": "atrasada",
        "quantidade": 0
      },
      {
        "situacao": "teste_ativo",
        "quantidade": 0
      },
      {
        "situacao": "teste_vencido",
        "quantidade": 0
      },
      {
        "situacao": "suspensa",
        "quantidade": 0
      },
      {
        "situacao": "encerrada",
        "quantidade": 0
      },
      {
        "situacao": "outra",
        "quantidade": 1
      }
    ],
    "total": 2
  },
  "previsao_proximo_mes": {
    "mes": "2027-01",
    "nota": "Previsão: vale se as lojas renovarem. Não é recebimento.",
    "quantidade": 0,
    "mrr_centavos": 0
  },
  "ticket_medio_centavos": {
    "valor": 4900,
    "motivo": null,
    "sem_dado": false
  },
  "no_limite_de_vendedores": {
    "quantidade": 0
  },
  "lojas_de_teste_excluidas": 0,
  "conversao_trial_para_pago": {
    "taxa_pct": {
      "valor": null,
      "motivo": "Não há registro de quantas lojas estavam em teste no início do período.",
      "sem_dado": true
    },
    "lojas_convertidas": {
      "valor": 0,
      "motivo": null,
      "sem_dado": false
    }
  },
  "renovacoes_proximos_30_dias": {
    "quantidade": 0,
    "mrr_centavos": 0
  }
} as const;
