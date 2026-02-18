# Talhonamento por Variância Temporal NDVI

## Documento de Implementação para Serviço de Detecção de Talhão Efetivo

**Versão:** 1.0  
**Data:** Fevereiro 2026  
**Origem:** POC Image Analysis (Merxlabs)  
**Validado em:** Campos agrícolas do Cerrado (MT, GO, PR) com áreas de 50-500 ha

---

## Índice

1. [Problema e Caso de Uso](#1-problema-e-caso-de-uso)
2. [Princípio Científico](#2-princípio-científico)
3. [Arquitetura Recomendada](#3-arquitetura-recomendada)
4. [Pipeline Completo](#4-pipeline-completo)
5. [Etapa 1: Coleta de Série Temporal NDVI](#5-etapa-1-coleta-de-série-temporal-ndvi)
6. [Etapa 2: Cálculo do Coeficiente de Variação](#6-etapa-2-cálculo-do-coeficiente-de-variação)
7. [Etapa 3: Limpeza Morfológica](#7-etapa-3-limpeza-morfológica)
8. [Etapa 4: Vetorização (Raster → Vetor)](#8-etapa-4-vetorização-raster--vetor)
9. [Etapa 5: Interseção e Simplificação](#9-etapa-5-interseção-e-simplificação)
10. [Parâmetros e Calibração](#10-parâmetros-e-calibração)
11. [Evalscript Sentinel Hub (Referência)](#11-evalscript-sentinel-hub-referência)
12. [Casos de Uso Detalhados](#12-casos-de-uso-detalhados)
13. [Decisão de Escalação](#13-decisão-de-escalação)
14. [Métricas de Saída](#14-métricas-de-saída)
15. [Dependências e Stack](#15-dependências-e-stack)
16. [Considerações de Performance](#16-considerações-de-performance)
17. [Limitações Conhecidas](#17-limitações-conhecidas)
18. [Referências](#18-referências)

---

## 1. Problema e Caso de Uso

### 1.1 Problema

Sistemas de monitoramento agrícola trabalham com polígonos de talhão cadastrados manualmente por produtores ou técnicos. Na prática, esses polígonos frequentemente englobam áreas que **não são lavoura**:

- **Vegetação nativa** (APP, reserva legal, matas ciliares)
- **Corpos d'água** (lagos, represas, rios, áreas alagáveis)
- **Infraestrutura** (estradas, carreadores, silos, construções)
- **Solo exposto permanente** (cascalho, afloramentos rochosos)
- **Pivôs centrais parciais** (apenas parte do círculo é cultivada)

Essa contaminação distorce métricas derivadas do NDVI (SOS, EOS, amplitude, pico), causa falhas na detecção fenológica, e invalida projeções de safra.

### 1.2 Caso de Uso Real

**Cenário**: Polígono de 150 ha no Mato Grosso engloba lavoura de soja (100 ha) + mata nativa densa (40 ha) + APP ciliar (10 ha).

**Sem correção:**
- NDVI médio contaminado: 0.74 (soja pura seria 0.82)
- Amplitude reduzida: 0.34 (esperado: 0.45-0.60)
- Modelo NÃO detecta SOS/EOS corretamente
- Projeção de colheita incorreta

**Com talhonamento por variância temporal:**
- Talhão efetivo: 100 ha (67% do original)
- NDVI médio correto: 0.82
- Amplitude correta: 0.52
- SOS/EOS detectados com precisão
- Projeção de colheita dentro da janela esperada

### 1.3 Objetivo

Gerar automaticamente uma **subcamada "talhão efetivo"** dentro do polígono original, contendo **apenas a área de cultivo ativo**. O polígono original é preservado como referência cadastral — nunca é alterado.

### 1.4 Regra Crítica

> **O polígono original do cliente NUNCA é alterado.** A subcamada é uma entidade separada vinculada ao polígono pai. Todos os cálculos de NDVI, fenologia e projeção passam a usar a subcamada como máscara espacial.

---

## 2. Princípio Científico

### 2.1 Fundamento

O método explora a diferença fundamental entre o comportamento temporal do NDVI de **lavoura** vs **não-lavoura**:

| Classe | Comportamento Temporal NDVI | CV Esperado |
|--------|---------------------------|-------------|
| Lavoura (soja, milho, algodão) | Solo exposto (0.15) → crescimento (0.3-0.6) → pico (0.8-0.9) → senescência (0.3) → colheita (0.15) | **0.20 - 0.50** |
| Vegetação nativa | Estável o ano todo (0.65-0.85), pequena variação sazonal | **0.05 - 0.12** |
| Corpo d'água | Estável negativo ou muito baixo (-0.2 a 0.1) | **0.03 - 0.10** |
| Infraestrutura | Estável baixo (0.05-0.15), sem variação sazonal | **0.02 - 0.08** |
| Solo exposto permanente | Estável baixo (0.10-0.20) | **0.05 - 0.10** |

### 2.2 Métrica: Coeficiente de Variação (CV)

```
CV = σ / μ

Onde:
  σ = desvio padrão temporal do NDVI (por pixel)
  μ = média temporal do NDVI (por pixel)
```

- **CV alto** (> threshold) → pixel com alta variabilidade temporal → **provavelmente lavoura**
- **CV baixo** (< threshold) → pixel estável no tempo → **provavelmente não-lavoura**

### 2.3 Filtro Adicional: NDVI Mínimo

Para evitar classificar erroneamente vegetação nativa de alta variação sazonal (ex.: Cerrado sensu stricto com estação seca):

```
isCropland = (CV > threshold) AND (min_ndvi < 0.55)
```

Vegetação nativa densa mantém NDVI mínimo > 0.55 mesmo na estação seca. Lavoura cai abaixo de 0.55 após a colheita (solo exposto/palhada).

---

## 3. Arquitetura Recomendada

### 3.1 Diagrama de Componentes

```
┌─────────────────────────────────────────────────────────────────┐
│                    Serviço de Talhonamento                       │
│                                                                  │
│  ┌─────────────┐     ┌──────────────┐     ┌──────────────────┐ │
│  │   INPUT      │     │  PROCESSADOR │     │    OUTPUT         │ │
│  │              │     │              │     │                   │ │
│  │ • Polígono   │────→│ 1. Coletar   │────→│ • Sub-polígono    │ │
│  │   GeoJSON    │     │    NDVI série │     │   GeoJSON         │ │
│  │ • BBox       │     │ 2. Calcular  │     │ • Estatísticas    │ │
│  │ • Params     │     │    CV        │     │   (área, %cob)    │ │
│  │              │     │ 3. Limpeza   │     │ • Status          │ │
│  │              │     │    morfol.   │     │ • Máscara raster  │ │
│  │              │     │ 4. Vetorizar │     │   (opcional)       │ │
│  │              │     │ 5. Intersect │     │                   │ │
│  └─────────────┘     └──────┬───────┘     └──────────────────┘ │
│                              │                                   │
│                    ┌─────────▼──────────┐                       │
│                    │  Fonte de Dados    │                       │
│                    │                    │                       │
│                    │ Sentinel-2 L2A     │                       │
│                    │ (Bandas B04, B08,  │                       │
│                    │  SCL, dataMask)    │                       │
│                    │                    │                       │
│                    │ API: CDSE / GEE /  │                       │
│                    │ SciHub / Local     │                       │
│                    └────────────────────┘                       │
└─────────────────────────────────────────────────────────────────┘
```

### 3.2 Arquitetura para Integração em Projeto Existente

O serviço de talhonamento deve ser implementado como um **módulo independente** que pode ser chamado por qualquer componente do sistema:

```
┌─────────────────────────────────────────────────────────────┐
│                   Projeto Agrícola (Host)                     │
│                                                               │
│  ┌─────────────┐    ┌──────────────────────────────────┐    │
│  │ API/Backend  │    │   Módulo de Talhonamento (TV)     │    │
│  │              │───→│                                   │    │
│  │ POST /fields │    │   talhonamento-service.ts         │    │
│  │ /{id}/correct│    │     ├── variance-calculator.ts    │    │
│  │              │    │     ├── morphology.ts              │    │
│  │              │    │     ├── vectorizer.ts              │    │
│  │              │    │     ├── geo-utils.ts               │    │
│  │              │    │     └── types.ts                   │    │
│  └─────────────┘    └──────────────┬───────────────────┘    │
│                                     │                        │
│  ┌──────────────────────────────────▼───────────────────┐   │
│  │         Adaptador de Dados Satelitais                 │   │
│  │                                                       │   │
│  │  Abstrai o provedor: CDSE, GEE, dados locais, etc.   │   │
│  │                                                       │   │
│  │  Interface:                                           │   │
│  │    fetchNdviStack(bbox, dateRange) → Raster[]         │   │
│  │    fetchVarianceMask(bbox, params) → BinaryMask       │   │
│  └───────────────────────────────────────────────────────┘   │
│                                                               │
│  ┌──────────────────────────────────────────────────────┐    │
│  │         Persistência                                  │    │
│  │                                                       │    │
│  │  Tabela: field_effective_polygons                     │    │
│  │    • field_id (FK para polígono original)             │    │
│  │    • effective_polygon (GeoJSON)                      │    │
│  │    • coverage_pct (float)                             │    │
│  │    • effective_area_ha (float)                        │    │
│  │    • cv_threshold (float)                             │    │
│  │    • computed_at (timestamp)                          │    │
│  │    • status (ok | needs_review | original_ok)         │    │
│  └──────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

### 3.3 Interface do Serviço (TypeScript)

```typescript
interface TalhonamentoInput {
  polygon: GeoJSON.Polygon;           // Polígono original do talhão
  bbox: [west: number, south: number, east: number, north: number];
  fieldAreaHa: number;                // Área total do polígono (hectares)
  options?: TalhonamentoOptions;
}

interface TalhonamentoOptions {
  cvThreshold?: number;               // Default: 0.15
  minAreaHa?: number;                 // Default: 0.5
  minCoveragePct?: number;            // Default: 20
  maxCoveragePct?: number;            // Default: 95
  temporalWindow?: number;            // Meses de histórico (default: 18)
  targetResolutionM?: number;         // Resolução alvo em metros (default: 10)
}

interface TalhonamentoResult {
  status: "ok" | "needs_review" | "original_ok" | "error";
  message: string;
  effectivePolygon: GeoJSON.Polygon | null;
  stats: {
    originalAreaHa: number;
    effectiveAreaHa: number;
    coveragePct: number;             // % do original que é lavoura
    removedAreaHa: number;
  };
  metadata: {
    cvThreshold: number;
    numComponents: number;           // Componentes conectados encontrados
    maskDimensions: [width: number, height: number];
    pixelSizeMeters: number;
    processingTimeMs: number;
  };
}
```

### 3.4 Interface do Serviço (Python)

```python
from dataclasses import dataclass
from typing import Optional, Tuple
import numpy as np
from shapely.geometry import Polygon, MultiPolygon

@dataclass
class TalhonamentoInput:
    polygon: Polygon             # Polígono original (Shapely)
    bbox: Tuple[float, float, float, float]  # (west, south, east, north)
    field_area_ha: float
    cv_threshold: float = 0.15
    min_area_ha: float = 0.5
    temporal_window_months: int = 18

@dataclass
class TalhonamentoResult:
    status: str                  # "ok" | "needs_review" | "original_ok" | "error"
    message: str
    effective_polygon: Optional[Polygon]
    original_area_ha: float
    effective_area_ha: float
    coverage_pct: float
    removed_area_ha: float
    num_components: int
    processing_time_ms: float
```

---

## 4. Pipeline Completo

```
ENTRADA: Polígono GeoJSON + BBox + Parâmetros
    │
    ▼
┌──────────────────────────────────────────┐
│  ETAPA 1: Coleta NDVI Temporal           │
│  • 18 meses de Sentinel-2 L2A           │
│  • SCL cloud masking (exclui nuvens)     │
│  • Resolução: ~10m/pixel                 │
│  • Mínimo: 5 cenas cloud-free/pixel     │
└──────────────────────┬───────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────┐
│  ETAPA 2: Cálculo CV por Pixel           │
│  • Para cada pixel:                      │
│    - NDVI mean, std, min, max            │
│    - CV = std / mean (se mean > 0.1)     │
│  • Classificação binária:                │
│    - isCropland = CV > threshold          │
│                   AND min_ndvi < 0.55    │
│  • Output: máscara booleana (W × H)      │
└──────────────────────┬───────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────┐
│  ETAPA 3: Limpeza Morfológica            │
│  • Closing (2 iter): dilate → erode      │
│    → preenche buracos internos           │
│  • Opening (1 iter): erode → dilate      │
│    → remove protuberâncias finas         │
│  • Connected Component Labeling (BFS)    │
│  • Remoção de componentes < minPixels    │
└──────────────────────┬───────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────┐
│  ETAPA 4: Vetorização                    │
│  • Marching Squares (d3-contour ou       │
│    rasterio/shapely)                     │
│  • Pixel coords → coords geográficas    │
│  • Output: GeoJSON Polygon/MultiPolygon  │
└──────────────────────┬───────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────┐
│  ETAPA 5: Interseção + Simplificação     │
│  • Intersect com polígono original       │
│  • Simplificação (tolerância ~5m)        │
│  • Cálculo de áreas e coberturas         │
│  • Se MultiPolygon: seleciona maior      │
└──────────────────────┬───────────────────┘
                       │
                       ▼
SAÍDA: Sub-polígono efetivo + Estatísticas + Status
```

---

## 5. Etapa 1: Coleta de Série Temporal NDVI

### 5.1 Fonte de Dados

**Sentinel-2 L2A** é a fonte recomendada:
- Resolução: 10m (bandas B04 Red, B08 NIR)
- Revisita: ~5 dias
- Disponível gratuitamente via CDSE, GEE, SciHub
- Correção atmosférica nativa (L2A = Surface Reflectance)
- Banda SCL (Scene Classification Layer) para mascaramento de nuvens

### 5.2 Bandas Necessárias

| Banda | Nome | Uso |
|-------|------|-----|
| B04 | Red | Cálculo NDVI (denominador) |
| B08 | NIR | Cálculo NDVI (numerador) |
| SCL | Scene Classification | Mascaramento de nuvens/sombras |
| dataMask | Data Availability | Cobertura de dados válidos |

### 5.3 Mascaramento de Nuvens (SCL)

Valores SCL a **excluir** do cálculo:

| SCL | Classe | Ação |
|-----|--------|------|
| 3 | Cloud Shadow | Excluir |
| 6 | Water | Excluir (distorce NDVI) |
| 8 | Cloud Medium Probability | Excluir |
| 9 | Cloud High Probability | Excluir |
| 10 | Thin Cirrus | Excluir |
| 11 | Snow/Ice | Excluir |

### 5.4 Janela Temporal

- **Recomendado**: 18 meses (cobre pelo menos 1 ciclo completo de safra + entressafra)
- **Mínimo**: 12 meses (1 ciclo, mas com menor robustez)
- **Mínimo de cenas por pixel**: 5 cenas cloud-free (abaixo disso, pixel é marcado como "sem dados")

### 5.5 Cálculo de Dimensões

```typescript
function calculateDimensions(bbox: [number, number, number, number], targetResM: number = 10) {
  const [west, south, east, north] = bbox;
  const midLat = (south + north) / 2;
  const metersPerDegLon = 111320 * Math.cos(midLat * Math.PI / 180);
  const metersPerDegLat = 110540;

  const widthM = (east - west) * metersPerDegLon;
  const heightM = (north - south) * metersPerDegLat;

  let width = Math.ceil(widthM / targetResM);
  let height = Math.ceil(heightM / targetResM);

  // Cap para evitar processamento excessivo
  const MAX_DIM = 1000;
  if (Math.max(width, height) > MAX_DIM) {
    const scale = MAX_DIM / Math.max(width, height);
    width = Math.ceil(width * scale);
    height = Math.ceil(height * scale);
  }

  return { width: Math.max(width, 10), height: Math.max(height, 10), pixelSizeM: widthM / width };
}
```

---

## 6. Etapa 2: Cálculo do Coeficiente de Variação

### 6.1 Lógica por Pixel

Para cada pixel `(x, y)` na grade:

```
1. Coletar todos os valores NDVI cloud-free ao longo do tempo
2. Se número de cenas < MIN_VALID_SCENES (5): marcar pixel como "sem dados" → 0
3. Calcular:
   - mean = Σ(ndvi_i) / N
   - std = √(Σ(ndvi_i - mean)² / N)
   - cv = std / mean (se mean > 0.1, senão cv = 0)
   - min_ndvi = min(ndvi_values)
4. Classificar:
   - Se cv > CV_THRESHOLD e min_ndvi < 0.55: LAVOURA (1)
   - Senão: NÃO-LAVOURA (0)
```

### 6.2 Implementação Python

```python
import numpy as np

def compute_cv_mask(ndvi_stack: np.ndarray, cv_threshold: float = 0.15,
                    permanent_veg_min_ndvi: float = 0.55,
                    min_valid_scenes: int = 5) -> np.ndarray:
    """
    Calcula máscara binária de lavoura via Coeficiente de Variação temporal.

    Args:
        ndvi_stack: array shape (N_scenes, H, W) com valores NDVI
        cv_threshold: limiar de CV para classificar como lavoura
        permanent_veg_min_ndvi: NDVI mínimo abaixo do qual veg é permanente
        min_valid_scenes: mínimo de cenas válidas por pixel

    Returns:
        mask: array shape (H, W) com True = lavoura, False = não-lavoura
    """
    # Contar cenas válidas por pixel (não-NaN)
    valid_count = np.sum(~np.isnan(ndvi_stack), axis=0)

    # Estatísticas temporais
    with np.errstate(invalid='ignore'):
        mean_ndvi = np.nanmean(ndvi_stack, axis=0)
        std_ndvi = np.nanstd(ndvi_stack, axis=0)
        min_ndvi = np.nanmin(ndvi_stack, axis=0)

    # CV (evitar divisão por zero)
    cv = np.where(mean_ndvi > 0.1, std_ndvi / mean_ndvi, 0.0)

    # Classificação
    has_enough_data = valid_count >= min_valid_scenes
    is_variable = cv > cv_threshold
    is_not_permanent_veg = min_ndvi < permanent_veg_min_ndvi

    mask = has_enough_data & is_variable & is_not_permanent_veg

    return mask
```

### 6.3 Implementação TypeScript (Sentinel Hub Evalscript)

Se usar Sentinel Hub (CDSE), o cálculo pode ser feito **no servidor** via evalscript com `mosaicking: "ORBIT"`:

```javascript
//VERSION=3
function setup() {
  return {
    input: [{
      bands: ["B04", "B08", "SCL", "dataMask"],
      mosaicking: "ORBIT"    // Recebe TODAS as cenas do período
    }],
    output: { bands: 1, sampleType: "UINT8" }
  };
}

function evaluatePixel(samples) {
  // samples = array de todas as cenas para este pixel
  var ndviValues = [];
  for (var i = 0; i < samples.length; i++) {
    var s = samples[i];
    if (s.dataMask === 0) continue;
    var scl = s.SCL;
    // Excluir nuvens, sombras, água, neve
    if (scl === 3 || scl === 6 || scl === 8 || scl === 9 || scl === 10 || scl === 11) continue;
    if (s.B08 + s.B04 === 0) continue;
    var ndvi = (s.B08 - s.B04) / (s.B08 + s.B04);
    if (ndvi > -0.5 && ndvi < 1.0) ndviValues.push(ndvi);
  }

  // Mínimo de 5 cenas válidas
  if (ndviValues.length < 5) return [0];

  // Média
  var sum = 0;
  for (var j = 0; j < ndviValues.length; j++) sum += ndviValues[j];
  var mean = sum / ndviValues.length;

  // Desvio padrão
  var sumSq = 0;
  for (var k = 0; k < ndviValues.length; k++)
    sumSq += (ndviValues[k] - mean) * (ndviValues[k] - mean);
  var std = Math.sqrt(sumSq / ndviValues.length);

  // CV
  var cv = mean > 0.1 ? std / mean : 0;

  // NDVI mínimo
  var minNdvi = ndviValues[0];
  for (var m = 1; m < ndviValues.length; m++) {
    if (ndviValues[m] < minNdvi) minNdvi = ndviValues[m];
  }

  // Classificação
  var isPermanentVeg = minNdvi > 0.55;
  var isCropland = (cv > 0.15) && (!isPermanentVeg);
  return [isCropland ? 255 : 0];
}
```

**Vantagem do evalscript**: todo o cálculo temporal é feito no servidor Sentinel Hub. Apenas a máscara binária (PNG de 1 banda) é transmitida, economizando bandwidth e processamento local.

---

## 7. Etapa 3: Limpeza Morfológica

### 7.1 Objetivo

A máscara bruta do CV contém ruído: pixels isolados, bordas irregulares, buracos internos. As operações morfológicas limpam a máscara para produzir regiões suaves e coerentes.

### 7.2 Sequência de Operações

```
Máscara bruta (CV > threshold)
    │
    ▼
[1] CLOSING (2 iterações)
    = Dilate(2x) → Erode(2x)
    Efeito: preenche buracos internos de até ~40m
    │
    ▼
[2] OPENING (1 iteração)
    = Erode(1x) → Dilate(1x)
    Efeito: remove protuberâncias finas e pixels isolados
    │
    ▼
[3] CONNECTED COMPONENT LABELING
    = BFS flood fill com conectividade 8
    Efeito: identifica regiões distintas
    │
    ▼
[4] REMOÇÃO DE COMPONENTES PEQUENOS
    = Remover componentes < minPixels
    minPixels = max(10, ceil(minAreaHa / pixelAreaHa))
    Efeito: elimina fragmentos menores que 0.5 ha
    │
    ▼
Máscara limpa
```

### 7.3 Implementação (Pseudocódigo)

```
function morphologicalClean(mask, width, height, minAreaPixels):
    // Closing: preenche buracos internos
    result = dilate(mask, w, h)     // iter 1
    result = dilate(result, w, h)   // iter 2
    result = erode(result, w, h)    // iter 1
    result = erode(result, w, h)    // iter 2

    // Opening: remove protuberâncias
    result = erode(result, w, h)
    result = dilate(result, w, h)

    // Connected components
    labels, sizes = labelComponents(result, w, h)

    // Filtrar componentes pequenos
    cleaned = new boolean[w * h]
    numKept = 0
    for each (label, size) in sizes:
        if size >= minAreaPixels:
            numKept++
            for each pixel with this label:
                cleaned[pixel] = true

    return cleaned, numKept
```

### 7.4 Dilatação e Erosão (Kernel 3×3)

```
Kernel estruturante (8-conectado):
  1 1 1
  1 1 1
  1 1 1

Dilatação: pixel é 1 SE qualquer vizinho 3×3 é 1
Erosão:    pixel é 1 SE TODOS os vizinhos 3×3 são 1
```

---

## 8. Etapa 4: Vetorização (Raster → Vetor)

### 8.1 Algoritmo

**Marching Squares** (implementado em `d3-contour` ou `rasterio.features.shapes`):

1. A máscara binária é tratada como um campo escalar (0 ou 1)
2. O algoritmo percorre a grade 2×2 e gera isocurvas no threshold 0.5
3. O resultado é um conjunto de polígonos em coordenadas de pixel

### 8.2 Transformação Pixel → Geográfico

```typescript
function pixelToGeo(px: number, py: number, bbox: [w, s, e, n], width: number, height: number) {
  const lon = w + (px / width) * (e - w);
  const lat = n - (py / height) * (n - s);
  return [lon, lat];
}
```

### 8.3 Implementação TypeScript (d3-contour)

```typescript
import { contours } from "d3-contour";

function vectorizeMask(mask: boolean[], bbox: [number,number,number,number], w: number, h: number) {
  const values = mask.map(v => v ? 1 : 0);
  const contourGenerator = contours().size([w, h]).thresholds([0.5]);
  const contourPolygons = contourGenerator(values);

  if (contourPolygons.length === 0) return null;

  const contour = contourPolygons[0];
  const [west, south, east, north] = bbox;

  // Transformar coordenadas de pixel para geográficas
  const transformCoords = (coords) =>
    coords.map(([px, py]) => [
      west + (px / w) * (east - west),
      north - (py / h) * (north - south)
    ]);

  const geoCoords = contour.coordinates.map(polygon =>
    polygon.map(ring => transformCoords(ring))
  );

  return geoCoords.length === 1
    ? { type: "Polygon", coordinates: geoCoords[0] }
    : { type: "MultiPolygon", coordinates: geoCoords };
}
```

### 8.4 Implementação Python (rasterio)

```python
import rasterio.features
from shapely.geometry import shape, MultiPolygon
from shapely.ops import unary_union
import numpy as np

def vectorize_mask(mask: np.ndarray, transform) -> MultiPolygon:
    """Converte máscara raster em geometria vetorial."""
    shapes = rasterio.features.shapes(
        mask.astype(np.uint8),
        mask=mask,
        transform=transform
    )
    polygons = [shape(geom) for geom, value in shapes if value == 1]
    return unary_union(polygons)
```

---

## 9. Etapa 5: Interseção e Simplificação

### 9.1 Operações

1. **Interseção** do polígono efetivo com o polígono original (garante que não ultrapassa os limites)
2. **Simplificação** para reduzir vértices sem perder precisão (tolerância ~5m ≈ 0.00005°)
3. **Seleção do maior polígono** se o resultado for MultiPolygon
4. **Cálculo de estatísticas**: áreas e percentuais

### 9.2 Implementação TypeScript (Turf.js)

```typescript
import * as turf from "@turf/turf";

function intersectAndSimplify(effectiveGeom, originalPolygon) {
  const original = turf.polygon(originalPolygon.coordinates);
  const originalAreaHa = turf.area(original) / 10000;

  const effective = effectiveGeom.type === "Polygon"
    ? turf.polygon(effectiveGeom.coordinates)
    : turf.multiPolygon(effectiveGeom.coordinates);

  const intersection = turf.intersect(
    turf.featureCollection([original, effective])
  );

  if (!intersection) return { polygon: null, stats: { coveragePct: 0, ... } };

  const simplified = turf.simplify(intersection, {
    tolerance: 0.00005,  // ~5m
    highQuality: true
  });

  const effectiveAreaHa = turf.area(simplified) / 10000;

  return {
    polygon: simplified.geometry,
    stats: {
      originalAreaHa,
      effectiveAreaHa,
      coveragePct: (effectiveAreaHa / originalAreaHa) * 100,
      removedAreaHa: originalAreaHa - effectiveAreaHa
    }
  };
}
```

### 9.3 Implementação Python (Shapely)

```python
from shapely.geometry import Polygon
from shapely.ops import unary_union

def intersect_and_simplify(effective_geom, original_polygon, tolerance_m=5):
    intersection = effective_geom.intersection(original_polygon)

    if intersection.is_empty:
        return None, 0.0

    # Simplificar (~5m em graus ≈ 0.00005)
    simplified = intersection.simplify(tolerance_m / 111320, preserve_topology=True)

    # Se MultiPolygon, pegar o maior
    if simplified.geom_type == "MultiPolygon":
        simplified = max(simplified.geoms, key=lambda g: g.area)

    return simplified, simplified.area
```

---

## 10. Parâmetros e Calibração

### 10.1 Tabela de Parâmetros

| Parâmetro | Default | Range | Descrição |
|-----------|---------|-------|-----------|
| `cvThreshold` | 0.15 | 0.10 - 0.25 | Limiar de CV para classificar como lavoura |
| `minAreaHa` | 0.5 | 0.1 - 5.0 | Área mínima de um fragmento para ser mantido |
| `minCoveragePct` | 20 | 10 - 40 | Cobertura mínima para considerar resultado válido |
| `maxCoveragePct` | 95 | 90 - 99 | Acima disso, polígono original é considerado OK |
| `permanentVegMinNdvi` | 0.55 | 0.45 - 0.65 | NDVI mínimo para classificar como veg. permanente |
| `minValidScenes` | 5 | 3 - 10 | Mínimo de cenas cloud-free para cálculo válido |
| `temporalWindow` | 18 meses | 12 - 24 | Janela de busca de dados históricos |
| `simplifyTolerance` | 0.00005° | - | Tolerância de simplificação (~5m) |

### 10.2 Calibração por Região

| Região | CV Recomendado | Justificativa |
|--------|---------------|---------------|
| Cerrado (MT, GO, MS, TO, BA) | 0.15 | Boa separação lavoura/cerrado |
| Sul (PR, SC, RS) | 0.12 - 0.14 | Vegetação nativa mais variável (inverno) |
| MATOPIBA | 0.16 - 0.18 | Transição cerrado/caatinga mais complexa |
| Amazônia (fronteira agrícola) | 0.18 - 0.22 | Floresta com variação sazonal |
| Irrigado (pivôs) | 0.12 | Lavoura irrigada tem menor amplitude |

### 10.3 Regras de Decisão Pós-Processamento

```
SE coveragePct > 95%:
  → STATUS: "original_ok"
  → Polígono original não precisa de correção

SE coveragePct >= 60% E numComponents <= 3:
  → STATUS: "ok"
  → Resultado aceito diretamente

SE coveragePct >= 20% E coveragePct < 60%:
  → STATUS: "ok" (mas considerar escalação para validação adicional)
  → Resultado aceito, mas pode se beneficiar de SAM/IA

SE coveragePct < 20%:
  → STATUS: "needs_review"
  → Área muito reduzida, possível erro no polígono original

SE numComponents > 3:
  → Considerar escalação (talhão fragmentado, possível erro)
```

---

## 11. Evalscript Sentinel Hub (Referência)

O evalscript completo para uso com a **Process API do CDSE (Sentinel Hub)** está na Etapa 2 acima. Pontos importantes:

### 11.1 Chamada à API

```typescript
// Usando CDSE Process API com mosaicking multi-temporal
const response = await fetch("https://sh.dataspace.copernicus.eu/api/v1/process", {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${accessToken}`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    input: {
      bounds: { bbox: [west, south, east, north], properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/4326" } },
      data: [{
        dataFilter: { timeRange: { from: dateFrom, to: dateTo }, maxCloudCoverage: 80 },
        type: "sentinel-2-l2a"
      }]
    },
    output: {
      width: width,
      height: height,
      responses: [{ identifier: "default", format: { type: "image/png" } }]
    },
    evalscript: evalscript
  })
});

// Resposta: PNG binário de 1 banda (UINT8: 0 ou 255)
const buffer = await response.arrayBuffer();
```

### 11.2 Alternativa: Google Earth Engine

```python
import ee

def get_variance_mask_gee(polygon, cv_threshold=0.15, months=18):
    """Versão GEE do cálculo de variância temporal NDVI."""
    ee.Initialize()

    roi = ee.Geometry.Polygon(polygon['coordinates'])
    end_date = ee.Date(datetime.now().isoformat())
    start_date = end_date.advance(-months, 'month')

    # Coleção S2 com mascaramento de nuvens
    s2 = (ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
          .filterBounds(roi)
          .filterDate(start_date, end_date)
          .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 80)))

    def add_ndvi(image):
        ndvi = image.normalizedDifference(['B8', 'B4']).rename('NDVI')
        return image.addBands(ndvi)

    def mask_clouds(image):
        scl = image.select('SCL')
        mask = scl.neq(3).And(scl.neq(6)).And(scl.neq(8)).And(scl.neq(9)).And(scl.neq(10)).And(scl.neq(11))
        return image.updateMask(mask)

    ndvi_col = s2.map(mask_clouds).map(add_ndvi).select('NDVI')

    # Estatísticas temporais
    mean = ndvi_col.reduce(ee.Reducer.mean())
    std = ndvi_col.reduce(ee.Reducer.stdDev())
    min_ndvi = ndvi_col.reduce(ee.Reducer.min())
    count = ndvi_col.reduce(ee.Reducer.count())

    # CV
    cv = std.divide(mean).where(mean.lt(0.1), 0)

    # Máscara binária
    cropland = (cv.gt(cv_threshold)
                .And(min_ndvi.lt(0.55))
                .And(count.gte(5)))

    return cropland.clip(roi)
```

---

## 12. Casos de Uso Detalhados

### 12.1 Polígono com Mata Nativa

**Input**: 200 ha contendo soja (130 ha) + mata nativa (60 ha) + carreadores (10 ha)  
**CV_threshold**: 0.15  
**Resultado**: Talhão efetivo 130 ha (65% cobertura)  
**Status**: `ok`

### 12.2 Polígono com Pivô Central

**Input**: 100 ha (círculo completo do pivô = 78.5 ha cultivados + cantos = 21.5 ha)  
**CV_threshold**: 0.12 (irrigado tem menor amplitude)  
**Resultado**: Talhão efetivo 78 ha (78% cobertura)  
**Status**: `ok`

### 12.3 Polígono Correto (Sem Correção Necessária)

**Input**: 80 ha, apenas lavoura, sem contaminação  
**CV_threshold**: 0.15  
**Resultado**: Cobertura 97%  
**Status**: `original_ok` (polígono original aceito como está)

### 12.4 Polígono Errado (Área Urbana)

**Input**: 50 ha contendo construções (40 ha) + pequena horta (10 ha)  
**CV_threshold**: 0.15  
**Resultado**: Cobertura 15%  
**Status**: `needs_review` (cobertura abaixo do mínimo)

### 12.5 Polígono em Área de Safrinha

**Input**: 150 ha com soja safra (Out-Fev) + milho safrinha (Mar-Jul) — uso duplo no ano  
**CV_threshold**: 0.15  
**Resultado**: Cobertura 92% (alta variância em toda a área cultivada)  
**Status**: `ok` (a dupla safra AUMENTA o CV, facilitando a detecção)

---

## 13. Decisão de Escalação

O resultado da variância temporal pode ser insuficiente em cenários ambíguos. A lógica de escalação determina quando camadas adicionais de validação são necessárias:

```
                         Variância Temporal
                              │
                              ▼
                    ┌─── coveragePct > 95% ──→ "original_ok" (FIM)
                    │
                    ├─── coveragePct 60-95%
                    │    numComponents ≤ 3    ──→ "ok" (FIM)
                    │
                    ├─── coveragePct 20-60%  ──→ Escalação recomendada:
                    │    OU numComponents > 3      • SAM 2 (refinamento de bordas)
                    │                              • IA Vision (validação semântica)
                    │
                    └─── coveragePct < 20%   ──→ "needs_review"
                                                  • Validação humana necessária
                                                  • Possível erro no polígono original
```

### Camadas Adicionais (Opcionais)

1. **SAM 2 (Segment Anything Model)**: Refinamento de bordas usando segmentação visual da imagem de satélite
2. **IA Vision (Gemini/GPT-4V)**: Validação semântica — o modelo analisa a imagem e confirma se o recorte faz sentido agronomico
3. **Validação Humana**: Interface para técnico confirmar/ajustar

---

## 14. Métricas de Saída

### 14.1 Campos Obrigatórios

```json
{
  "status": "ok",
  "effectivePolygon": { "type": "Polygon", "coordinates": [...] },
  "stats": {
    "originalAreaHa": 150.25,
    "effectiveAreaHa": 102.30,
    "coveragePct": 68.1,
    "removedAreaHa": 47.95
  },
  "metadata": {
    "cvThreshold": 0.15,
    "numComponents": 2,
    "maskDimensions": [420, 380],
    "pixelSizeMeters": 10.2,
    "processingTimeMs": 3500,
    "validScenesMean": 28.5,
    "temporalWindowMonths": 18
  }
}
```

### 14.2 Métricas para Monitoramento

| Métrica | Descrição | Target |
|---------|-----------|--------|
| Tempo de processamento | End-to-end | < 10s para < 500 ha |
| Coverage accuracy | Comparação com ground truth | > 85% |
| False positive rate | Áreas não-lavoura classificadas como lavoura | < 10% |
| False negative rate | Lavoura classificada como não-lavoura | < 5% |

---

## 15. Dependências e Stack

### 15.1 TypeScript/Node.js

```json
{
  "pngjs": "^7.0.0",          // Decodificação PNG da máscara binária
  "d3-contour": "^4.0.0",      // Marching squares para vetorização
  "@turf/turf": "^7.0.0",      // Operações geoespaciais (intersect, area, simplify)
  "@types/pngjs": "^3.4.0",    // TypeScript types
  "@types/d3-contour": "^3.0.0" // TypeScript types
}
```

### 15.2 Python

```
numpy>=1.24.0       # Cálculos matriciais
rasterio>=1.3.0     # I/O raster, vetorização
shapely>=2.0.0      # Geometrias vetoriais
geopandas>=0.14.0   # GeoDataFrames
scipy>=1.11.0       # Operações morfológicas (ndimage)
```

### 15.3 API de Dados Satelitais

| Provedor | Endpoint | Autenticação |
|----------|----------|-------------|
| CDSE Sentinel Hub | `sh.dataspace.copernicus.eu/api/v1/process` | OAuth2 client_credentials |
| Google Earth Engine | Python API (`ee`) | Service Account |
| SciHub / STAC | Download direto de cenas | Token |

---

## 16. Considerações de Performance

### 16.1 Tempos Esperados

| Operação | Área 100 ha | Área 500 ha | Área 2000 ha |
|----------|------------|------------|-------------|
| API Sentinel Hub (evalscript) | 2-4s | 3-6s | 5-10s |
| Decodificação PNG | <50ms | <100ms | <200ms |
| Limpeza morfológica | <100ms | <500ms | <2s |
| Vetorização | <50ms | <100ms | <500ms |
| Interseção + simplificação | <100ms | <200ms | <500ms |
| **Total** | **~3-5s** | **~4-7s** | **~6-13s** |

### 16.2 Otimizações

1. **Cap de resolução**: Limitar a 1000×1000 pixels reduz processamento sem perda significativa
2. **Cache de máscara**: Armazenar resultado por talhão + hash de parâmetros; reprocessar apenas se parâmetros mudam ou dados novos disponíveis
3. **Processamento em lote**: Para carteiras com muitos talhões, usar pool de workers
4. **Evalscript server-side**: Preferir CDSE evalscript ao download de cenas individuais (reduz 100x o volume de dados transferidos)

---

## 17. Limitações Conhecidas

1. **Transição safra/safrinha**: No período entre colheita e novo plantio (~30 dias), o CV pode ser ambíguo. Mitigação: usar 18 meses de dados para capturar múltiplos ciclos.

2. **Cerrado sensu stricto com estação seca marcante**: Vegetação nativa decidual pode ter CV alto. Mitigação: filtro `min_ndvi < 0.55` elimina a maioria dos casos.

3. **Irrigação por pivô vs sequeiro**: Áreas irrigadas têm menor amplitude de NDVI. Mitigação: ajustar `cvThreshold` para 0.12 em regiões irrigadas.

4. **Campos recém-abertos**: Áreas desmatadas recentemente ainda não têm histórico suficiente. Mitigação: verificar `validScenesMean` e alertar se < 10 cenas.

5. **Bordas de talhão**: A resolução de 10m gera efeito "degrau" nas bordas. Mitigação: simplificação com tolerância de 5m suaviza as bordas.

6. **Culturas perenes** (café, cana-de-açúcar, citrus): Menor variação temporal que culturas anuais. Cana tem ciclo de 12-18 meses, mas ainda apresenta CV > 0.12 na maioria dos casos.

7. **Mosaicos de uso**: Pequenas glebas dentro do polígono (ex.: 2 ha de pastagem no meio de 100 ha de soja) podem não ser detectadas se menores que `minAreaHa`.

---

## 18. Referências

- **EMBRAPA**: Fenologia e ciclos de culturas brasileiras (soja, milho, algodão)
- **Sentinel-2 L2A SCL**: [Sentinel Hub Documentation - Scene Classification Layer](https://docs.sentinel-hub.com/api/latest/data/sentinel-2-l2a/)
- **CDSE Process API**: [Copernicus Data Space Ecosystem](https://documentation.dataspace.copernicus.eu/)
- **d3-contour**: [Observable d3-contour](https://github.com/d3/d3-contour) — Marching Squares implementation
- **Turf.js**: [turfjs.org](https://turfjs.org/) — Geospatial operations for JavaScript
- **POC original**: `autocorrecao.md` (AgroMonitor — Auto-Correção de Polígonos de Talhão)
- **Implementação de referência**: `lib/field-correction.ts` (Image Analysis POC)
