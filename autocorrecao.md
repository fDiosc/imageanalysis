AgroMonitor — Auto-Correção de Polígonos de Talhão
Documento de Implementação para Vibe Coder

Contexto do Problema
O AgroMonitor monitora talhões agrícolas via NDVI satelital para detectar padrões fenológicos (SOS/EOS), projetar colheita e gerar alertas. O problema ocorre quando o polígono cadastrado pelo cliente cobre áreas além do talhão: vegetação nativa, estruturas, estradas, corpos d'água. Isso contamina o sinal NDVI e causa falhas na detecção da cultura.
Exemplo real: Caso camadaquesto, Guarapuava/PR. Polígono engloba lavoura de soja + mata nativa densa. Peak NDVI 0.88, Amplitude 0.34, Média NDVI 0.74. Modelo não detectou SOS/EOS. Amplitude esperada para soja pura: 0.45-0.60+.
Objetivo: Criar subcamada "talhão efetivo" dentro do polígono original contendo apenas área de cultivo. Polígono original preservado como referência cadastral. Cálculos de NDVI/fenologia/projeção usam apenas o talhão efetivo.

⚠️ REGRA CRÍTICA: O polígono original do cliente NUNCA é alterado. Subcamada é entidade separada vinculada ao polígono pai.


FORMATO 1: Variância Temporal NDVI
Abordagem puramente computacional, sem dependências externas de ML.
Princípio
Lavoura = alta variabilidade temporal NDVI (solo exposto → pico → senescência).
Vegetação nativa/estruturas/água = baixa variabilidade (estável o ano todo).
Coeficiente de variação (CV = std / mean) pixel a pixel separa as classes.
Stack
bashpip install numpy rasterio shapely scipy geopandas
Passo 1: Coletar Série Temporal NDVI
Buscar todas as cenas NDVI dos últimos 12-18 meses para o polígono. Mínimo 15 cenas. Resolução 10m (Sentinel-2).
pythonimport numpy as np
import rasterio
from rasterio.mask import mask as rio_mask
import geopandas as gpd

def load_ndvi_stack(polygon_geojson, ndvi_file_paths):
    """
    Carrega stack de NDVI para o poligono.
    Args:
        polygon_geojson: GeoJSON do poligono original
        ndvi_file_paths: lista de paths para rasters NDVI
    Returns:
        ndvi_stack: np.array shape (n_scenes, height, width)
        transform: rasterio transform para georreferenciar
        crs: sistema de coordenadas
    """
    gdf = gpd.GeoDataFrame.from_features([polygon_geojson])
    shapes = gdf.geometry.values
    
    stack = []
    for path in ndvi_file_paths:
        with rasterio.open(path) as src:
            out_image, out_transform = rio_mask(
                src, shapes, crop=True, nodata=np.nan
            )
            stack.append(out_image[0])
    
    ndvi_stack = np.array(stack)
    return ndvi_stack, out_transform, src.crs
Passo 2: Calcular Coeficiente de Variação
pythondef compute_cv_mask(ndvi_stack, cv_threshold=0.15):
    """
    Calcula mascara de area cultivada via CV temporal.
    Args:
        ndvi_stack: shape (n_scenes, H, W)
        cv_threshold: pixels com CV > threshold = lavoura
            - 0.12-0.15: conservador (mais area como lavoura)
            - 0.18-0.22: agressivo (corta mais areas ambiguas)
            - RECOMENDADO INICIAL: 0.15
    Returns:
        mask: np.array bool shape (H, W). True = lavoura.
    """
    with np.errstate(divide='ignore', invalid='ignore'):
        mean_ndvi = np.nanmean(ndvi_stack, axis=0)
        std_ndvi = np.nanstd(ndvi_stack, axis=0)
        cv = np.where(mean_ndvi > 0.1, std_ndvi / mean_ndvi, 0)
    
    # NDVI minimo muito alto = mata (sempre verde)
    min_ndvi = np.nanmin(ndvi_stack, axis=0)
    is_permanent_veg = min_ndvi > 0.55
    
    # CV alto E nao e vegetacao permanente
    mask = (cv > cv_threshold) & (~is_permanent_veg)
    
    return mask, cv

