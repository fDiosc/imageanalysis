PESQUISA ABRANGENTE
Sensores Copernicus para Monitoramento
Agrícola de Precisão
────────────────────────────────────────
Sentinel-1 | Sentinel-2 | Sentinel-3 | MODIS | Landsat 8/9 | HLS
Fusão Multi-Sensor | Algoritmos Espaço-Temporais | Confiança
Detecção de Plantio, Emergência, Colheita e Evolução
Soja, Milho e Outras Culturas
Merxlabs – Fevereiro 2026
Versão 2.0 – Com Especificações Técnicas e Referências Acadêmicas

Sumário



1. Sumário Executivo
Este documento apresenta uma pesquisa abrangente sobre todos os sensores do programa Copernicus (Sentinel-1, 2 e 3) e fontes complementares gratuitas (MODIS, Landsat 8/9 e HLS) para monitoramento agrícola de precisão, com foco em detecção de plantio, emergência, colheita e indicadores de evolução para soja, milho e outras culturas.
O principal desafio é a lacuna temporal causada pela cobertura de nuvens que afeta sensores ópticos como o Sentinel-2 (revisita teórica de 5 dias, mas gaps reais de 15–30 dias no período chuvoso). A solução proposta é uma estratégia multi-sensor com framework de confiança, combinando dados ópticos e radar (SAR) com algoritmos de fusão espaço-temporal validados academicamente.
Resultado-chave: Combinando todos os sensores gratuitos disponíveis com algoritmos de fusão ESTARFM/FSDAF, é possível obter dados a cada 1–2 dias efetivos com scores de confiança de 75–100%.

2. Visão Geral Comparativa dos Sensores
Sensor
Tipo
Resolução Espacial
Revisita (dias)
Bandas Agro
Nuvens
Custo
Sentinel-2 A/B/C
Multi-espectral Óptico
10–20m
5 dias
13 bandas (VIS, NIR, Red Edge, SWIR)
Afetado
Gratuito
Sentinel-1 A/C/D
SAR (Radar C-band)
5–20m
6 dias
VV + VH polarização
Independente
Gratuito
Sentinel-3 OLCI
Óptico Multiespectral
300m
< 2 dias
21 bandas (400–1020nm)
Afetado
Gratuito
MODIS Terra/Aqua
Óptico Multiespectral
250m–1km
1–2 dias
36 bandas
Afetado
Gratuito
Landsat 8/9
Óptico + Térmico
30m (15m pan)
8 dias (par)
11 bandas (VIS–TIR)
Afetado
Gratuito
HLS (L30+S30)
Harmonizado Óptico
30m
2–3 dias
9 índices VI pré-calculados
Afetado
Gratuito


3. Sentinel-2 – O Pilar Óptico de Alta Resolução
3.1 Especificações Técnicas
O Sentinel-2 é uma constelação de três satélites (2A, 2B e 2C, lançado em 2024) que carregam o instrumento MSI (MultiSpectral Instrument) com 13 bandas espectrais cobrindo do visível ao infravermelho de onda curta (SWIR), com resolução espacial de 10m a 60m e revisita global de 5 dias no equador.
Bandas Espectrais Relevantes para Agricultura
Banda
Comprimento de Onda
Resolução
Nome
Uso Agrícola
B02
490 nm
10m
Blue
EVI, correção atmosférica
B03
560 nm
10m
Green
NDWI, vigor vegetativo
B04
665 nm
10m
Red
NDVI (absorção clorofila)
B05
705 nm
20m
Red Edge 1
Transição red-edge, saúde vegetação
B06
740 nm
20m
Red Edge 2
Diferenciação soja vs milho
B07
783 nm
20m
Red Edge 3
LAI, conteúdo clorofila
B08
842 nm
10m
NIR
NDVI (reflexão foliar)
B8A
865 nm
20m
NIR Narrow
NDVI refinado, LAI
B11
1610 nm
20m
SWIR 1
Umidade foliar, área cultivada
B12
2190 nm
20m
SWIR 2
Umidade solo, resíduo cultural


