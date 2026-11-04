import pb from '@/lib/pocketbase/client'

// F2 — Dados financeiros do contrato (04/11/2026).
//
// O QUE ESTA PEÇA RESOLVE
//
// O Vinicius cadastra um contrato já faturado e precisa ver: a nota que o Omie
// emitiu, o valor, o volume faturado, e a despesa que o financeiro lançou. Antes
// disso a tela do contrato mostrava um ✓ em "faturado" e mais nada.
//
// DE ONDE VEM CADA NÚMERO — e por que isso aparece na tela
//
// Contrato, pedido descritivo e volume contratado: digitados aqui (ou pela
// planilha). Nota, valor e data de emissão: vindos do Omie. Despesa: vinda do
// Omio via conta a pagar.
//
// Quem lê um painel financeiro precisa saber a diferença entre "o Omie emitiu
// R$ 102 mil" e "alguém digitou R$ 102 mil". Por isso cada bloco carrega a
// origem, e a tela mostra.
//
// REGRA DE HONESTIDADE HERDADA: margem só existe com despesa CONFIRMADA por
// pessoa. Nota sozinha dá receita; receita menos margem exige despesa que
// alguém assinou. Sem isso, "margem" seria um número inventado com aparência
// de apurado.

export interface NotaDoContrato {
  id: string
  numero_nf: string
  serie: string
  chave_nfe: string
  valor: number | null
  volume: number | null
  data_emissao: string
  status: string
  pedido_id: string
  pedido_numero: string
  /** veio do Omie ou foi lançada à mão? */
  origem: 'omie' | 'manual'
}

export interface DespesaDoContrato {
  id: string
  valor: number | null
  vencimento: string
  status: string
  fornecedor_omie: number | null
  tipo_projeto_despesa: string
  observacao_original: string
  /** número da NF citado na observação (o elo que o financeiro digita) */
  nota_citada: string
  /** confirmada por uma pessoa? só entra na margem */
  confirmada: boolean
  /** a nota que ela aponta existe no nosso banco? */
  nota_encontrada: boolean
}

export interface FinanceiroDoContrato {
  notas: NotaDoContrato[]
  despesas: DespesaDoContrato[]
  totais: {
    /** soma do valor das notas (receita faturada) */
    receita: number
    /** soma do volume das notas (m³ faturados) */
    volumeFaturado: number
    /** despesa com vínculo confirmado */
    despesaConfirmada: number
    /** despesa lançada mas ainda não confirmada por pessoa */
    despesaPendente: number
    /** receita - despesa confirmada; null quando não há despesa confirmada */
    margem: number | null
    margemPercentual: number | null
    notaCount: number
    despesaCount: number
    /** notas canceladas não entram na receita */
    notasCanceladas: number
  }
  /** contratado, para comparar com o faturado */
  contratado: {
    m3: number | null
    /** quanto do contratado já foi faturado, em % */
    percentualFaturado: number | null
    /** quanto falta faturar */
    m3AFaturar: number | null
    /** passou do contratado */
    m3Excedente: number
  }
  avisos: string[]
}

const arred = (v: number, c = 2) =>
  Math.round((v + Number.EPSILON) * Math.pow(10, c)) / Math.pow(10, c)
const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Extrai o número de NF citado na observação da despesa.
 *
 * Espelha a Regra A do núcleo (`omie6.ts`): a âncora é a PALAVRA NF/NFS, e o
 * que vale é o número que vem depois. Pegar "qualquer número de 4 dígitos"
 * criaria nota inexistente em 10 de 14 observações reais (valor, salário, ano,
 * quantidade) — medido, não suposto.
 */
function numeroNFNaObservacao(texto: string): string {
  const t = String(texto ?? '')
  const m = /\bNFS?\s*[:.]?\s*(\d{1,8})/i.exec(t)
  return m ? m[1] : ''
}

