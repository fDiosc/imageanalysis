# Análise de Integração: Image Analysis POC → Merx Agro MVP

**Data:** Fevereiro 2026  
**Contexto:** Avaliação técnica de viabilidade e benefícios da integração das capacidades desenvolvidas no POC de Image Analysis ao motor agronômico do Merx Agro MVP (Methodology V2)

---

## Sumário Executivo

**A integração faz total sentido e é altamente complementar.** Os dois sistemas atacam o mesmo problema (monitoramento agrícola e detecção de fenologia) por ângulos diferentes e complementares:

| Aspecto | Merx Agro MVP | Image Analysis POC |
|---------|---------------|---------------------|
| **Abordagem** | Algorítmica/determinística | IA multimodal (visual + numérica) |
| **Detecção** | Thresholds, regressões, GDD, balanço hídrico | Análise de imagens + séries temporais por Gemini |
| **Dados** | NDVI numérico (API Merx), radar (RVI), clima, solo | Imagens brutas (S2, S1, S3, Landsat) + stats CDSE |
| **Saída** | SOS, EOS, Peak, janela de colheita, confiança | Crop type, estágio fenológico, validação agronômica |
| **Força** | Precisão numérica, reproducibilidade, velocidade | Interpretação visual, detecção de anomalias, contexto |
| **Fraqueza** | Não "vê" a imagem real, pode errar com dados ruidosos | Custo por chamada, latência, potencial alucinação |

**A integração criaria um sistema de 3 camadas** onde a detecção algorítmica é validada e enriquecida por agentes de IA.

---

## 1. Mapa de Complementaridade

### 1.1 O que o Merx tem e o POC não tem

| Capacidade | Detalhes | Valor para Integração |
|-----------|---------|----------------------|
| **Balanço Hídrico** | ETc, ETr, déficit, excedente | ALTO — O POC não tem dados de estresse hídrico |
| **Soma Térmica (GDD)** | Acúmulo por cultura, projeção de maturidade | ALTO — O POC estima ciclo por NDVI sem GDD |
| **Precipitação** | Dados diários GPM, ajuste de colheita por chuva | ALTO — O POC ignora condições de colheita |
| **Dados de Solo** | Textura, retenção hídrica | MÉDIO — Contexto para os agentes |
| **ZARC** | Janela oficial de plantio por cultura/região/solo | ALTO — Validação institucional para datas |
| **Envelope Climático** | Bandas históricas tipo Bollinger | MÉDIO — Detecção de anomalias climáticas |
| **Feature Flags** | Configuração granular por workspace | ALTO — Controle de custos de IA por workspace |
| **Calibração local RVI→NDVI** | Modelo hyperlocal por talhão (SNAF) | ALTO — NDVI de radar muito mais preciso |
| **Fusão EOS** | NDVI + GDD + Balanço Hídrico | ALTO — O POC só usa NDVI para EOS |
| **Histórico de safras** | Comparação com safras anteriores | ALTO — Contexto temporal para os agentes |

### 1.2 O que o POC tem e o Merx não tem

| Capacidade | Detalhes | Valor para Integração |
|-----------|---------|----------------------|
| **Imagens brutas multisensor** | S2 True Color, NDVI visual, Radar RGB, Landsat, S3 | MUITO ALTO — Evidência visual que humanos e IA podem interpretar |
| **Análise visual por IA** | Gemini 3 Flash interpretando imagens de satélite | ALTO — Detecta nuvens, anomalias, padrões que algoritmos não veem |
| **Agente Curador** | Avaliação automatizada de qualidade de dados | ALTO — Filtra ruído antes da análise |
| **Agente Juiz (Agrônomo IA)** | Análise agronômica com constraints EMBRAPA | ALTO — Segunda opinião sobre fenologia |
| **Multi-sensor NDVI unificado** | S2 + Landsat com confidence scoring | MÉDIO — O Merx já tem S2, Landsat seria incremental |
| **Cropping de imagens** | Recorte por polígono no canvas | BAIXO — Funcionalidade de visualização |
| **Streaming SSE** | Progresso em tempo real | MÉDIO — UX para processos longos |
| **Custo de IA transparente** | Tokens e custo por chamada | ALTO — Controle financeiro essencial |

### 1.3 O que ambos tem (overlap)