Sobre o threshold 0.15: Funciona bem para soja no sul do Brasil. Para outras culturas/regiões, pode precisar ajuste. Implementar como parâmetro configurável por cultura. A regra do min_ndvi > 0.55 captura mata que eventualmente tenha CV alto por variação sazonal leve.

Passo 3: Limpeza Morfológica
pythonfrom scipy import ndimage

def clean_mask(mask, min_area_pixels=50):
    """
    Limpa mascara removendo ruido e suavizando bordas.
    Args:
        mask: bool array (H, W)
        min_area_pixels: clusters menores que isso sao removidos
            - Sentinel-2 10m: 50 pixels = 0.5 hectare
    Returns:
        cleaned_mask: bool array (H, W)
    """
    struct = ndimage.generate_binary_structure(2, 2)
    closed = ndimage.binary_closing(mask, structure=struct, iterations=2)
    opened = ndimage.binary_opening(closed, structure=struct, iterations=1)
    
    labeled, num_features = ndimage.label(opened)
    sizes = ndimage.sum(opened, labeled, range(1, num_features + 1))
    cleaned = np.isin(labeled, np.where(np.array(sizes) >= min_area_pixels)[0] + 1)
    
    return cleaned.astype(bool)
Passo 4: Vetorização e Interseção
pythonfrom rasterio.features import shapes as rio_shapes
from shapely.geometry import shape, mapping
from shapely.ops import unary_union

def vectorize_mask(mask, transform, crs, original_polygon_geojson):
    """
    Converte mascara raster em GeoJSON do talhao efetivo.
    Returns:
        effective_geojson: GeoJSON do talhao efetivo
        stats: dict com metricas de cobertura
    """
    mask_uint8 = mask.astype(np.uint8)
    polygons = []
    for geom, value in rio_shapes(mask_uint8, transform=transform):
        if value == 1:
            polygons.append(shape(geom))
    
    if not polygons:
        return None, {'error': 'Nenhuma area de lavoura detectada'}
    
    cropland = unary_union(polygons)
    original = shape(original_polygon_geojson['geometry'])
    effective = cropland.intersection(original)
    effective = effective.simplify(5.0, preserve_topology=True)
    
    stats = {
        'original_area_ha': original.area / 10000,
        'effective_area_ha': effective.area / 10000,
        'coverage_pct': (effective.area / original.area) * 100,
        'removed_area_ha': (original.area - effective.area) / 10000,
    }
    
    return mapping(effective), stats
Passo 5: Pipeline Completo
pythondef generate_effective_field(
    polygon_geojson,
    ndvi_file_paths,
    cv_threshold=0.15,
    min_area_ha=0.5,
    min_coverage_pct=20.0,
    max_coverage_pct=95.0,
):
    """
    Pipeline completo: gera talhao efetivo a partir do poligono.
    
    Returns:
        result: dict com:
            - effective_geojson: GeoJSON ou None
            - stats: metricas
            - status: 'ok' | 'needs_review' | 'original_ok' | 'error'
            - message: descricao do resultado
    """
    stack, transform, crs = load_ndvi_stack(polygon_geojson, ndvi_file_paths)
    
    if stack.shape[0] < 10:
        return {
            'status': 'error',
            'message': f'Cenas insuficientes: {stack.shape[0]} (min 10)'
        }
    
    raw_mask, cv_array = compute_cv_mask(stack, cv_threshold)
    
    pixel_res = abs(transform[0])
    pixel_area_ha = (pixel_res ** 2) / 10000
    min_pixels = int(min_area_ha / pixel_area_ha)
    
    clean = clean_mask(raw_mask, min_area_pixels=min_pixels)
    
    effective, stats = vectorize_mask(clean, transform, crs, polygon_geojson)
    
    if effective is None:
        return {
            'status': 'needs_review',
            'message': 'Nenhuma lavoura detectada - verificar poligono'
        }
    
    coverage = stats['coverage_pct']
    if coverage > max_coverage_pct:
        return {
            'effective_geojson': None,
            'stats': stats,
            'status': 'original_ok',
            'message': f'Cobertura {coverage:.0f}% - poligono original ok'
        }
    elif coverage < min_coverage_pct:
        return {
            'effective_geojson': effective,
            'stats': stats,
            'status': 'needs_review',
            'message': f'Cobertura {coverage:.0f}% - muito baixa, revisar'
        }
    else:
        return {
            'effective_geojson': effective,
            'stats': stats,
            'status': 'ok',
            'message': f'Talhao efetivo gerado: {coverage:.0f}% do original'
        }
