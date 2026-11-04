import pb from '@/lib/pocketbase/client'

// F2 — porta única de acesso aos dados do conector Omie (SPEC-F2-01 v6).
//
// Mudança de paradigma em relação à v5: a âncora é o PEDIDO DE VENDA, não a
// OS. A cadeia é contrato → N pedidos (com parciais) → N NFs → despesas.
// O vínculo despesa→NF é um PAR com estado, e só entra na margem quando
// `confirmado` por uma pessoa.

export type EstadoVinculo =
  | 'sugerido'
  | 'confirmado'
  | 'divergente'
  | 'indeterminado'
  | 'sem_vinculo'

export interface Pedido {
  id: string
  codigo_pedido: number
  sequencial: string
  numero_pedido: string
  contrato_codigo: string
  linha_negocio: string
  categoria_receita: string
  etapa: string
  status_pedido: string
  faturado: boolean
  data_faturamento: string
  valor_total: number | null
  cliente_nome: string
}

export interface NotaFiscal {
  id: string
  pedido_id: string
  sequencial: string
  pedido_numero: string
  numero_nf: string
  serie: string
  chave_nfe: string
  n_id_nf: number | null
  valor: number | null
  valor_liquido: number | null
  data_emissao: string
  status: string
  contrato_codigo: string
  linha_negocio: string
}

export interface Despesa {
  id: string
  codigo_lancamento_omie: number | null
  codigo_lancamento_integracao: string
  valor: number | null
  vencimento: string
  data_pagamento: string
  status: string
  fornecedor_omie: number | null
  categoria_omie: string
  tipo_projeto_despesa: string
  observacao_original: string
  /**
   * "Número da Nota Fiscal associada ao lançamento" (aba Detalhes do CP).
   *
   * O financeiro da Fortimber NÃO usa este campo hoje — referenciam a nota no
   * texto da observação. Quando passarem a usar, este campo tem precedência e
   * o vínculo deixa de ser leitura assistida. Criado agora para que a
   * capacidade exista no dado, não só no código.
   */
  numero_documento_fiscal: string
  numero_documento: string
}

export interface VinculoDespesaNota {
  id: string
  despesa_id: string
  nota_fiscal_id: string
  estado: EstadoVinculo
  criterio: 'texto' | 'manual' | 'documento_fiscal'
  trecho: string
  numero_nf_citado: number | null
  motivo: string
  confirmado_por: string
  confirmado_em: string
}

export interface ProjetoOmie {
  id: string
  codigo: number
  cod_int: string
  nome: string
  escopo: 'receita' | 'despesa'
}

export interface ExecucaoOmie {
  id: string
  metodo: string
  endpoint: string
  direcao: string
  resultado: string
  registros_lidos: number
  registros_aceitos: number
  registros_rejeitados: number
  mensagem_erro: string
  created: string
}

export interface Divergencia {
  id: string
  origem: string
  referencia: string
  descricao: string
  estado: string
  valor_envolvido: number | null
  created: string
}

/** Linha da tela: uma NF com sua receita, despesa confirmada e o que ficou fora. */
export interface LinhaNF {
  id: string
  numero_nf: string
  serie: string
  pedido_numero: string
  contrato_codigo: string
  linha_negocio: string
  cliente: string
  data_emissao: string
  valor_nf: number | null
  /** Despesa CONFIRMADA, rateada quando a despesa cita várias NFs. */
  despesa_confirmada: number
  /** Despesa que cita esta NF mas ninguém confirmou — fora da margem. */
  despesa_pendente: number
  margem: number | null
  margem_percentual: number | null
  qtd_sugeridos: number
  qtd_divergentes: number
}