| Capacidade | Merx | POC | Diferença |
|-----------|------|-----|-----------|
| **NDVI S2** | API Merx (numérico, pré-processado) | CDSE Statistical API (bruto) | Merx é mais processado/confiável |
| **Radar S1** | RVI via CDSE Statistical API | VV/VH via CDSE Process + Statistical API | Merx usa RVI, POC usa VV/VH direto |
| **Detecção de SOS/EOS** | Algorítmica (thresholds) | IA (Gemini interpreta curva) | Complementares |
| **Identificação de cultura** | Não faz (recebe como input) | IA tenta identificar pela curva NDVI | POC adiciona capacidade nova |
| **Token CDSE** | OAuth2 client_credentials | OAuth2 client_credentials | Pode compartilhar credenciais |

---

## 2. Arquitetura de Integração Proposta: 3 Camadas

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     CAMADA 1: DETECÇÃO ALGORÍTMICA                      │
│                     (Merx Methodology V2 - existente)                   │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  S2 NDVI ──→ Fenologia (SOS, Peak, EOS)                                │
│  S1 Radar ──→ RVI → Calibração → Fusão NDVI                            │
│  Clima ──→ GDD + Balanço Hídrico + Envelope                            │
│  Solo ──→ Retenção hídrica                                              │
│  ZARC ──→ Validação de janela de plantio                                │
│                                                                         │
│  OUTPUT: EOS_algoritmico, confiança, estágio, janela_colheita           │
│                                                                         │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│                     CAMADA 2: VALIDAÇÃO VISUAL (NOVA)                   │
│                     (Agente Curador - do POC)                           │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  RECEBE: Resultados algorítmicos + imagens brutas do período            │
│                                                                         │
│  FAZ:                                                                   │
│  • Avalia qualidade das imagens disponíveis                             │
│  • Verifica se dados NDVI são consistentes com imagens visuais          │
│  • Detecta problemas que algoritmos não pegam:                          │
│    - Colheita parcial (parte do talhão já colhida)                      │
│    - Replantio parcial                                                  │
│    - Invasão de pragas/doenças (manchas no talhão)                      │
│    - Queimadas ou desastres                                             │
│    - Nuvens que passaram pelo filtro SCL                                │
│  • Seleciona melhores imagens para evidência                            │
│                                                                         │
│  OUTPUT: data_quality_report, visual_anomalies[], best_evidence_images  │
│                                                                         │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│                     CAMADA 3: ANÁLISE AGRONÔMICA IA (NOVA)              │
│                     (Agente Juiz - do POC, enriquecido)                 │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  RECEBE:                                                                │
│  • Resultados algorítmicos da Camada 1 (EOS, confiança, GDD, etc.)     │
│  • Relatório de qualidade da Camada 2 (anomalias visuais)              │
│  • Imagens curadas pela Camada 2                                        │
│  • Dados adicionais do Merx (precipitação, balanço hídrico, solo)      │
│  • ZARC da região                                                       │
│  • Série temporal NDVI fusionada (óptico+radar)                         │
│                                                                         │
│  FAZ:                                                                   │
│  • VALIDA ou QUESTIONA as projeções algorítmicas                        │
│  • Identifica a cultura (se não informada)                              │
│  • Fornece segunda opinião sobre estágio fenológico                     │
│  • Avalia riscos com contexto visual                                    │
│  • Gera recomendações contextualizadas                                  │
│                                                                         │
│  OUTPUT: ai_validation, crop_type, anomaly_alerts[], recommendations[]  │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Dados Adicionais que Enviaríamos ao Modelo

### 3.1 Dados do Merx que ENRIQUECEM o prompt do Juiz

O grande diferencial da integração é que o Agente Juiz receberia **muito mais contexto** do que no POC isolado:

| Dado Merx | O que muda no prompt | Impacto na Análise |
|-----------|---------------------|-------------------|
| **GDD acumulado** | "O talhão acumulou 1150 de 1300 GDD para soja (88%)" | Permite estimar maturidade sem depender só de NDVI |
| **Balanço hídrico** | "Déficit hídrico acumulado: 75mm nos últimos 21 dias (SEVERO)" | Explica senescência acelerada, ajusta projeção EOS |
| **Precipitação recente** | "Choveu 45mm nos últimos 7 dias" | Indica risco de atraso de colheita por umidade |
| **ZARC** | "Janela de plantio ZARC: 21/09 a 10/02 (soja, Sorriso/MT)" | Validação institucional das datas estimadas |
| **Histórico NDVI** | "Nas 3 safras anteriores, EOS ocorreu em: 15/02, 20/02, 12/02" | Baseline para comparação |
| **Fusão NDVI (óptico+radar)** | Série temporal sem gaps, com qualidade por ponto | Curva mais completa e confiável |
| **EOS algorítmico** | "O sistema algorítmico projeta EOS para 18/02/2026 (conf: 75%)" | A IA valida ou questiona |
| **Calibração RVI local** | "Modelo local RVI→NDVI: R²=0.89 (15 pares)" | Radar pontos com maior confiança |
| **Solo** | "Solo argiloso, alta retenção de água" | Contexto para balanço hídrico |
| **Fenologia algorítmica** | "SOS: 22/10, Peak: 0.91 em 28/12, taxa declínio: 0.8%/pt" | Dados precisos que a IA não precisa recalcular |