Índices de Vegetação Calculáveis com Sentinel-2
Índice
Fórmula
Aplicação
NDVI
(B08 − B04) / (B08 + B04)
Saúde vegetação, biomassa, fenologia
EVI
2.5*(B08−B04)/(B08+6*B04−7.5*B02+1)
Vegetação densa (soja pleno desenvolvimento)
NDRE
(B08 − B05) / (B08 + B05)
Estresse nutricional, aplicação de N
LSWI/NDWI
(B08 − B11) / (B08 + B11)
Conteúdo de água foliar, estresse hídrico
SAVI
1.5*(B08−B04)/(B08+B04+0.5)
Minimiza influência do solo (estágios iniciais)
RENDVI
(B06 − B05) / (B06 + B05)
Diferenciação soja/milho em fases críticas
NDSVI
(B11 − B04) / (B11 + B04)
Detecção de senescência e colheita
CIre
(B07 / B05) − 1
Índice de clorofila Red Edge


3.2 Detecção de Fases Fenológicas com Sentinel-2
Através de séries temporais de NDVI do Sentinel-2, é possível identificar as seguintes fases:
Plantio: Queda abrupta do NDVI após preparo do solo (NDVI < 0.2). O SWIR (B11/B12) indica revolvimento do solo.
Emergência: Início da subida do NDVI (0.15 → 0.3). Ponto de inflexão na curva temporal. SAVI mais preciso nesta fase.
Desenvolvimento vegetativo: Crescimento acelerado do NDVI (0.3 → 0.8+). EVI melhor para diferenciar vigor em vegetação densa.
Pico/Floração: Máximo NDVI (0.8–0.9). Platô na curva temporal. LSWI indica demanda hídrica máxima.
Senescência: Queda gradual do NDVI. NDSVI sobe indicando secamento. Red Edge detecta perda de clorofila precocemente.
Colheita: Queda abrupta do NDVI (0.7+ → 0.2). Combinado com SWIR para confirmar remoção da cobertura.
3.3 Limitações e o Problema das Nuvens
A revisita de 5 dias do Sentinel-2 é teórica. Na prática, em regiões tropicais do Brasil durante o verão (período crítico de soja safra), a cobertura de nuvens pode resultar em gaps de 15 a 30 dias sem uma imagem útil. Estudos no oeste da Bahia (MATOPIBA) demonstraram que entre novembro e abril, períodos extensos podem ter 100% de cobertura de nuvens para o Sentinel-2.

4. Sentinel-1 – Radar SAR para Cobertura Contínua
4.1 Status Atual da Constelação (2025/2026)
A constelação Sentinel-1 passou por atualização significativa. O Sentinel-1B saiu de operação em dezembro de 2021. O Sentinel-1C foi lançado em dezembro de 2024 (operacional desde maio de 2025). O Sentinel-1D foi lançado em novembro de 2025. Com dois satélites ativos (1A + 1C, com 1D em preparação), o ciclo de revisita de 6 dias foi restaurado.
4.2 Especificações Técnicas
Parâmetro
Valor
Instrumento
C-SAR (banda C, 5.405 GHz, λ = 5.6 cm)
Modo principal (IW)
Interferometric Wide Swath – 250 km de faixa, 5×20m
Polarização
Dual: VV + VH (vertical-vertical + vertical-horizontal)
Revisita
6 dias (2 satélites), 12 dias (1 satélite)
Operação
Dia/noite, independente de nuvens e condições meteorológicas


4.3 Métricas SAR para Monitoramento Agrícola
Backscatter (Retroespalhamento)
VH (cross-pol): Altamente sensível à biomassa e estrutura do dossel. Aumenta com crescimento vegetal. Melhor indicador de crescimento para soja e milho.
VV (co-pol): Sensível à umidade do solo e rugosidade da superfície. Complementar ao VH para detecção de plantio e colheita.
VH/VV (ratio): Correlacionado com NDVI óptico. Estudos mostram r² de 0.91 para milho. Permite estimar NDVInc (NDVI sem nuvens).
Coerência Interferométrica (InSAR)
A coerência InSAR mede a similaridade entre duas aquisições consecutivas:
Detecção de plantio: Queda de coerência quando o solo é perturbado pelo plantio
Detecção de colheita: Aumento súbito de coerência após remoção da cobertura vegetal, combinado com queda de VH
4.4 Fusão Sentinel-1 + Sentinel-2: NDVInc (NDVI sem Nuvens)
A abordagem de fusão mais promissora é a geração de NDVInc (NDVI cloudless) através de modelos de regressão entre backscatter Sentinel-1 e NDVI Sentinel-2. O método de Filgueiras et al. (2019), testado no oeste da Bahia para soja e milho, demonstrou:
Random Forest apresentou melhores métricas estatísticas (r² = 0.85–0.91)
O produto NDVInc captou o desenvolvimento da cultura ao longo de todo o ciclo fenológico
Eliminou completamente os gaps de nuvens no período chuvoso (nov–abril)
Fórmula simplificada: NDVInc = 2.572 − 0.05047×VH_dB + 0.176×VV_dB + 3.422×NRPB