export interface PainelOmie {
  linhas: LinhaNF[]
  totais: {
    receita: number
    despesa_confirmada: number
    despesa_pendente: number
    margem: number
    margem_percentual: number | null
    /** Cenário otimista: e se TODA sugestão fosse confirmada? Serve para a
     *  diretoria ver o intervalo (pessimista = apurada, otimista = esta). */
    margemSeTudoConfirmado: number
    nfs: number
    pedidos: number
    contratos: number
  }
  porContrato: {
    contrato: string
    receita: number
    despesa_confirmada: number
    despesa_pendente: number
    margem: number | null
    margem_percentual: number | null
    nfs: number
  }[]
  porLinha: {
    linha: string
    receita: number
    despesa_confirmada: number
    despesa_pendente: number
    margem: number | null
    margem_percentual: number | null
    nfs: number
  }[]
  porTipoDespesa: { tipo: string; valor: number }[]
  pendencias: {
    sugeridos: VinculoDespesaNota[]
    divergentes: VinculoDespesaNota[]
    indeterminados: VinculoDespesaNota[]
    semVinculo: VinculoDespesaNota[]
  }
  /** Total de despesas lidas (denominador da adoção do campo). */
  quantidadeDespesas: number
  /** Quantas despesas já vêm com o campo `numero_documento_fiscal` preenchido.
   *  Mede a adoção do processo novo pelo financeiro — hoje deve ser 0. */
  despesasComCampo: number
  /** Quantas sugestões têm aviso de nome divergente (não bloqueiam). */
  sugestoesComAviso: number
  despesasPorId: Record<string, Despesa>
  notasPorId: Record<string, NotaFiscal>
  ultimaExecucao: ExecucaoOmie | null
  execucoesComErro: number
  divergenciasAbertas: number
}

const arred = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100

async function listar<T>(colecao: string, opts: { sort?: string } = {}): Promise<T[]> {
  return (await pb.collection(colecao).getFullList({
    sort: opts.sort ?? '-created',
    requestKey: null,
  })) as unknown as T[]
}

/**
 * Distribui o valor de uma despesa entre as NFs que ela cita.
 *
 * MESMA REGRA do núcleo `omie6.ts` (ratearDespesa): proporcional ao valor da
 * NF, com exceção para coincidência exata de valor. Duplicado aqui porque o
 * front roda no browser e não importa o núcleo (que é do hook); a regra é
 * pequena e provada dos dois lados.
 *
 * PREMISSA PROVISÓRIA (SPEC v6 §10, pergunta 1 em aberto).
 */
export function ratearEntreNotas(
  valorDespesa: number,
  notas: { id: string; valor: number }[],
): Record<string, number> {
  const saida: Record<string, number> = {}
  if (!Number.isFinite(valorDespesa) || valorDespesa <= 0 || notas.length === 0) return saida
  if (notas.length === 1) {
    saida[notas[0].id] = arred(valorDespesa)
    return saida
  }
  const coincidente = notas.filter((n) => Math.abs((n.valor || 0) - valorDespesa) < 0.01)
  if (coincidente.length === 1) {
    for (const n of notas) saida[n.id] = n.id === coincidente[0].id ? arred(valorDespesa) : 0
    return saida
  }
  const base = notas.reduce((s, n) => s + (n.valor || 0), 0)
  if (base <= 0) {
    const parte = valorDespesa / notas.length
    for (const n of notas) saida[n.id] = arred(parte)
    return saida
  }
  let acumulado = 0
  notas.forEach((n, i) => {
    const ultima = i === notas.length - 1
    const v = ultima
      ? arred(valorDespesa - acumulado)
      : arred((valorDespesa * (n.valor || 0)) / base)
    acumulado = arred(acumulado + v)
    saida[n.id] = v
  })
  return saida
}