### 3.2 Novo Prompt Integrado (Exemplo)

O prompt do Juiz ficaria significativamente mais rico:

```
Você é um agrônomo sênior. Sua tarefa é VALIDAR e ENRIQUECER a análise algorítmica
do talhão usando as imagens de satélite e dados adicionais.

## RESULTADOS ALGORÍTMICOS (Camada 1)
- Cultura informada: SOJA
- Data de plantio: 22/10/2025
- SOS detectado: 03/11/2025 (NDVI cruzou 0.28 ascendente)
- Peak NDVI: 0.91 em 28/12/2025
- EOS projetado: 18/02/2026 (confiança: 75%)
- Estágio atual: ENCHIMENTO DE GRÃOS (GDD 88%, NDVI em declínio lento)
- Método EOS: Fusão (NDVI + GDD convergentes, diferença < 4 dias)

## SOMA TÉRMICA (GDD)
- T_base: 10°C
- GDD acumulado: 1150 / 1300 (88.5%)
- GDD médio recente (últimos 14 dias): 18.2 GDD/dia
- Projeção GDD para 100%: 8 dias → 19/02/2026
- GDD até floração: 700 (atingido em 10/12/2025)

## BALANÇO HÍDRICO
- Déficit acumulado (30 dias): 45mm
- Dias de estresse (últimos 30 dias): 12
- Nível: MODERADO
- Ajuste EOS por estresse: -3 dias
- ETc média: 5.2 mm/dia
- ETr média: 4.1 mm/dia

## PRECIPITAÇÃO
- Precipitação últimos 7 dias: 35mm
- Risco de qualidade: ALTO (chuva moderada sobre grãos em enchimento)
- Atraso recomendado de colheita: 5-7 dias

## ZARC (Sorriso/MT - Soja)
- Janela de plantio: 21/09/2025 a 10/02/2026
- Risco no plantio (22/10): 20 (IDEAL)
- Status: Dentro da janela ideal

## SOLO
- Textura: Argilosa
- Retenção de água: ALTA

## HISTÓRICO DE SAFRAS
- Safra 2024/25: EOS em 15/02/2025 (safra normal)
- Safra 2023/24: EOS em 20/02/2024 (seca moderada)
- Safra 2022/23: EOS em 12/02/2023 (safra precoce)
- Média histórica: 16/02

## SÉRIE TEMPORAL NDVI FUSIONADA (óptico + radar)
[tabela com qualidade por ponto: óptico=1.0, radar=0.85, interpolado=0.5]

## ANOMALIAS VISUAIS (relatório do Curador)
- 2025-12-15: Mancha escura no quadrante NE do talhão (possível encharcamento)
- 2026-01-10: Heterogeneidade na senescência (parte N mais adiantada)

## IMAGENS DE SATÉLITE (curadas pelo Curador)
[imagens base64 com metadados]

## SUA TAREFA
1. A projeção algorítmica de EOS (18/02/2026) é consistente com as imagens?
2. O estágio fenológico detectado confere com o visual?
3. Existem riscos visuais que os algoritmos não detectaram?
4. A precipitação recente pode atrasar a colheita?
5. Recomendações operacionais considerando TODOS os dados acima.

## FORMATO DE RESPOSTA
{
  "algorithmicValidation": {
    "eosAgreement": "CONFIRMADO" | "QUESTIONADO" | "REJEITADO",
    "eosAdjustedDate": "YYYY-MM-DD ou null",
    "eosAdjustmentReason": "explicação se ajustou",
    "stageAgreement": true/false,
    "stageComment": "..."
  },
  "visualFindings": [
    {
      "type": "PARCIAL_HARVEST" | "DISEASE" | "FLOOD" | "REPLANTING" | ...,
      "severity": "LOW" | "MEDIUM" | "HIGH",
      "description": "...",
      "affectedArea": "estimativa percentual"
    }
  ],
  "harvestReadiness": {
    "isReady": false,
    "estimatedDate": "YYYY-MM-DD",
    "delayRisk": "NONE" | "RAIN" | "MOISTURE" | "MATURITY",
    "delayDays": 0
  },
  "riskAssessment": {
    "overall": "BAIXO" | "MODERADO" | "ALTO" | "CRITICO",
    "climatic": "...",
    "phytosanitary": "...",
    "operational": "..."
  },
  "recommendations": ["..."],
  "confidence": 0-100
}
```