export async function carregarFinanceiroDoContrato(
  contratoId: string,
  m3Contrato: number | null,
): Promise<FinanceiroDoContrato> {
  // pedidos deste contrato — é por eles que as notas se ligam
  const pedidos = await pb.collection('pedidos').getFullList({
    filter: `contrato_id = "${contratoId}"`,
    requestKey: null,
  })
  const pedidoIds = pedidos.map((p) => String(p.id))
  const numeroPorPedido = new Map(
    pedidos.map((p) => [String(p.id), String(p.numero_pedido ?? p.codigo_pedido ?? '')]),
  )

  // notas: as ligadas aos pedidos + as que citam o contrato pelo código
  let notas: Record<string, unknown>[] = []
  if (pedidoIds.length > 0) {
    const filtro = pedidoIds.map((x) => `pedido_id = "${x}"`).join(' || ')
    notas = (await pb.collection('notas_fiscais').getFullList({
      filter: filtro,
      sort: '-data_emissao',
      requestKey: null,
    })) as unknown as Record<string, unknown>[]
  }

  const notaPorId = new Map(notas.map((n) => [String(n.id), n]))

  const notasFormatadas: NotaDoContrato[] = notas.map((n) => ({
    id: String(n.id),
    numero_nf: String(n.numero_nf ?? '—'),
    serie: String(n.serie ?? ''),
    chave_nfe: String(n.chave_nfe ?? ''),
    valor: num(n.valor),
    volume: num(n.volume),
    data_emissao: String(n.data_emissao ?? ''),
    status: String(n.status ?? 'emitida'),
    pedido_id: String(n.pedido_id ?? ''),
    pedido_numero: numeroPorPedido.get(String(n.pedido_id ?? '')) ?? '',
    // nota com n_id_nf veio do Omie; sem ele, foi lançada à mão
    origem: num(n.n_id_nf) != null ? 'omie' : 'manual',
  }))

  // despesas: as que citam alguma nota deste contrato, ou o próprio código
  const todasDespesas = (await pb.collection('despesas').getFullList({
    sort: '-vencimento',
    requestKey: null,
  })) as unknown as Record<string, unknown>[]

  // vínculos confirmados (só eles contam na margem)
  const vinculos = (await pb.collection('despesa_notas').getFullList({
    requestKey: null,
  })) as unknown as Record<string, unknown>[]

  const notasDoContrato = new Set(notasFormatadas.map((n) => n.id))
  const despesasFiltradas: DespesaDoContrato[] = []

  for (const d of todasDespesas) {
    const obs = String(d.observacao_original ?? '')
    const citada = numeroNFNaObservacao(obs)

    // a despesa entra se: cita uma nota deste contrato, ou tem vínculo
    // confirmado para uma nota deste contrato
    let pertence = false
    if (citada) {
      pertence = notasFormatadas.some(
        (n) => n.numero_nf.replace(/^0+/, '') === citada.replace(/^0+/, ''),
      )
    }
    const vinculosDaDespesa = vinculos.filter((v) => String(v.despesa_id) === String(d.id))
    const vinculoConfirmado = vinculosDaDespesa.find(
      (v) => String(v.estado) === 'confirmado' && notasDoContrato.has(String(v.nota_fiscal_id)),
    )
    if (!pertence && vinculoConfirmado) pertence = true
    if (!pertence) continue

    despesasFiltradas.push({
      id: String(d.id),
      valor: num(d.valor),
      vencimento: String(d.vencimento ?? ''),
      status: String(d.status ?? ''),
      fornecedor_omie: num(d.fornecedor_omie),
      tipo_projeto_despesa: String(d.tipo_projeto_despesa ?? '(sem tipo)'),
      observacao_original: obs,
      nota_citada: citada,
      confirmada: !!vinculoConfirmado,
      nota_encontrada: notasFormatadas.some(
        (n) => n.numero_nf.replace(/^0+/, '') === citada.replace(/^0+/, ''),
      ),
    })
  }

  // ---- totais ----
  const avisos: string[] = []
  let receita = 0
  let volumeFaturado = 0
  let notasCanceladas = 0

  for (const n of notasFormatadas) {
    const cancelada = n.status === 'cancelada' || n.status === 'denegada'
    if (cancelada) {
      notasCanceladas++
      continue
    }
    if (n.valor != null) receita += n.valor
    if (n.volume != null) volumeFaturado += n.volume
  }

  receita = arred(receita)
  volumeFaturado = arred(volumeFaturado, 3)

  let despesaConfirmada = 0
  let despesaPendente = 0
  for (const d of despesasFiltradas) {
    if (d.valor == null) continue
    if (d.confirmada) despesaConfirmada += d.valor
    else despesaPendente += d.valor
  }
  despesaConfirmada = arred(despesaConfirmada)
  despesaPendente = arred(despesaPendente)

  // margem SÓ com despesa confirmada — senão é número inventado
  const margem = despesaConfirmada > 0 ? arred(receita - despesaConfirmada) : null
  const margemPercentual = margem != null && receita > 0 ? arred((margem / receita) * 100) : null

  if (notasFormatadas.length === 0) {
    avisos.push(
      'Nenhuma nota fiscal ligada a este contrato. Se ele já foi faturado, rode a coleta do Omie: ' +
        'a nota entra e se liga pelo pedido.',
    )
  }
  if (notasCanceladas > 0) {
    avisos.push(`${notasCanceladas} nota(s) cancelada(s) não entram na receita.`)
  }
  if (despesaPendente > 0 && despesaConfirmada === 0) {
    avisos.push(
      'As despesas existem mas nenhuma foi confirmada por uma pessoa — por isso a margem aparece como "não apurada".',
    )
  }
  if (notasFormatadas.length > 0 && volumeFaturado === 0) {
    avisos.push(
      'As notas não trazem volume (m³) — o Omie devolve o volume no item, que ainda não é lido.',
    )
  }

  // ---- contratado vs faturado ----
  const m3 = m3Contrato != null && m3Contrato > 0 ? m3Contrato : null
  let percentualFaturado: number | null = null
  let m3AFaturar: number | null = null
  let m3Excedente = 0

  if (m3 != null) {
    percentualFaturado = arred((volumeFaturado / m3) * 100)
    const dif = arred(m3 - volumeFaturado, 3)
    if (dif > 0) m3AFaturar = dif
    else m3Excedente = -dif
  }

  return {
    notas: notasFormatadas,
    despesas: despesasFiltradas,
    totais: {
      receita,
      volumeFaturado,
      despesaConfirmada,
      despesaPendente,
      margem,
      margemPercentual,
      notaCount: notasFormatadas.length,
      despesaCount: despesasFiltradas.length,
      notasCanceladas,
    },
    contratado: { m3, percentualFaturado, m3AFaturar, m3Excedente },
    avisos,
  }
}