Passo 6: Persistência no Banco
sql-- Schema sugerido (PostGIS)

ALTER TABLE fields ADD COLUMN effective_geometry GEOMETRY(MultiPolygon, 4326);
ALTER TABLE fields ADD COLUMN effective_coverage_pct FLOAT;
ALTER TABLE fields ADD COLUMN effective_status VARCHAR(20);
  -- 'ok', 'needs_review', 'original_ok', 'error'
ALTER TABLE fields ADD COLUMN effective_generated_at TIMESTAMP;
ALTER TABLE fields ADD COLUMN effective_cv_threshold FLOAT;

-- Query para buscar geometria ativa:
SELECT 
  COALESCE(effective_geometry, geometry) AS active_geometry,
  effective_status
FROM fields
WHERE id = :field_id;
Passo 7: Integração com Pipeline Existente
python# ANTES (pipeline atual):
geometry = field.geometry  # poligono original

# DEPOIS (com talhao efetivo):
geometry = field.effective_geometry or field.geometry

# O resto do pipeline (calculo NDVI, fenologia, projecao) permanece IDENTICO.
Quando Executar

No cadastro de novo polígono (após acumular 10+ cenas NDVI)
Reprocessamento manual (botão "Reprocessar" no dashboard)
Batch noturno para toda a carteira (1x por safra)
Quando o alerta de cultura é disparado (indicador de polígono problemático)

Critérios de Aceite — Formato 1

 Polígono original NUNCA é alterado
 Subcamada visível no mapa com transparência diferente do original
 Alertas de cultura reduzem em >50% nos polígonos com subcamada
 Cobertura 20-95% gera subcamada automaticamente
 Cobertura <20% ou >95% gera flag para revisão ou mantém original
 Tempo de processamento <30s por polígono


FORMATO 2: Variância Temporal + SAM Agentic Workflow
Extende o Formato 1 com SAM via Roboflow API como refinador de bordas e Claude multimodal como supervisor de qualidade.
Fluxo Agêntico
[Polígono Original]
       |
       v
[Etapa 1: Variância Temporal] -----> coverage > 95%? --> Manter Original
       |
       v  (coverage 20-95%)
                                ----> coverage 60-95% com mask limpa? --> Aceitar
       |
       v  (coverage 20-60% OU mask fragmentada)
[Etapa 2: SAM Refinamento]    -----> bordas suaves? --> Aceitar
       |
       v  (bordas irregulares ou ambíguas)
[Etapa 3: Claude Vision QA]   -----> validado? --> Aceitar
       |
       v  (rejeitado)
[FLAG: Revisão Humana]
Configuração Roboflow
Workspace: Agro Monitor. Private API Key já criada. Usar endpoint de segmentação com SAM.
Free tier: 1000 inferências/mês. Para produção: plano Growth.
Stack Adicional
bashpip install inference-sdk requests pillow anthropic
Passo 1: Variância Temporal (idêntico Formato 1)
Executar pipeline do Formato 1. Decidir escalação:
pythondef should_escalate_to_sam(variance_result):
    """Decide se escala para SAM baseado no resultado da variancia."""
    if variance_result['status'] == 'error':
        return False
    
    coverage = variance_result.get('stats', {}).get('coverage_pct', 0)
    
    if 20 <= coverage <= 60:
        return True
    
    geojson = variance_result.get('effective_geojson')
    if geojson and geojson['type'] == 'MultiPolygon':
        num_parts = len(geojson['coordinates'])
        if num_parts > 3:
            return True
    
    return False
Passo 2: Gerar Imagem RGB para SAM
pythonfrom PIL import Image
import io
import base64

def prepare_image_for_sam(rgb_raster_path, polygon_geojson):
    """
    Prepara imagem RGB recortada pelo poligono para SAM.
    """
    gdf = gpd.GeoDataFrame.from_features([polygon_geojson])
    
    with rasterio.open(rgb_raster_path) as src:
        out_image, out_transform = rio_mask(
            src, gdf.geometry.values, crop=True
        )
    
    rgb = np.moveaxis(out_image[:3], 0, -1)
    if rgb.max() > 255:
        rgb = (rgb / rgb.max() * 255).astype(np.uint8)
    
    img = Image.fromarray(rgb)
    buffer = io.BytesIO()
    img.save(buffer, format='PNG')
    image_base64 = base64.b64encode(buffer.getvalue()).decode()
    
    return image_base64, out_transform