---

## 4. Interação entre Detecções Algorítmicas vs Análise dos Agentes

### 4.1 Modelo de Validação em Cascata

```
ALGORITMO calcula EOS = 18/02 (confiança 75%)
    │
    ▼
CURADOR avalia imagens do período
    │ "Imagens de jan-fev mostram senescência desigual no talhão"
    │ "Anomalia visual: quadrante NE mais verde que o resto"
    ▼
JUIZ recebe TUDO e decide:
    │
    ├── CENÁRIO A: "CONFIRMADO"
    │   "EOS 18/02 é consistente com as imagens. O NDVI em declínio
    │    visível nas imagens de 01/02 e 05/02 confirma senescência
    │    ativa. A heterogeneidade NE é normal (<10% da área)."
    │   → Sistema usa EOS algorítmico SEM alteração
    │   → Confiança AUMENTA para 85% (validação visual)
    │
    ├── CENÁRIO B: "QUESTIONADO"
    │   "As imagens sugerem que a senescência está mais lenta que o
    │    projetado. O NDVI visual de 05/02 ainda mostra verde intenso
    │    em >50% do talhão. Sugiro EOS = 25/02 (+7 dias)."
    │   → Sistema apresenta ambas as datas ao usuário
    │   → Badge: "IA sugere ajuste de +7 dias"
    │   → Confiança MANTÉM ou REDUZ
    │
    └── CENÁRIO C: "REJEITADO"
        "As imagens mostram que o talhão foi parcialmente colhido
         entre 01/02 e 05/02 (quadrante S já colhido). O algoritmo
         não detectou porque a média NDVI mascarou a colheita parcial."
        → Sistema emite ALERTA
        → Badge: "IA detectou colheita parcial em andamento"
        → Confiança da projeção algorítmica: INVALIDA
```

### 4.2 Regras de Interação

| Situação | Algoritmo | IA | Decisão Final |
|----------|-----------|-----|---------------|
| Convergência (diferença < 5 dias) | EOS = 18/02 | EOS ≈ 20/02 | Média ponderada, confiança ++  |
| Divergência moderada (5-14 dias) | EOS = 18/02 | EOS ≈ 28/02 | Apresentar ambos, flag de revisão |
| Divergência forte (> 14 dias) | EOS = 18/02 | EOS ≈ 10/03 | Alerta, revisão obrigatória |
| IA detecta anomalia visual | Normal | Colheita parcial | Alerta imediato ao operador |
| Dados insuficientes para IA | EOS = 18/02 | Inconclusivo | Usar apenas algorítmico |
| Algoritmo sem confiança | EOS = ? (conf < 40%) | EOS ≈ 25/02 | Usar IA como fonte primária |

### 4.3 Score de Confiança Combinado

```typescript
function calculateCombinedConfidence(
  algorithmic: { eos: Date, confidence: number },
  aiValidation: { agreement: 'CONFIRMED' | 'QUESTIONED' | 'REJECTED', aiConfidence: number }
): number {
  const baseConfidence = algorithmic.confidence;
  
  switch (aiValidation.agreement) {
    case 'CONFIRMED':
      // IA confirma → boost de até +15 pontos
      return Math.min(95, baseConfidence + 15 * (aiValidation.aiConfidence / 100));
    
    case 'QUESTIONED':
      // IA questiona → reduz proporcionalmente
      return Math.max(30, baseConfidence - 10);
    
    case 'REJECTED':
      // IA rejeita → confiança cai drasticamente
      return Math.max(15, baseConfidence * 0.4);
  }
}
```

### 4.4 Quando Acionar os Agentes

Não é necessário (nem economicamente viável) rodar os agentes de IA em TODA atualização. Regras sugeridas:

| Trigger | Quando | Modelo Curador | Modelo Juiz |
|---------|--------|----------------|-------------|
| **Processamento inicial** | Primeiro processamento do talhão | Flash-Lite | Flash 3 |
| **Mudança significativa de EOS** | EOS muda > 5 dias entre processamentos | Flash-Lite | Flash 3 |
| **Confiança baixa** | Confiança algorítmica < 50% | Flash-Lite | Flash 3 |
| **Pré-colheita** | NDVI em declínio E GDD > 85% | Flash-Lite | Flash 3 |
| **Anomalia detectada** | NDVI cai > 20% em < 10 dias | Flash 3 | Flash 3 |
| **Sob demanda** | Usuário clica "Validar com IA" | Flash-Lite | Flash 3 |
| **Reprocessamento periódico** | A cada 2 semanas | Flash-Lite | Flash 3 |

**Custo estimado por execução completa:** ~$0.03-0.07 (baseado nos dados do POC)

---

## 5. Benefícios Esperados

### 5.1 Benefícios Quantitativos

| Métrica | Só Algorítmico (atual) | Com Integração IA | Melhoria |
|---------|----------------------|-------------------|----------|
| **Precisão EOS** | ±7-10 dias | ±3-5 dias (estimado) | +40-50% |
| **Detecção de anomalias** | Apenas por thresholds NDVI | Visual + numérica + contextual | +300% |
| **Identificação de cultura** | Não faz (input manual) | Automática por IA | Novo |
| **Detecção de colheita parcial** | Não detecta | IA identifica por imagem | Novo |
| **Validação de dados ruidosos** | Interpolação automática | Curador filtra + valida | +significativo |
| **Confiança das projeções** | Baseada em 3-4 fontes | Baseada em 6+ fontes + validação visual | +20-30% |

### 5.2 Benefícios Qualitativos

1. **Segunda opinião automatizada** — O sistema algorítmico nunca erra da mesma forma que a IA. A combinação reduz falsos positivos/negativos de ambos.

2. **Detecção de problemas invisíveis a algoritmos** — Doenças, pragas, encharcamento localizado, fogo, invasão de ervas — tudo isso altera a imagem mas pode não alterar o NDVI médio do talhão significativamente.

3. **Transparência para o usuário** — "O algoritmo projeta colheita para 18/02. A IA analisou 45 imagens de satélite e **confirmou** esta projeção com 85% de confiança."

4. **Redução de dependência humana** — Hoje um agrônomo precisa olhar imagens manualmente para validar. O Curador + Juiz automatizam parte desse trabalho.

5. **Evidência visual para decisão** — Mostrar ao operador logístico as imagens reais do campo antes da decisão de mobilizar caminhões.

6. **Identificação de replantio** — O POC pode detectar visualmente quando houve replantio (queda seguida de nova subida de NDVI), algo que o algoritmo pode confundir com ruído de nuvens.

### 5.3 Benefícios para Templates Existentes

| Template | Benefício com Integração |
|----------|-------------------------|
| **Logístico** | IA valida EOS e data de colheita com evidência visual. Risco de chuva contextualizado. Detecção de colheita parcial (logística precisa ajustar em tempo real). |
| **Crédito** | Imagens como evidência de garantia ("a safra está em bom estado visual"). Detecção de estresse hídrico visível. IA-generated credit risk score com evidência. |
| **Risco** | Anomalias visuais alimentam a matriz de risco. Risco fitossanitário pode ser avaliado por imagem. Contexto muito mais rico para cada categoria de risco. |

---

## 6. Roadmap de Integração

### Fase 1: Fundação (1-2 semanas)

**Objetivo:** Integrar o módulo de busca de imagens CDSE ao Merx Agro MVP.

- [ ] Mover `lib/cdse.ts` (Process API, Statistical API) para o Merx
- [ ] Mover `lib/evalscripts.ts` (compartilhar evalscripts)
- [ ] Adicionar feature flag `enableAIValidation` por workspace
- [ ] Adicionar feature flag `aiValidationModel` (Flash-Lite vs Flash 3)
- [ ] Adicionar campos ao schema: `aiValidation`, `aiConfidence`, `aiVisualAlerts`
- [ ] Compartilhar credenciais CDSE existentes (já usadas pelo sentinel1.service.ts)

### Fase 2: Curador Integrado (1-2 semanas)

**Objetivo:** O Curador avalia imagens e produz relatório de qualidade visual.