/** Carrega tudo o que a página /omie mostra e monta os agregados. */
export async function carregarPainelOmie(): Promise<PainelOmie> {
  const [pedidos, notas, despesas, vinculos, execucoes, divergencias] = await Promise.all([
    listar<Pedido>('pedidos', { sort: 'codigo_pedido' }),
    listar<NotaFiscal>('notas_fiscais', { sort: 'numero_nf' }),
    listar<Despesa>('despesas', { sort: 'codigo_lancamento_omie' }),
    listar<VinculoDespesaNota>('despesa_notas'),
    listar<ExecucaoOmie>('execucoes_omie', { sort: '-created' }),
    listar<Divergencia>('divergencias', { sort: '-created' }),
  ])

  const pedidoPorId = new Map(pedidos.map((p) => [p.id, p]))
  const despesaPorId = new Map(despesas.map((d) => [d.id, d]))
  const notaPorId = new Map(notas.map((n) => [n.id, n]))

  // --- agrupa vínculos por despesa e por nota ---
  const vinculosPorDespesa = new Map<string, VinculoDespesaNota[]>()
  const vinculosPorNota = new Map<string, VinculoDespesaNota[]>()
  for (const v of vinculos) {
    const d = vinculosPorDespesa.get(v.despesa_id) ?? []
    d.push(v)
    vinculosPorDespesa.set(v.despesa_id, d)
    if (v.nota_fiscal_id) {
      const n = vinculosPorNota.get(v.nota_fiscal_id) ?? []
      n.push(v)
      vinculosPorNota.set(v.nota_fiscal_id, n)
    }
  }

  // --- rateio: despesa confirmada/sugerida distribuída pelas NFs citadas ---
  const confirmadaPorNota = new Map<string, number>()
  const pendentePorNota = new Map<string, number>()

  for (const [despesaId, vs] of vinculosPorDespesa) {
    const despesa = despesaPorId.get(despesaId)
    if (!despesa || despesa.valor == null) continue

    const confirmadas = vs.filter((v) => v.estado === 'confirmado' && v.nota_fiscal_id)
    const pendentes = vs.filter((v) => v.estado === 'sugerido' && v.nota_fiscal_id)

    const distribuir = (lista: VinculoDespesaNota[], destino: Map<string, number>) => {
      if (lista.length === 0) return
      const notasRef = lista.map((v) => {
        const nf = notaPorId.get(v.nota_fiscal_id)
        return { id: v.nota_fiscal_id, valor: nf?.valor ?? 0 }
      })
      const partes = ratearEntreNotas(despesa.valor ?? 0, notasRef)
      for (const [nfId, valor] of Object.entries(partes)) {
        destino.set(nfId, arred((destino.get(nfId) ?? 0) + valor))
      }
    }

    distribuir(confirmadas, confirmadaPorNota)
    distribuir(pendentes, pendentePorNota)
  }

  // --- linhas por NF ---
  const linhas: LinhaNF[] = notas.map((nf) => {
    const pedido = pedidoPorId.get(nf.pedido_id)
    const receita = nf.valor ?? 0
    const confirmada = confirmadaPorNota.get(nf.id) ?? 0
    const pendente = pendentePorNota.get(nf.id) ?? 0
    const vs = vinculosPorNota.get(nf.id) ?? []
    const margem = arred(receita - confirmada)
    return {
      id: nf.id,
      numero_nf: nf.numero_nf || '—',
      serie: nf.serie || '',
      pedido_numero: nf.pedido_numero || pedido?.numero_pedido || '',
      contrato_codigo: nf.contrato_codigo || pedido?.contrato_codigo || '',
      linha_negocio: nf.linha_negocio || pedido?.linha_negocio || '',
      cliente: pedido?.cliente_nome || '',
      data_emissao: nf.data_emissao,
      valor_nf: nf.valor,
      despesa_confirmada: confirmada,
      despesa_pendente: pendente,
      margem: nf.valor == null ? null : margem,
      margem_percentual: receita > 0 ? arred((margem / receita) * 100) : null,
      qtd_sugeridos: vs.filter((v) => v.estado === 'sugerido').length,
      qtd_divergentes: vs.filter((v) => v.estado === 'divergente').length,
    }
  })

  // --- agregados ---
  const somaReceita = arred(linhas.reduce((s, l) => s + (l.valor_nf ?? 0), 0))
  const somaConfirmada = arred(linhas.reduce((s, l) => s + l.despesa_confirmada, 0))
  const somaPendente = arred(linhas.reduce((s, l) => s + l.despesa_pendente, 0))

  const agrupar = (chaveDe: (l: LinhaNF) => string) => {
    const mapa = new Map<
      string,
      { receita: number; despesa_confirmada: number; despesa_pendente: number; nfs: number }
    >()
    for (const l of linhas) {
      const k = chaveDe(l) || '(não informado)'
      const a = mapa.get(k) ?? { receita: 0, despesa_confirmada: 0, despesa_pendente: 0, nfs: 0 }
      a.receita = arred(a.receita + (l.valor_nf ?? 0))
      a.despesa_confirmada = arred(a.despesa_confirmada + l.despesa_confirmada)
      a.despesa_pendente = arred(a.despesa_pendente + l.despesa_pendente)
      a.nfs++
      mapa.set(k, a)
    }
    return [...mapa.entries()]
      .map(([k, a]) => {
        const margem = arred(a.receita - a.despesa_confirmada)
        return {
          chave: k,
          ...a,
          margem,
          margem_percentual: a.receita > 0 ? arred((margem / a.receita) * 100) : null,
        }
      })
      .sort((x, y) => y.receita - x.receita)
  }

  const porContrato = agrupar((l) => l.contrato_codigo).map((a) => ({
    contrato: a.chave,
    receita: a.receita,
    despesa_confirmada: a.despesa_confirmada,
    despesa_pendente: a.despesa_pendente,
    margem: a.margem,
    margem_percentual: a.margem_percentual,
    nfs: a.nfs,
  }))

  const porLinha = agrupar((l) => l.linha_negocio).map((a) => ({
    linha: a.chave,
    receita: a.receita,
    despesa_confirmada: a.despesa_confirmada,
    despesa_pendente: a.despesa_pendente,
    margem: a.margem,
    margem_percentual: a.margem_percentual,
    nfs: a.nfs,
  }))

  // --- despesa por tipo (o "Projeto" do CP é o tipo de despesa) ---
  const tipoMapa = new Map<string, number>()
  for (const d of despesas) {
    const t = d.tipo_projeto_despesa || '(sem tipo)'
    tipoMapa.set(t, arred((tipoMapa.get(t) ?? 0) + (d.valor ?? 0)))
  }
  const porTipoDespesa = [...tipoMapa.entries()]
    .map(([tipo, valor]) => ({ tipo, valor }))
    .sort((a, b) => b.valor - a.valor)

  // --- pendências: o que espera humano ---
  const pendencias = {
    sugeridos: vinculos.filter((v) => v.estado === 'sugerido'),
    divergentes: vinculos.filter((v) => v.estado === 'divergente'),
    indeterminados: vinculos.filter((v) => v.estado === 'indeterminado'),
    semVinculo: vinculos.filter((v) => v.estado === 'sem_vinculo'),
  }

  // adoção do campo estruturado — o número que diz se o processo deles mudou
  const despesasComCampo = despesas.filter(
    (d) => String(d.numero_documento_fiscal ?? '').trim() !== '',
  ).length
  const sugestoesComAviso = pendencias.sugeridos.filter((v) =>
    String(v.motivo ?? '').includes('difere'),
  ).length

  return {
    despesasComCampo,
    quantidadeDespesas: despesas.length,
    sugestoesComAviso,
    linhas,
    totais: {
      receita: somaReceita,
      despesa_confirmada: somaConfirmada,
      despesa_pendente: somaPendente,
      margem: arred(somaReceita - somaConfirmada),
      margem_percentual:
        somaReceita > 0 ? arred(((somaReceita - somaConfirmada) / somaReceita) * 100) : null,
      margemSeTudoConfirmado: arred(somaReceita - somaConfirmada - somaPendente),
      nfs: notas.length,
      pedidos: pedidos.length,
      contratos: new Set(linhas.map((l) => l.contrato_codigo).filter(Boolean)).size,
    },
    porContrato,
    porLinha,
    porTipoDespesa,
    pendencias,
    despesasPorId: Object.fromEntries(despesas.map((d) => [d.id, d])),
    notasPorId: Object.fromEntries(notas.map((n) => [n.id, n])),
    ultimaExecucao: execucoes[0] ?? null,
    execucoesComErro: execucoes.filter((e) => e.resultado !== 'ok').length,
    divergenciasAbertas: divergencias.filter((d) => d.estado === 'aberta').length,
  }
}

/**
 * Confirma um vínculo sugerido. É a ÚNICA porta para `confirmado`, e registra
 * quem confirmou e quando — sem isso o vínculo não vale.
 */
export async function confirmarVinculo(vinculoId: string, por: string): Promise<void> {
  if (!por) throw new Error('quem confirmou é obrigatório')
  await pb.collection('despesa_notas').update(vinculoId, {
    estado: 'confirmado',
    confirmado_por: por,
    confirmado_em: new Date().toISOString(),
  })
}

/** Rejeita um vínculo sugerido: volta para sem_vinculo com o motivo. */
export async function rejeitarVinculo(vinculoId: string, motivo: string): Promise<void> {
  await pb.collection('despesa_notas').update(vinculoId, {
    estado: 'sem_vinculo',
    nota_fiscal_id: '',
    motivo: motivo || 'rejeitado por revisão humana',
  })
}

/** Resolve uma divergência (revisão humana registrada). */
export async function resolverDivergencia(
  id: string,
  resolucao: string,
  por: string,
): Promise<void> {
  await pb.collection('divergencias').update(id, {
    estado: 'resolvida',
    resolucao,
    resolvido_por: por,
    resolvido_em: new Date().toISOString(),
  })
}