5. Sentinel-3 – Cobertura de Alta Frequência
5.1 OLCI (Ocean and Land Colour Instrument)
Parâmetro
Valor
Bandas
21 bandas espectrais (400–1020 nm)
Resolução Espacial
300m (Full Resolution)
Faixa (Swath)
1.270 km (5 câmeras)
Revisita Global
< 2 dias no equador (2 satélites: 3A + 3B)
Produtos L2 para Agro
OGVI, OTCI, NDVI, FAPAR, LAI


Bandas OLCI Relevantes para Agricultura
Oa08 (665 nm) – RED: Absorção de clorofila, cálculo de NDVI
Oa10 (709 nm) – Red Edge: OTCI, monitoramento de clorofila
Oa17 (865 nm) – NIR: Reflexão NIR para NDVI. Fórmula: NDVI_S3 = (Oa17 − Oa08) / (Oa17 + Oa08)
5.2 SLSTR (Sea and Land Surface Temperature Radiometer)
Resolução de 500m (VNIR/SWIR) e 1 km (Térmico). Revisita < 1 dia. Fornece LST (Land Surface Temperature) para monitoramento de evapotranspiração e estresse hídrico. Combinado com NDVI do OLCI, permite monitorar vigor e acesso à água.

6. MODIS, Landsat e HLS (Harmonized Landsat Sentinel-2)
6.1 MODIS (Moderate Resolution Imaging Spectroradiometer)
Os satélites Terra (1999) e Aqua (2002) carregam sensores MODIS idênticos operados pela NASA. Dados totalmente gratuitos.
Produtos MODIS para Agricultura
Produto
Resolução
Temporal
Descrição
MOD13Q1
250m
16 dias
NDVI/EVI compostos Terra. Principal produto para séries temporais agrícolas
MYD13Q1
250m
16 dias
Mesmo que MOD13Q1, do Aqua. Defasado 8 dias = composto efetivo de 8 dias
MOD09GQ
250m
Diário
Reflectância de superfície diária (Red + NIR); cálculo NDVI diário
MCD43A4
500m
Diário
Reflectância BRDF-ajustada. Ideal para fusão com S2/Landsat
MOD11A2
1 km
8 dias
LST (Land Surface Temperature); estresse hídrico


Bandas MODIS para NDVI
Banda 1 (Red): 620–670 nm, 250m. Banda 2 (NIR): 841–876 nm, 250m. NDVI = (Banda2 − Banda1) / (Banda2 + Banda1).

6.2 Landsat 8 e 9
Programa Landsat (USGS/NASA), dados gratuitos. Landsat 8 (2013) e 9 (2021) em órbitas defasadas 180°, revisita combinada de 8 dias.
Bandas Landsat 8/9 para Agricultura
Banda
Faixa Espectral
Resolução
Uso Agrícola
B4 Red
0.64–0.67 μm
30m
NDVI (absorção clorofila)
B5 NIR
0.85–0.88 μm
30m
NDVI, SAVI, biomassa. NDVI = (B5 − B4) / (B5 + B4)
B6 SWIR1
1.57–1.65 μm
30m
Umidade foliar, discriminação de culturas
B10 TIR1
10.6–11.2 μm
100m
LST, evapotranspiração, estresse hídrico