- [ ] Adaptar `server/agents/curator.ts` para receber dados do Merx como contexto
- [ ] Enriquecer o prompt do Curador com dados Merx (GDD, balanço hídrico, fenologia)
- [ ] Integrar busca de imagens no fluxo de processamento do talhão
- [ ] Armazenar relatório de curadoria no banco (campo JSON no AgroData)
- [ ] Feature flag para curadoria automática vs sob demanda

### Fase 3: Juiz Integrado (1-2 semanas)

**Objetivo:** O Juiz valida/questiona as projeções algorítmicas.

- [ ] Adaptar `server/agents/judge.ts` para receber resultados algorítmicos
- [ ] Novo prompt de "validação" (não análise completa, mais focado)
- [ ] Implementar lógica de CONFIRMADO/QUESTIONADO/REJEITADO
- [ ] Calcular confiança combinada (algorítmica + IA)
- [ ] Integrar resultado na UI dos templates (Logístico, Crédito, Risco)

### Fase 4: UI e UX (1 semana)

**Objetivo:** Mostrar validação IA na interface existente.

- [ ] Badge "Validado por IA" / "IA sugere ajuste" no relatório
- [ ] Seção colapsível com evidências visuais (thumbnails de imagens curadas)
- [ ] Alertas visuais quando IA detecta anomalias
- [ ] Botão "Validar com IA" para execução sob demanda
- [ ] Mostrar custo da validação IA na interface

### Fase 5: Automação (1 semana)

**Objetivo:** Triggers automáticos para validação IA.

- [ ] Integrar no fluxo de reprocessamento (analysis-queue)
- [ ] Triggers baseados em mudança de EOS, confiança baixa, pré-colheita
- [ ] Rate limiting e controle de custos por workspace
- [ ] Dashboard de custos de IA

---

## 7. Riscos e Mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|-------|--------------|---------|-----------|
| **Custo elevado de IA** | Média | Alto | Flash-Lite para Curador, triggers seletivos, feature flag por workspace |
| **Latência** | Alta | Médio | Execução assíncrona, resultado não bloqueia UI |
| **Alucinação da IA** | Média | Alto | O algoritmo é a fonte primária, IA só valida. Constraints no prompt. |
| **Rate limiting CDSE** | Média | Médio | Staggered fetching já implementado no POC, cache de imagens |
| **Disponibilidade de imagens** | Alta (nuvens) | Médio | Graceful degradation: se sem imagens, usar só algorítmico |
| **Complexidade de manutenção** | Média | Médio | Feature flags permitem desligar IA sem impacto |

---

## 8. Estimativa de Custos por Talhão

### Cenário: 1 talhão, 1 execução completa

| Fase | Imagens | Tokens (est.) | Custo Curador (Flash-Lite) | Custo Juiz (Flash 3) |
|------|---------|---------------|---------------------------|---------------------|
| Fetch imagens | ~30-60 | — | — | — |
| Curador | 30-60 imagens | ~100-150K input, ~3K output | $0.010-0.016 | — |
| Juiz | 20-40 curadas | ~80-120K input, ~3K output | — | $0.040-0.069 |
| **Total** | | | | **$0.05-0.085** |

### Cenário: 100 talhões/mês, validação quinzenal

```
100 talhões × 2 execuções/mês × $0.07/execução = $14/mês em IA
```

**Comparação:** Um agrônomo consultando imagens manualmente custa ordens de magnitude a mais.

---

## 9. Conclusão

A integração é **fortemente recomendada** pelas seguintes razões:

1. **Os sistemas são complementares, não redundantes** — O Merx traz precisão numérica, dados climáticos e hídricos; o POC traz interpretação visual e validação por IA.

2. **O custo é viável** — ~$14/mês para 100 talhões, com potencial de redução usando Flash-Lite.

3. **O valor é imediato** — Detectar uma colheita parcial não informada ou uma anomalia fitossanitária precocemente pode evitar prejuízos de milhares de reais por talhão.

4. **A arquitetura de 3 camadas é resiliente** — Se a IA falhar, o sistema funciona perfeitamente só com a camada algorítmica (graceful degradation do Merx já é robusto).

5. **O framework agentico já está pronto** — O POC desenvolveu e testou o pipeline Curador + Juiz com batching, SSE, cost reporting, e error handling.

**Recomendação: Iniciar pela Fase 1 (Fundação) aproveitando que as credenciais CDSE já existem no Merx e o código do POC está funcional.**

---

*Documento gerado em: Fevereiro 2026*
