import pb from '@/lib/pocketbase/client'

// F2 — Fila de faturamento: o pedido do Omie reencontra o contrato.
//
// CONTEXTO QUE A TELA PRECISA DEIXAR VISÍVEL
//
// O contrato nasce aqui; o pedido nasce no Omie no faturamento. Descobrimos
// contra o dado real (04/11/2026) que o código do contrato NÃO é registrado no
// Omie — em 100 pedidos, zero tinham código Fortimber, e o Omie nem tem módulo
// de contrato. Então o vínculo é por SUGESTÃO (cliente + volume + espécie),
// confirmada por uma pessoa.
//
// Duas regras que este serviço materializa:
//  1. sugestão NÃO é vínculo: `contrato_id` só é escrito quando um humano
//     confirma (`confirmarPedido`), nunca pelo cálculo;
//  2. a tela mostra POR QUE o sistema sugeriu. Sugestão sem motivo é
//     indistinguível de chute.

export interface SugestaoFila {
  pedidoId: string
  numeroPedido: string
  cliente: string
  volume: number | null
  contratoSugerido?: string
  contratoId?: string
  score?: number
  confianca?: number
  motivos?: string[]
  ressalvas?: string[]
  estado?: 'ambiguo'
  motivo?: string
  candidatos?: { codigo: string; contratoId: string; score: number }[]
  /** quando o empate é grande, os candidatos vêm agrupados por família */
  familias?: FamiliaFila[]
  /** o que a tela deve dizer, em uma frase */
  orientacao?: string
}

/** Grupo de contratos da mesma família (mãe + filhos) que empataram. */
export interface FamiliaFila {
  familia: string
  candidatos: { codigo: string; contratoId: string; score: number }[]
  melhorScore: number
  m3Total: number | null
  /** a mãe está na disputa (família sem filho ativo) */
  maeDisputando: boolean
  /** a mãe foi excluída porque o faturamento é no filho */
  maeExcluida: boolean
}

export interface SemSugestao {
  pedidoId: string
  numeroPedido: string
  cliente: string
  motivo: string
}

export interface RelatorioSugestao {
  ok: boolean
  regra: string
  catalogo: number
  relatorio: {
    analisados: number
    comSugestao: number
    ambiguos: number
    semCandidato: number
    gravados: number
    fila: SugestaoFila[]
    semSugestao: SemSugestao[]
    erroGravacao?: string
  }
}

/** Roda a sugestão. `gravar: false` serve para simular sem tocar no banco. */
export async function calcularSugestoes(
  opcoes: { gravar?: boolean } = {},
): Promise<RelatorioSugestao> {
  return (await pb.send('/backend/v1/faturamento/sugerir', {
    method: 'POST',
    body: { gravar: opcoes.gravar !== false, limite: 500 },
  })) as unknown as RelatorioSugestao
}

/**
 * Confirma o vínculo de um pedido a um contrato.
 *
 * É a ÚNICA porta para `contrato_id`. Grava quem e quando — um vínculo sem
 * autor é indistinguível de um vínculo inventado, e é isso que faz a
 * confirmação valer como controle.
 */
export async function confirmarPedido(
  pedidoId: string,
  contratoId: string,
  por: string,
): Promise<void> {
  if (!por) throw new Error('quem confirmou é obrigatório')
  if (!contratoId) throw new Error('o contrato é obrigatório')
  await pb.collection('pedidos').update(pedidoId, {
    contrato_id: contratoId,
    contrato_confirmado_por: por,
    contrato_confirmado_em: new Date().toISOString(),
  })
}

/**
 * Rejeita a sugestão.
 *
 * Marca o pedido para não ser re-sugerido com a mesma proposta. Sem isso a
 * fila devolveria a sugestão recusada na próxima rodada, e a pessoa recusaria
 * de novo — fila que não esvazia deixa de ser consultada.
 */
export async function rejeitarSugestao(pedidoId: string, por: string): Promise<void> {
  if (!por) throw new Error('quem rejeitou é obrigatório')
  await pb.collection('pedidos').update(pedidoId, {
    sugestao_rejeitada_por: por,
    sugestao_rejeitada_em: new Date().toISOString(),
    sugestao_score: 0,
  })
}

export interface PedidoAberto {
  id: string
  codigo_pedido: number
  numero_pedido: string
  sequencial: string
  cliente_nome: string
  descricao_produto: string
  volume_pedido: number | null
  volume_faturado: number | null
  data_pedido: string
  data_faturamento: string
  valor_total: number | null
  contrato_codigo: string
  contrato_id: string
  contrato_confirmado_por: string
  contrato_confirmado_em: string
  sugestao_contrato_id: string
  sugestao_score: number | null
  sugestao_motivo: string
  sugestao_rejeitada_em: string
  casamento_estado: string
  casamento_motivo: string
}

/** Pedidos que ainda não têm contrato nem confirmação — o universo da fila. */
export async function pedidosSemContrato(): Promise<PedidoAberto[]> {
  const lista = await pb.collection('pedidos').getFullList({
    filter: 'contrato_id = "" && contrato_confirmado_por = ""',
    sort: '-codigo_pedido',
    requestKey: null,
  })
  return lista as unknown as PedidoAberto[]
}

/** Pedidos já ligados a um contrato (para a aba de resolvidos). */
export async function pedidosResolvidos(): Promise<PedidoAberto[]> {
  const lista = await pb.collection('pedidos').getFullList({
    filter: 'contrato_id != ""',
    sort: '-contrato_confirmado_em',
    requestKey: null,
  })
  return lista as unknown as PedidoAberto[]
}

/** Contratos para o seletor manual, quando a sugestão não serve. */
export async function contratosParaEscolha(): Promise<
  { id: string; codigo: string; cliente: string; especie: string; m3: number | null }[]
> {
  const lista = await pb.collection('contratos').getFullList({
    sort: 'codigo',
    requestKey: null,
  })
  return (lista as unknown as Record<string, unknown>[])
    .filter((c) => !String(c.cancelado_em ?? '').trim())
    .map((c) => ({
      id: String(c.id),
      codigo: String(c.codigo ?? ''),
      cliente: String(c.cliente ?? ''),
      especie: String(c.especie ?? c.produto ?? ''),
      m3: c.m3_contrato == null ? null : Number(c.m3_contrato),
    }))
}

export const brl = (v: number | null | undefined): string =>
  v == null
    ? '—'
    : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 })

export const m3 = (v: number | null | undefined): string =>
  v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} m³`

export const dataBR = (iso: string): string =>
  iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—'