6.3 HLS – Harmonized Landsat Sentinel-2 (NOVO)
O projeto HLS da NASA harmoniza dados do Landsat 8/9 (OLI) e Sentinel-2A/B/C (MSI) em um produto único de refletância de superfície a 30m, com cobertura global a cada 2–3 dias. Os dados são corrigidos atmosfericamente, geometricamente co-registrados, normalizados por BRDF e ajustados espectralmente (bandpass) para eliminar diferenças entre sensores.
Produtos HLS:
L30 (HLSL30): Refletância harmonizada do Landsat 8/9 a 30m
S30 (HLSS30): Refletância harmonizada do Sentinel-2 a 30m, ajustada à resposta espectral do Landsat
HLS-VI (HLSL30_VI e HLSS30_VI): 9 índices de vegetação pré-calculados: NDVI, EVI, SAVI, MSAVI, NDMI, NDWI, NBR, NBR2, TVI
Os produtos HLS-VI foram lançados em setembro de 2025, com processamento histórico iniciado em agosto de 2025 (arquivo desde 2013 para Landsat e 2015 para Sentinel-2). Dados disponíveis via Earthdata Search, LP DAAC e AppEEARS.
Vantagem crítica: O HLS elimina a necessidade de harmonização manual entre Landsat e Sentinel-2, entregando índices prontos para uso com temporalidade de 2–3 dias a 30m. Validação com NDVI terrestre no Brasil demonstrou R² = 0.98 (Claverie et al., 2024).

7. Algoritmos de Fusão Espaço-Temporal
A fusão espaço-temporal combina dados de sensores de alta resolução espacial (S2, Landsat a 10–30m) com sensores de alta frequência temporal (MODIS, S3 a 250–300m) para gerar produtos com ambas as vantagens: alta resolução espacial E alta frequência temporal.
7.1 STARFM (Spatial and Temporal Adaptive Reflectance Fusion Model)
Algoritmo original de fusão Landsat/MODIS (Gao et al., 2006). Requer pelo menos 1 par de imagens fina+grossa na mesma data. Assume que a cobertura do solo não muda durante o intervalo de predição. Funciona bem em paisagens homogêneas e mudanças graduais.
Limitação: Performance reduzida em paisagens heterogêneas e com mudanças abruptas de cobertura.
7.2 ESTARFM (Enhanced STARFM)
Versão aprimorada (Zhu et al., 2010) que utiliza tendências observadas de refletância e teoria de unmixing espectral. Requer 2 pares de imagens fina+grossa em datas diferentes. Calcula pesos baseados em similaridade espectral, distância espacial e diferença temporal entre os pares base.
Performance: Melhor algoritmo para paisagens heterogêneas agrícolas. Benchmark com dataset S2+S3 OLCI (689 pares de imagens) confirmou ESTARFM como superior em áreas com vários tipos de cultura (Lanaras et al., 2025).
7.3 FSDAF (Flexible Spatiotemporal Data Fusion)
Baseado em unmixing espectral + interpolador thin plate spline (Zhu et al., 2016). Pode operar com apenas 1 par de imagens fina+grossa. Lida com mudanças graduais E mudanças de tipo de cobertura. É o algoritmo mais flexível quando a disponibilidade de dados é limitada.
7.4 Estratégia de Fusão Recomendada
Consenso da literatura: Fusão no nível de NDVI (calcular NDVI primeiro, depois fundir) é mais precisa e computacionalmente eficiente que fusão no nível de bandas espectrais.
Workflow recomendado para o sistema de monitoramento:
Co-registrar todos os sensores em grid comum (S2 10m ou Landsat 30m)
Calcular NDVI para cada sensor independentemente usando fórmulas específicas
Aplicar ESTARFM com 2+ pares S2/Landsat (fino) + MODIS/S3 (grosso) em datas coincidentes
Para datas com apenas dados SAR: usar modelo NDVInc (S1 → NDVI via Random Forest)
Atribuir scores de confiança baseados em consenso entre sensores
Recalibrar todos os modelos quando S2 retorna após período de nuvens

8. Framework de Confiança Multi-Sensor
O framework de confiança atribui scores percentuais a cada observação de NDVI com base na fonte dos dados e no grau de consenso entre sensores. Sentinel-2 é a referência (ground truth óptica), Sentinel-1 é o gap-filler primário, e S3/MODIS/Landsat atuam como validadores e backfill.
8.1 Níveis de Confiança
Fonte de Dados
Confiança
Condição
S2 cloud-free direto
95–100%
Imagem S2 sem nuvens, SCL validado
HLS-VI (L30+S30 harmonizado)
90–95%
NDVI pré-calculado NASA, BRDF normalizado
S1 NDVInc calibrado recente
80–90%
Modelo calibrado com S2 nos últimos 30 dias
S3 OLCI confirmando S1
75–85%
NDVI S3 concorda com NDVInc (Δ < 0.1)
ESTARFM fusion S2+MODIS
75–85%
Predição espaço-temporal com 2+ pares base
S1 NDVInc sem calibração recente
60–75%
Modelo > 30 dias sem recalibração S2
MODIS/S3 isolado (sem confirmação)
50–65%
Apenas sensor de baixa resolução, sem cross-check


