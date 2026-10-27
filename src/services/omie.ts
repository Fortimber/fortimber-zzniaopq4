import pb from '@/lib/pocketbase/client'

// F2 — porta única de acesso aos dados do conector Omie (SPEC-F2-01 v5).
// Nenhum componente fala com o PocketBase direto: tudo passa por aqui.

export interface NotaFiscal {
  id: string
  contrato_id: string
  numero_nf: string
  serie: string
  valor: number | null
  valor_liquido: number | null
  data_emissao: string
  status: 'emitida' | 'cancelada' | 'pendente'
  os_omie: number | null
  numero_os: string
  codigo_integracao_os: string
  projeto_omie: number | null
  vinculo_os: 'convencao' | 'associado' | 'sem_vinculo'
  motivo_vinculo: string
}

export interface Despesa {
  id: string
  nota_fiscal_id: string
  tipo_despesa_id: string
  valor: number | null
  vencimento: string
  data_pagamento: string
  status: 'emaberto' | 'pago' | 'parcial' | 'cancelado' | 'atrasado'
  fornecedor_omie: number | null
  categoria_omie: string
  projeto_omie: number | null
  codigo_lancamento_omie: number | null
  codigo_lancamento_integracao: string
  origem_vinculo: 'projeto' | 'integracao' | 'texto_nao_confiavel'
  observacao_original: string
}

export interface Divergencia {
  id: string
  origem: 'os_sem_contrato' | 'despesa_sem_nf' | 'valor_divergente' | 'fonte_ausente' | 'outro'
  referencia: string
  descricao: string
  estado: 'aberta' | 'em_analise' | 'resolvida' | 'ignorada'
  resolucao: string
  valor_envolvido: number | null
  created: string
}

export interface ExecucaoOmie {
  id: string
  metodo: string
  endpoint: string
  direcao: 'leitura' | 'escrita'
  iniciado_em: string
  finalizado_em: string
  resultado: 'ok' | 'erro' | 'bloqueado'
  registros_lidos: number
  registros_aceitos: number
  registros_rejeitados: number
  mensagem_erro: string
  created: string
}

export interface ProjetoOmie {
  id: string
  codigo: number
  cod_int: string
  nome: string
  nota_fiscal_id: string
}

export interface TipoDespesa {
  id: string
  nome: string
  categoria_omie: string
  fornecedor_padrao: string
  recorrencia: string
  base_calculo: string
  ativo: boolean
}

export interface ResumoNF {
  id: string
  numero_nf: string
  numero_os: string
  contrato_codigo: string
  valor_nf: number | null
  despesas_vinculadas: number
  despesas_sem_vinculo: number
  margem: number | null
  margem_percentual: number | null
  lacunas: number
  vinculo_os: string
}

export interface PainelOmie {
  nfs: ResumoNF[]
  totais: {
    valor_nf: number
    despesas_vinculadas: number
    margem: number
    margem_percentual: number | null
    lacunas: number
    nfs: number
  }
  divergenciasAbertas: number
  valorSemVinculo: number
  despesasSemVinculo: Despesa[]
  ultimaExecucao: ExecucaoOmie | null
  execucoesComErro: number
}

async function listar<T>(
  colecao: string,
  opts: { sort?: string; expand?: string } = {},
): Promise<T[]> {
  return (await pb.collection(colecao).getFullList({
    sort: opts.sort ?? '-created',
    expand: opts.expand ?? '',
    requestKey: null,
  })) as unknown as T[]
}

/** Carrega tudo o que a página /omie mostra, em paralelo. */
export async function carregarPainelOmie(): Promise<PainelOmie> {
  const [nfs, despesas, divergencias, execucoes, contratos] = await Promise.all([
    listar<NotaFiscal>('notas_fiscais', { sort: 'os_omie' }),
    listar<Despesa>('despesas', { sort: 'codigo_lancamento_omie' }),
    listar<Divergencia>('divergencias', { sort: '-created' }),
    listar<ExecucaoOmie>('execucoes_omie', { sort: '-created' }),
    listar<{ id: string; codigo: string }>('contratos', { sort: 'codigo' }),
  ])

  const codigoContrato = new Map(contratos.map((c) => [c.id, c.codigo]))

  // despesas agrupadas por NF
  const despesasPorNF = new Map<string, Despesa[]>()
  const semVinculo: Despesa[] = []
  for (const d of despesas) {
    if (d.nota_fiscal_id) {
      const atual = despesasPorNF.get(d.nota_fiscal_id) ?? []
      atual.push(d)
      despesasPorNF.set(d.nota_fiscal_id, atual)
    } else {
      semVinculo.push(d)
    }
  }

  const resumos: ResumoNF[] = nfs.map((nf) => {
    const daNF = despesasPorNF.get(nf.id) ?? []
    const vinculadas = daNF.reduce((s, d) => s + (d.valor ?? 0), 0)
    const valorNF = nf.valor ?? 0
    const margem = valorNF - vinculadas
    return {
      id: nf.id,
      numero_nf: nf.numero_nf || '—',
      numero_os: nf.numero_os,
      contrato_codigo: codigoContrato.get(nf.contrato_id) ?? '',
      valor_nf: nf.valor,
      despesas_vinculadas: vinculadas,
      despesas_sem_vinculo: semVinculo.reduce((s, d) => s + (d.valor ?? 0), 0),
      margem: nf.valor == null ? null : margem,
      margem_percentual: valorNF > 0 ? Math.round((margem / valorNF) * 10000) / 100 : null,
      lacunas: divergencias.filter((d) => d.origem === 'despesa_sem_nf' && d.estado === 'aberta')
        .length,
      vinculo_os: nf.vinculo_os,
    }
  })

  const somaNF = resumos.reduce((s, r) => s + (r.valor_nf ?? 0), 0)
  const somaDesp = resumos.reduce((s, r) => s + r.despesas_vinculadas, 0)
  const somaSemVinculo = semVinculo.reduce((s, d) => s + (d.valor ?? 0), 0)

  return {
    nfs: resumos,
    totais: {
      valor_nf: somaNF,
      despesas_vinculadas: somaDesp,
      margem: somaNF - somaDesp,
      margem_percentual:
        somaNF > 0 ? Math.round(((somaNF - somaDesp) / somaNF) * 10000) / 100 : null,
      lacunas: divergencias.filter((d) => d.estado === 'aberta').length,
      nfs: resumos.length,
    },
    divergenciasAbertas: divergencias.filter((d) => d.estado === 'aberta').length,
    valorSemVinculo: somaSemVinculo,
    despesasSemVinculo: semVinculo,
    ultimaExecucao: execucoes[0] ?? null,
    execucoesComErro: execucoes.filter((e) => e.resultado !== 'ok').length,
  }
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

/** Registra/atualiza o espelho do projeto do Omie (vínculo despesa→NF). */
export async function espelharProjeto(entrada: {
  codigo: number
  codInt: string
  nome?: string
  notaFiscalId?: string
}): Promise<void> {
  await pb.send('/backend/v1/omie/projeto', {
    method: 'POST',
    body: {
      codigo: entrada.codigo,
      cod_int: entrada.codInt,
      nome: entrada.nome ?? '',
      nota_fiscal_id: entrada.notaFiscalId ?? '',
    },
  })
}