Passo 3: Chamar SAM via Roboflow
pythonimport requests

ROBOFLOW_API_KEY = 'SUA_PRIVATE_API_KEY'  # do workspace Agro Monitor

def refine_with_sam(image_base64, prompt_points, prompt_labels):
    """
    Usa SAM via Roboflow para refinar segmentacao.
    Args:
        image_base64: imagem PNG em base64
        prompt_points: lista de [x, y] em coordenadas de pixel
        prompt_labels: lista de 1 (foreground/lavoura) ou 0 (background/mata)
    """
    url = 'https://outline.roboflow.com/sam2-p4yw4/1'
    
    response = requests.post(
        url,
        params={'api_key': ROBOFLOW_API_KEY},
        json={
            'image': {'type': 'base64', 'value': image_base64},
            'point_coords': prompt_points,
            'point_labels': prompt_labels,
        },
        headers={'Content-Type': 'application/json'}
    )
    
    result = response.json()
    return decode_sam_mask(result)


def generate_prompt_points(variance_mask, num_fg=5, num_bg=3):
    """
    Gera pontos de prompt para SAM a partir da mascara de variancia.
    """
    from scipy import ndimage
    
    labeled_fg, n_fg = ndimage.label(variance_mask)
    fg_points = []
    for i in range(1, min(n_fg + 1, num_fg + 1)):
        ys, xs = np.where(labeled_fg == i)
        if len(xs) > 0:
            fg_points.append([int(np.median(xs)), int(np.median(ys))])
    
    bg_mask = ~variance_mask
    labeled_bg, n_bg = ndimage.label(bg_mask)
    bg_points = []
    for i in range(1, min(n_bg + 1, num_bg + 1)):
        ys, xs = np.where(labeled_bg == i)
        if len(xs) > 0:
            bg_points.append([int(np.median(xs)), int(np.median(ys))])
    
    points = fg_points + bg_points
    labels = [1] * len(fg_points) + [0] * len(bg_points)
    
    return points, labels

NOTA: O endpoint exato do SAM pode variar. Consultar docs.roboflow.com/inference/sam para URL e payload corretos. A lógica de prompt_points/prompt_labels é padrão do SAM.

Passo 4: Claude Vision como QA
pythonfrom anthropic import Anthropic

client = Anthropic()  # usa ANTHROPIC_API_KEY do env

def validate_with_claude_vision(image_base64, original_stats, effective_stats):
    """
    Usa Claude Vision para validar se o talhao efetivo faz sentido.
    """
    prompt = f"""Voce e um agronomo especialista analisando imagem de satelite.

    CONTEXTO:
    - Poligono original: {original_stats['area_ha']:.1f} ha
    - Talhao efetivo proposto: {effective_stats['area_ha']:.1f} ha
    - Cobertura: {effective_stats['coverage_pct']:.0f}%
    - Cultura declarada: Soja

    A imagem mostra o poligono original. Areas verdes uniformes e geometricas
    sao lavoura. Vegetacao densa irregular sao mata nativa.

    PERGUNTA: O recorte que removeu {100 - effective_stats['coverage_pct']:.0f}%
    da area faz sentido agronomico?

    Responda APENAS em JSON:
    {{
        "approved": true/false,
        "confidence": 0.0-1.0,
        "reasoning": "explicacao curta",
        "suggested_action": "accept" | "reject" | "manual_review"
    }}"""
    
    response = client.messages.create(
        model='claude-sonnet-4-5-20250514',
        max_tokens=500,
        messages=[{
            'role': 'user',
            'content': [
                {
                    'type': 'image',
                    'source': {
                        'type': 'base64',
                        'media_type': 'image/png',
                        'data': image_base64,
                    }
                },
                {'type': 'text', 'text': prompt}
            ]
        }]
    )
    
    import json
    return json.loads(response.content[0].text)