8.2 Regras de Consenso
Se S2 disponível: Usar S2 direto (confiança 95–100%). Recalibrar modelo S1→NDVI.
Se S2 indisponível + S1 recente: Usar NDVInc. Se S3/MODIS concordam (Δ < 0.1): elevar para 80–90%.
Se S2 indisponível + S1 antigo: Usar NDVInc com flag de baixa confiança (60–75%). Usar ESTARFM como alternativa.
Se apenas MODIS/S3: Downscale para resolução do pixel usando ESTARFM/FSDAF. Confiança 50–65%.

9. Acesso a Dados e Plataformas
9.1 Sentinel (Copernicus)
Plataforma
URL
Características
CDSE
dataspace.copernicus.eu
Portal principal. API REST, OData, Sentinel Hub
Sentinel Hub
apps.sentinel-hub.com
APIs process/catalog. Integração Python
Google Earth Engine
code.earthengine.google.com
Processamento cloud. Python/JS API. Gratuito*


9.2 MODIS (NASA)
Plataforma
URL
Características
LAADS DAAC
ladsweb.modaps.eosdis.nasa.gov
MODIS L1/L2/L3. REST API + wget/curl
LP DAAC
lpdaac.usgs.gov
Produtos terrestres. AppEEARS para subset/download
AppEEARS
appeears.earthdatacloud.nasa.gov
Subsetting por ponto/área, séries temporais, visualização
LANCE NRT
lance.modaps.eosdis.nasa.gov
Dados near-real-time (3h latência)


9.3 Landsat e HLS (USGS/NASA)
Plataforma
URL
Características
USGS EarthExplorer
earthexplorer.usgs.gov
Landsat 1–9. Download gratuito
NASA Earthdata Search
search.earthdata.nasa.gov
HLS L30/S30/VI. Busca unificada NASA
HLS Data Resources
github.com/nasa/HLS-Data-Resources
Tutoriais Python, scripts bulk download, notebooks
MS Planetary Computer
planetarycomputer.microsoft.com
HLS na Azure. AI/ML integrado. Desde set/2025


Todos os dados requerem conta gratuita Earthdata URS (NASA) ou Copernicus (ESA). Google Earth Engine é gratuito para uso acadêmico; uso comercial pode requerer licenciamento.

10. Estratégia Recomendada Multi-Sensor
10.1 Arquitetura de Camadas de Dados
Camada
Sensores
Frequência
Função
1. Base Óptica HR
S2 + Landsat 8/9 + HLS
2–3 dias (sem nuvens: 8–16d)
NDVI/EVI/NDRE a 10–30m. HLS-VI pré-calculados.
2. Gap-Fill SAR
Sentinel-1
6 dias (garantidos)
NDVInc via S1+S2. Coerência InSAR para plantio/colheita.
3. Freq. Alta MR
S3 OLCI + MODIS
1–2 dias
NDVI 250–300m. Visão regional + ESTARFM downscaling.
4. Térmico
Landsat TIR + S3 SLSTR + MODIS
1–8 dias
Evapotranspiração, estresse hídrico.


10.2 Pipeline de Análise por Fase Fenológica
Detecção de Plantio
Primário: Sentinel-1 coerência InSAR (queda ao perturbar solo) + VV (rugosidade). Secundário: Sentinel-2 SWIR (B11/B12) para solo exposto. Confirmação: queda de NDVI abaixo de 0.2.
Detecção de Emergência
Primário: Sentinel-2 SAVI (melhor com solo exposto) e NDVI > 0.15 em trajetória ascendente. Backup: Sentinel-1 VH começa a subir. MODIS/S3 para confirmação regional.
Monitoramento de Evolução
Contínuo: S2/HLS NDVI + EVI + NDRE. Gap-fill: S1 NDVInc. Alta frequência: MODIS/S3 NDVI + ESTARFM downscaling. Térmico: SLSTR/Landsat TIR para estresse hídrico.
Detecção de Colheita
Primário: Sentinel-1 coerência InSAR (aumento súbito) + queda VH > 2 dB. Secundário: S2 NDVI queda abrupta (0.7+ → < 0.25). Confirmação: MODIS/S3 NDVI regional.