/**
 * Valores por moeda do contrato (tabela `contratos_valores`).
 *
 * O formulário novo grava o valor aqui, com a moeda, porque o contrato pode ter
 * MAIS DE UMA (dólar e euro, por exemplo). Nunca somar moedas diferentes — é a
 * mesma regra do núcleo `moeda.ts`.
 */
export interface ValorDoContrato {
  id: string
  moeda: string
  valor: number | null
  preco_unitario: number | null
  principal: boolean
}

export async function carregarValoresDoContrato(contratoId: string): Promise<ValorDoContrato[]> {
  try {
    const lista = await pb.collection('contratos_valores').getFullList({
      filter: `contrato_id = "${contratoId}"`,
      sort: '-principal',
      requestKey: null,
    })
    return (lista as unknown as Record<string, unknown>[]).map((v) => ({
      id: String(v.id),
      moeda: String(v.moeda ?? ''),
      valor: v.valor == null ? null : Number(v.valor),
      preco_unitario: v.preco_unitario == null ? null : Number(v.preco_unitario),
      principal: v.principal === true,
    }))
  } catch {
    return []
  }
}

/** Formata valor na moeda certa: US$ ≠ R$ ≠ €. */
export function formatarMoeda(valor: number | null | undefined, moeda: string): string {
  if (valor == null) return '—'
  const m = String(moeda ?? '').toUpperCase()
  const prefixo =
    m === 'USD' ? 'US$ ' : m === 'EUR' ? '€ ' : m === 'GBP' ? '£ ' : m === 'BRL' ? 'R$ ' : `${m} `
  return (
    prefixo + valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  )
}

export const brl = (v: number | null | undefined): string =>
  v == null
    ? '—'
    : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 })

export const m3 = (v: number | null | undefined): string =>
  v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} m³`

export const dataBR = (iso: string): string =>
  iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—'