Passo 5: Orquestrador Agêntico
pythondef agentic_field_correction(
    polygon_geojson,
    ndvi_file_paths,
    rgb_raster_path,
    cv_threshold=0.15,
):
    """
    Pipeline agentico completo com 3 camadas de refinamento.
    Cada camada so e acionada se a anterior nao for suficiente.
    """
    result = {'stages_used': []}
    
    # === ETAPA 1: Variancia Temporal ===
    variance_result = generate_effective_field(
        polygon_geojson, ndvi_file_paths, cv_threshold
    )
    result['stages_used'].append('variance')
    result['variance'] = variance_result
    
    if variance_result['status'] in ('original_ok', 'error'):
        result['final'] = variance_result
        return result
    
    coverage = variance_result.get('stats', {}).get('coverage_pct', 0)
    if variance_result['status'] == 'ok' and coverage >= 60:
        result['final'] = variance_result
        return result
    
    # === ETAPA 2: SAM Refinamento ===
    try:
        image_b64, img_transform = prepare_image_for_sam(
            rgb_raster_path, polygon_geojson
        )
        
        stack, transform, crs = load_ndvi_stack(
            polygon_geojson, ndvi_file_paths
        )
        raw_mask, _ = compute_cv_mask(stack, cv_threshold)
        points, labels = generate_prompt_points(raw_mask)
        
        sam_mask = refine_with_sam(image_b64, points, labels)
        sam_clean = clean_mask(sam_mask)
        sam_geojson, sam_stats = vectorize_mask(
            sam_clean, img_transform, crs, polygon_geojson
        )
        
        result['stages_used'].append('sam')
        result['sam'] = {
            'effective_geojson': sam_geojson,
            'stats': sam_stats,
            'status': 'ok' if sam_geojson else 'error'
        }
        
        sam_coverage = sam_stats.get('coverage_pct', 0) if sam_stats else 0
        if sam_geojson and 30 <= sam_coverage <= 95:
            result['final'] = result['sam']
            return result
    except Exception as e:
        result['sam_error'] = str(e)
    
    # === ETAPA 3: Claude Vision QA ===
    try:
        if 'image_b64' not in dir():
            image_b64, _ = prepare_image_for_sam(
                rgb_raster_path, polygon_geojson
            )
        
        best = result.get('sam', variance_result)
        qa = validate_with_claude_vision(
            image_b64,
            {'area_ha': variance_result['stats']['original_area_ha']},
            {
                'area_ha': best['stats']['effective_area_ha'],
                'coverage_pct': best['stats']['coverage_pct']
            }
        )
        
        result['stages_used'].append('claude_qa')
        result['claude_qa'] = qa
        
        if qa['approved'] and qa['suggested_action'] == 'accept':
            result['final'] = best
        else:
            result['final'] = {
                'status': 'needs_review',
                'message': f'Claude QA: {qa["reasoning"]}',
                'effective_geojson': best.get('effective_geojson'),
                'stats': best.get('stats'),
            }
    except Exception as e:
        result['claude_qa_error'] = str(e)
        result['final'] = variance_result  # fallback seguro
    
    return result
Custos Estimados (1000 polígonos)
ComponenteCusto/chamada1000 polígonosNotasVariância Temporal~$0 (compute)~$0Roda em CPUSAM Roboflow~$0.001/inferência~$1Free tier: 1000/mêsClaude Vision QA~$0.01/chamada~$3-5**Só ~30% escalamTOTAL~$4-6Para toda a carteira
Critérios de Aceite Adicionais — Formato 2

 SAM só é chamado quando variância gera cobertura 20-60% ou máscara fragmentada (>3 partes)
 Claude Vision só é chamado quando SAM não resolve
 Cada etapa registra logs com stage_used, tempo de execução e resultado
 Fallback sempre retorna para resultado da variância (nunca quebra)
 API Roboflow com retry (3x) e timeout de 30s
 Claude Vision com timeout de 60s e fallback para aceitar resultado do SAM


Roadmap
FasePrazoEntregaDependências1Semana 1Pipeline variância temporal para 1 polígonoAcesso a rasters NDVI2Semana 1-2Batch para carteira + persistência no bancoSchema PostGIS aprovado3Semana 2Integração SAM Roboflow + testesAPI Key Roboflow ativa4Semana 2-3Claude Vision QA + orquestrador agênticoAPI Key Anthropic5Semana 3UI: subcamada no mapa + indicador de statusFases 1-4 completas6Semana 4Validação com 50+ polígonos problemáticos reaisDados de teste selecionados

