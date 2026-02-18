/**
 * Correction QA Prompt Builder
 * Generates the prompt for Gemini 3 Flash Vision QA validation
 * of the field correction (auto-correção de talhão).
 *
 * Adapted from autocorrecao.md Passo 4 (Claude Vision QA),
 * using Gemini 3 Flash as the orchestrator.
 */

export interface CorrectionQaPromptParams {
  originalAreaHa: number;
  effectiveAreaHa: number;
  coveragePct: number;
  removedPct: number;
  stagesUsed: string[];
}

export function buildCorrectionQaPrompt(params: CorrectionQaPromptParams): string {
  return `Voce e um agronomo especialista em sensoriamento remoto analisando imagem de satelite Sentinel-2.

CONTEXTO:
- Poligono original cadastrado: ${params.originalAreaHa.toFixed(1)} ha
- Talhao efetivo proposto (subcamada): ${params.effectiveAreaHa.toFixed(1)} ha
- Cobertura efetiva: ${params.coveragePct.toFixed(0)}%
- Area removida: ${params.removedPct.toFixed(0)}% do poligono original
- Etapas processadas: ${params.stagesUsed.join(" -> ")}

TAREFA:
Analise a imagem de satelite (True Color, Sentinel-2) mostrando o poligono original.
Determine se o recorte proposto faz sentido agronomico.

CRITERIOS DE AVALIACAO:
1. LAVOURA: areas verdes com padrao geometrico regular e uniforme sao lavoura ativa
2. MATA NATIVA: vegetacao densa e irregular, geralmente mais escura, com textura heterogenea
3. INFRAESTRUTURA: estradas, construcoes, pivots centrais (circulos), carreadores
4. CORPOS D'AGUA: lagos, represas, rios - reflexao escura/azulada
5. SOLO EXPOSTO: areas marrom/beige sem vegetacao

REGRAS:
- Se o recorte removeu APENAS areas que claramente NAO sao lavoura (mata, agua, estruturas): APROVAR
- Se o recorte removeu areas que PARECEM ser lavoura ativa: REJEITAR
- Se a situacao e ambigua (epoca entre-safra, area de transicao): REVISAO MANUAL
- Cobertura efetiva entre 30-90% e tipica para poligonos com contaminacao
- Cobertura efetiva <20% sugere poligono muito errado ou area sem cultura

Responda APENAS em JSON valido, sem markdown:
{
  "approved": true ou false,
  "confidence": 0.0 a 1.0,
  "reasoning": "explicacao curta em portugues do que foi observado na imagem",
  "suggested_action": "accept" ou "reject" ou "manual_review"
}`;
}