11. Referências Acadêmicas e Validação
A metodologia proposta é fundamentada em pesquisa acadêmica extensa. Os componentes individuais (fusão S1-S2, fusão MODIS-Landsat, scores de confiança) são bem estabelecidos. A inovação reside na integração de 6+ sensores com framework de confiança dinâmico.
11.1 Algoritmos de Fusão Espaço-Temporal
Algoritmo
Referência
Resultado Chave
STARFM
Gao, F. et al. (2006). On the blending of the Landsat and MODIS surface reflectance. IEEE TGRS 44(8).
Algoritmo original. R² > 0.9 em áreas homogêneas
ESTARFM
Zhu, X. et al. (2010). An enhanced spatial and temporal adaptive reflectance fusion model. Remote Sens. Environ. 114(10).
Superior em paisagens heterogêneas agrícolas
FSDAF
Zhu, X. et al. (2016). A flexible spatiotemporal method for fusing satellite images with different resolutions. Remote Sens. Environ. 172.
Opera com 1 par. Lida com mudanças abruptas


11.2 Fusão SAR + Óptico
Referência
Ano
Resultado
Fusão S1+S2 para reconstrução NDVI em áreas nubladas via deep learning
2024
r² = 0.85–0.91 validado
Ensemble RF para S1 SAR + dados ambientais → predição NDVI com quantificação de incerteza
2023
Uncertainty quantification integrada
Filgueiras et al. – NDVInc via regressão S1→NDVI (soja/milho, oeste da Bahia)
2019
r² = 0.85–0.91. Gaps eliminados


11.3 Fusão Multi-Sensor e Crop Monitoring
Referência
Ano
Resultado
MODIS+S2 VTCI fusion para monitoramento de seca em nível de campo (BI fusion strategy)
2025
Fusão de índices > fusão de bandas
S2+S3 OLCI spatiotemporal fusion benchmark dataset (689 pares de imagens)
2025
ESTARFM melhor para heterogêneas
Multi-sensor NDVI time series (Landsat+Sentinel+Meteor) para classificação de culturas
2025
F1 = 0.97–1.0 para classificação
HLS ground validation com NDVI terrestre no sul do Brasil (soja)
2024
R² = 0.98 (N=11)
RicEns-Net: S1+S2+S3+MODIS ensemble para yield prediction (soja/trigo)
2025
Multi-modal fusion > single-sensor
Multi-modal Gated Fusion (MMGF) para yield prediction sub-field (soja, Argentina)
2024
R² = 0.68 sub-field, 0.80 field-level


11.4 Avaliação de Inovação
A metodologia proposta não é inteiramente nova, mas representa uma síntese de best-practices. Os componentes individuais (fusão S1-S2, fusão MODIS-Landsat, scoring de confiança) são bem estabelecidos na literatura. A inovação reside na integração de 6+ sensores com framework de confiança dinâmico e propagação de incerteza.
A maioria dos papers foca em fusão de 2 sensores; a integração de 4+ sensores com ponderação dinâmica de confiança é menos comum e representa uma contribuição relevante.

12. Conclusões e Próximos Passos
A estratégia multi-sensor com framework de confiança é a única abordagem capaz de eliminar gaps temporais para monitoramento agrícola no Brasil. A combinação de todos os sensores (gratuitos) permite:
Frequência efetiva de 1–2 dias com scores de confiança de 50–100% (vs. 10–30 dias apenas com S2)
Detecção precisa de todas as fases fenológicas com precisão de 2–10 dias, validada academicamente
Algoritmos de fusão validados (ESTARFM, FSDAF, NDVInc) com r² > 0.85 em contextos agrícolas brasileiros
HLS como acelerador – 9 índices de vegetação pré-calculados a 30m/2–3 dias, eliminando harmonização manual
Zero custo de dados – todos os sensores e plataformas de processamento totalmente gratuitos

Recomendação prioritária: Implementar fusão S1+S2 (NDVInc) como primeira melhoria, seguida de integração HLS-VI para índices harmonizados, e ESTARFM para downscaling MODIS/S3 quando necessário.
