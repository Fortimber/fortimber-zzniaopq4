// F1-T05 — serviço de contratos (SPEC-F1-03): única porta de acesso aos dados.
// Componentes nunca chamam o SDK diretamente (padrão do projeto).
// NOTAS:
//  - Back-relation expand não é usada — itens/eventos são buscados por filtro
//    direto (contrato_id/item_id), caminho suportado pelo PB v0.36 aqui.
//  - PB serializa número nulo como 0 no REST: a ausência real é detectada pelo
//    saldo_estado/saldo_motivo do item (SPEC §5 — ausência nunca vira zero).
import pb from '@/lib/pocketbase/client'

/** Um filho de desdobramento, como a tela mostra na linha expandida. */
export interface ContratoFilho {
  id: string
  codigo: string
  medida: string
  m3: number | null
  status_codigo: number | null
  numero_nf: string
  m3_nf: number | null
  valor_nf: number | null
  cancelado: boolean
}

/** Saldo a desdobrar de uma mãe — o controle que a planilha fazia na mão. */
export interface SaldoDesdobrar {
  m3_mae: number
  m3_desdobrado: number
  m3_restante: number
  percentual: number
  excedeu: boolean
  qtd_filhos: number
}

export interface ContratoLista {
  id: string
  codigo: string
  cliente: string
  mercado: string
  estado_registro: string
  prazo_fim: string
  numero_contrato: string
  sistema_origem: string
  produto: string
  especie: string
  quantidade_vigente: number | null
  unidade: string | null
  saldo_estado: string
  saldo_valor: number | null
  saldo_motivo: string
  entregue: number | null
  produzido: number | null
  /** F2-T02: total de entrega por fonte ({fonte: qtd}) */
  fontes_resumo?: Record<string, number>
  /** F2-T02: as fontes discordam? então o saldo não foi calculado */
  divergencia_fontes?: boolean
  atualizado_em: string
}

export interface ContratoDetalhe extends ContratoLista {
  eventos: EventoContrato[]
  carregamento: { fonte: string; arquivo_lote: string; carregado_em: string } | null
}

export interface EventoContrato {
  id: string
  evento_tipo: string
  quantidade: number | null
  unidade: string | null
  data_evento: string
  fonte: string
  registro_origem: string
  carregado_em: string
}

export interface FiltrosContratos {
  busca?: string
  mercado?: string
  estado?: string
  produto?: string
  incluirInativos?: boolean
  page?: number
  perPage?: number
}

const TIPOS_ENTREGA = ['expedicao', 'entrega_confirmada', 'devolucao']

/** Ausência real de quantidade: PB devolve 0 para nulo — o motivo do saldo é a fonte da verdade. */
function quantidadeAusente(it: Record<string, unknown>): boolean {
  return (
    String(it?.saldo_estado ?? '') === 'nao_calculavel' &&
    String(it?.saldo_motivo ?? '').includes('ausente')
  )
}

/** Agrega eventos por unidade — nunca soma unidades distintas; nulo nunca vira zero. */
function agregarEventos(
  eventos: { evento_tipo: string; quantidade: number | null; unidade: string | null }[],
  unidadeItem: string | null,
): { entregue: number | null; produzido: number | null } {
  let entregue: number | null = null
  let produzido: number | null = null
  if (unidadeItem) {
    const entrega = eventos.filter((ev) => TIPOS_ENTREGA.includes(ev.evento_tipo))
    const prod = eventos.filter((ev) => ev.evento_tipo === 'producao')
    if (
      entrega.length > 0 &&
      entrega.every((ev) => ev.unidade === unidadeItem && ev.quantidade !== null)
    ) {
      entregue = entrega.reduce((s, ev) => s + (ev.quantidade as number), 0)
    }
    if (
      prod.length > 0 &&
      prod.every((ev) => ev.unidade === unidadeItem && ev.quantidade !== null)
    ) {
      produzido = prod.reduce((s, ev) => s + (ev.quantidade as number), 0)
    }
  }
  return { entregue, produzido }
}

interface ContratoRaw {
  id: string
  codigo: string
  cliente: string
  mercado: string
  estado_registro: string
  prazo_fim: string
  numero_contrato: string
  sistema_origem: string
  updated: string
  // ---- campos do contrato que o FORMULÁRIO NOVO grava direto ----
  //
  // O cadastro em /contratos/novo grava volume, espécie e produto no próprio
  // contrato, e o valor em `contratos_valores`. As telas liam só de
  // `contratos_itens`, que fica vazia para quem cadastra pelo formulário —
  // e o contrato aparecia com "não informado" em tudo, mesmo tendo 28 m³ e
  // espécie preenchidos.
  //
  // Unificação (04/11/2026): o ITEM é a fonte quando existe (é ele que carrega
  // saldo e eventos); o CONTRATO é a fonte quando não existe. Assim os dois
  // caminhos de cadastro funcionam sem duplicar o dado.
  m3_contrato?: number | string | null
  especie?: string | null
  produto?: string | null
  valor_total?: number | string | null
  moeda?: string | null
  preco_unitario?: number | string | null
  quantidade_vigente?: number | string | null
  unidade?: string | null
}

async function itemDoContrato(contratoId: string): Promise<Record<string, unknown> | undefined> {
  const res = await pb.collection('contratos_itens').getList(1, 1, {
    filter: pb.filter('contrato_id = {:c}', { c: contratoId }),
  })
  return res.items[0] as unknown as Record<string, unknown> | undefined
}

async function eventosDoItem(
  itemId: string,
  sort = '-data_evento',
): Promise<Record<string, unknown>[]> {
  const res = await pb.collection('contratos_eventos').getFullList({
    filter: pb.filter('item_id = {:i}', { i: itemId }),
    sort,
  })
  return res as unknown as Record<string, unknown>[]
}

function montarLista(
  c: ContratoRaw,
  it: Record<string, unknown> | undefined,
  evs: Record<string, unknown>[],
): ContratoLista {
  const unidade = (it?.unidade as string | null) ?? null
  const { entregue, produzido } = agregarEventos(
    evs.map((ev) => ({
      evento_tipo: String(ev.evento_tipo),
      quantidade: (ev.quantidade as number | null) ?? null,
      unidade: (ev.unidade as string | null) ?? null,
    })),
    unidade,
  )
  // ---- fallback para o contrato quando não há item ----
  //
  // Um contrato cadastrado pelo formulário novo NÃO tem `contratos_itens`. Ler
  // só de lá fazia a lista mostrar "não informado" em produto, espécie e volume
  // — e o saldo virar "Não calculável" — mesmo com tudo preenchido no contrato.
  const semItem = !it

  const m3DoContrato = c.m3_contrato == null || c.m3_contrato === '' ? null : Number(c.m3_contrato)
  const unidadeDoContrato = String(c.unidade ?? '').trim() || 'm3'

  const qtdBruta = semItem
    ? Number.isFinite(m3DoContrato as number)
      ? (m3DoContrato as number)
      : null
    : ((it?.quantidade_vigente as number | null) ?? null)

  // F2-T02: o resumo por fonte vive no ITEM (é ele que carrega o saldo).
  // A lista de contratos expõe os dois campos para o detalhe desenhar o bloco
  // "Entregue por fonte" sem uma consulta extra.
  let fontesResumo: Record<string, number> = {}
  try {
    const bruto = it?.fontes_resumo
    if (typeof bruto === 'string' && bruto.trim()) fontesResumo = JSON.parse(bruto)
    else if (bruto && typeof bruto === 'object') fontesResumo = bruto as Record<string, number>
  } catch {
    fontesResumo = {}
  }
  const divergenciaFontes = it?.divergencia_fontes === true

  const temQuantidade = semItem ? qtdBruta != null && qtdBruta > 0 : !quantidadeAusente(it!)

  // Sem item não há eventos, logo o saldo é o próprio volume contratado — mas
  // isso é "sem entregas", não "calculado". Dizer "calculado: 28" faria alguém
  // achar que 28 é o que sobra, quando 28 é o que foi contratado.
  let saldoEstado: string
  let saldoValor: number | null
  let saldoMotivo: string
  if (semItem) {
    if (qtdBruta == null) {
      saldoEstado = 'nao_calculavel'
      saldoValor = null
      saldoMotivo = 'volume do contrato não informado'
    } else {
      saldoEstado = 'sem_eventos'
      saldoValor = null
      saldoMotivo = 'nenhuma entrega registrada — o saldo é o volume contratado'
    }
  } else {
    saldoEstado = String(it?.saldo_estado ?? 'nao_calculavel')
    saldoValor = (it?.saldo_valor as number | null) ?? null
    saldoMotivo = String(it?.saldo_motivo ?? '')
  }

  return {
    id: c.id,
    codigo: c.codigo,
    cliente: c.cliente,
    mercado: c.mercado,
    estado_registro: c.estado_registro,
    prazo_fim: c.prazo_fim ?? '',
    numero_contrato: c.numero_contrato ?? c.codigo ?? '',
    sistema_origem: c.sistema_origem ?? '',
    produto: String(it?.produto ?? c.produto ?? ''),
    especie: String(it?.especie ?? c.especie ?? ''),
    quantidade_vigente: temQuantidade ? qtdBruta : null,
    unidade: unidade || (semItem ? unidadeDoContrato : null),
    saldo_estado: saldoEstado,
    saldo_valor: saldoValor,
    saldo_motivo: saldoMotivo,
    entregue,
    produzido,
    atualizado_em: c.updated ?? '',
    fontes_resumo: fontesResumo,
    divergencia_fontes: divergenciaFontes,
  }
}

export async function listarContratos(
  f: FiltrosContratos = {},
): Promise<{ items: ContratoLista[]; totalItems: number; totalPages: number }> {
  const filters: string[] = []
  const bind: Record<string, string> = {}
  if (f.busca) {
    const esc = f.busca.replace(/["'\\]/g, '')
    filters.push('(codigo ~ {:b} || cliente ~ {:b} || numero_contrato ~ {:b})')
    bind.b = esc
  }
  if (f.mercado) {
    filters.push('mercado = {:mercado}')
    bind.mercado = f.mercado
  }
  if (f.estado) {
    filters.push('estado_registro = {:estado}')
    bind.estado = f.estado
  }
  const filter = filters.join(' && ')

  const res = await pb.collection('contratos').getList(f.page ?? 1, f.perPage ?? 20, {
    sort: 'prazo_fim,codigo',
    ...(filter ? { filter: pb.filter(filter, bind) } : {}),
  })

  const items: ContratoLista[] = []
  for (const raw of res.items as unknown as ContratoRaw[]) {
    const it = await itemDoContrato(raw.id)
    const evs = it ? await eventosDoItem(String(it.id)) : []
    items.push(montarLista(raw, it, evs))
  }

  let filtrados = items
  if (f.produto)
    filtrados = filtrados.filter((x) => x.produto.toLowerCase().includes(f.produto!.toLowerCase()))
  if (!f.incluirInativos)
    filtrados = filtrados.filter(
      (x) => x.estado_registro === 'vigente' || x.estado_registro === 'suspenso',
    )
  return { items: filtrados, totalItems: res.totalItems, totalPages: res.totalPages }
}

/**
 * Carrega a hierarquia mãe → filhos de uma mãe, com o saldo a desdobrar.
 *
 * O saldo segue a REGRA DA PLANILHA REAL: filho cancelado NÃO consome volume —
 * ele devolve os m³ ao saldo. Contar cancelado como desdobrado travaria a mãe
 * com volume fantasma (foi o que a planilha mostrou no RC-723).
 */
export async function carregarFilhos(contratoMaeId: string): Promise<{
  filhos: ContratoFilho[]
  saldo: SaldoDesdobrar
}> {
  const res = await pb.collection('contratos').getFullList({
    filter: pb.filter('contrato_mae_id = {:m}', { m: contratoMaeId }),
    sort: 'codigo',
  })
  const lista = res as unknown as Record<string, unknown>[]

  const mae = (await pb.collection('contratos').getOne(contratoMaeId)) as unknown as Record<
    string,
    unknown
  >
  const m3Mae = Number(mae?.m3_contrato ?? 0) || 0

  const filhos: ContratoFilho[] = lista.map((f) => ({
    id: String(f.id),
    codigo: String(f.codigo ?? ''),
    medida: String(f.medida ?? ''),
    m3: (f.m3_contrato as number | null) ?? null,
    status_codigo: (f.status_codigo as number | null) ?? null,
    numero_nf: String(f.numero_nf ?? ''),
    m3_nf: (f.m3_nf as number | null) ?? null,
    valor_nf: (f.valor_nf as number | null) ?? null,
    cancelado: String(f.estado_registro ?? '') === 'cancelado',
  }))

  let desdobrado = 0
  let ativos = 0
  for (const f of filhos) {
    if (f.cancelado) continue
    ativos++
    desdobrado += f.m3 ?? 0
  }
  desdobrado = Math.round(desdobrado * 1000) / 1000
  const restante = Math.round((m3Mae - desdobrado) * 1000) / 1000
  const tolerancia = Math.max(1, m3Mae * 0.02)

  return {
    filhos,
    saldo: {
      m3_mae: m3Mae,
      m3_desdobrado: desdobrado,
      m3_restante: restante,
      percentual: m3Mae > 0 ? Math.round((desdobrado / m3Mae) * 1000) / 10 : 0,
      excedeu: restante < -tolerancia,
      qtd_filhos: ativos,
    },
  }
}

/** Uma linha de valor do contrato, em uma moeda. */
export interface ValorContrato {
  id?: string
  moeda: 'USD' | 'EUR' | 'BRL' | 'GBP' | 'CNY' | 'JPY'
  valor: number
  preco_unitario?: number | null
  principal?: boolean
  taxa_para_brl?: number | null
  observacao?: string
}

/** Carrega os valores por moeda de um contrato. */
export async function carregarValores(contratoId: string): Promise<ValorContrato[]> {
  const res = await pb.collection('contratos_valores').getFullList({
    filter: pb.filter('contrato_id = {:c}', { c: contratoId }),
    sort: 'moeda',
  })
  return (res as unknown as Record<string, unknown>[]).map((v) => ({
    id: String(v.id),
    moeda: String(v.moeda) as ValorContrato['moeda'],
    valor: Number(v.valor) || 0,
    preco_unitario: (v.preco_unitario as number | null) ?? null,
    principal: Boolean(v.principal),
    taxa_para_brl: (v.taxa_para_brl as number | null) ?? null,
    observacao: String(v.observacao ?? ''),
  }))
}

/**
 * Salva os valores do contrato.
 *
 * Estratégia: apaga as linhas que sumiram e faz upsert das que existem. Isso
 * mantém a unicidade `(contrato, moeda)` sem precisar que a tela saiba quais
 * linhas são novas.
 */
export async function salvarValores(contratoId: string, valores: ValorContrato[]): Promise<void> {
  const atuais = await pb.collection('contratos_valores').getFullList({
    filter: pb.filter('contrato_id = {:c}', { c: contratoId }),
  })
  const existentes = atuais as unknown as Record<string, unknown>[]
  const moedasNaTela = new Set(valores.map((v) => v.moeda))

  // remove as que saíram
  for (const e of existentes) {
    if (!moedasNaTela.has(String(e.moeda) as ValorContrato['moeda'])) {
      try {
        await pb.collection('contratos_valores').delete(String(e.id))
      } catch {
        /* já removida */
      }
    }
  }

  // upsert das que ficaram
  for (const v of valores) {
    const achado = existentes.find((e) => String(e.moeda) === v.moeda)
    const dados = {
      contrato_id: contratoId,
      moeda: v.moeda,
      valor: v.valor,
      preco_unitario: v.preco_unitario ?? null,
      principal: !!v.principal,
      taxa_para_brl: v.taxa_para_brl ?? null,
      observacao: v.observacao ?? '',
    }
    if (achado) {
      await pb.collection('contratos_valores').update(String(achado.id), dados)
    } else {
      await pb.collection('contratos_valores').create(dados)
    }
  }
}

/** Dados de produção/CoC de um contrato filho. */
export interface DadosProducaoContrato {
  rom: string
  volume_rom: number | null
  data_rom: string
  coc: string
  data_coc_despachante: string
  coc_aprovada: boolean | null
  autef: string
  etapa_producao: string
  m3_contrato: number | null
  numero_nf: string
  tipo_contrato: string
}

export async function carregarProducao(contratoId: string): Promise<DadosProducaoContrato> {
  const c = (await pb.collection('contratos').getOne(contratoId)) as unknown as Record<
    string,
    unknown
  >
  return {
    rom: String(c.rom ?? ''),
    volume_rom: (c.volume_rom as number | null) ?? null,
    data_rom: String(c.data_rom ?? ''),
    coc: String(c.coc ?? ''),
    data_coc_despachante: String(c.data_coc_despachante ?? ''),
    coc_aprovada: (c.coc_aprovada as boolean | null) ?? null,
    autef: String(c.autef ?? ''),
    etapa_producao: String(c.etapa_producao ?? ''),
    m3_contrato: (c.m3_contrato as number | null) ?? null,
    numero_nf: String(c.numero_nf ?? ''),
    tipo_contrato: String(c.tipo_contrato ?? ''),
  }
}

/**
 * Deriva a etapa do trecho produção→CoC→faturamento.
 * Espelha `lerEtapaProducao` do núcleo (producao.ts) — a regra é pequena e
 * precisa valer na tela também, para o botão certo aparecer.
 */
export function derivarEtapaProducao(d: {
  rom?: string
  coc?: string
  coc_aprovada?: boolean | null
  numero_nf?: string
}): 'aguardando_producao' | 'rom_recebido' | 'coc_em_elaboracao' | 'coc_aprovada' | 'faturado' {
  if (String(d.numero_nf ?? '').trim()) return 'faturado'
  if (d.coc_aprovada === true) return 'coc_aprovada'
  if (String(d.coc ?? '').trim()) return 'coc_em_elaboracao'
  if (String(d.rom ?? '').trim()) return 'rom_recebido'
  return 'aguardando_producao'
}

/** Grava o ROM (a volta do SysApp). */
export async function registrarROM(
  contratoId: string,
  dados: { rom: string; volumeRom: number; dataRom: string },
): Promise<void> {
  if (!dados.rom.trim()) throw new Error('Informe o número do ROM.')
  if (!(dados.volumeRom > 0)) throw new Error('Informe o volume produzido (m³).')
  if (!dados.dataRom) throw new Error('Informe a data de recebimento do ROM.')

  const c = (await pb.collection('contratos').getOne(contratoId)) as unknown as Record<
    string,
    unknown
  >
  const m3 = Number(c.m3_contrato) || 0
  const tolerancia = Math.max(1, m3 * 0.02)
  if (m3 > 0 && dados.volumeRom > m3 + tolerancia) {
    throw new Error(
      `O ROM informa ${dados.volumeRom} m³, acima dos ${m3} m³ deste contrato filho. ` +
        'Ou o ROM é de outro contrato, ou o desdobramento está errado.',
    )
  }

  await pb.collection('contratos').update(contratoId, {
    rom: dados.rom.trim(),
    volume_rom: dados.volumeRom,
    data_rom: `${dados.dataRom} 00:00:00.000Z`,
    etapa_producao: 'rom_recebido',
    status_codigo: 5,
    setor_atual: 'COC',
  })
}

/** Grava a CoC (cadeia de custódia). */
export async function registrarCoC(
  contratoId: string,
  dados: { coc: string; dataDespachante: string; autef: string; aprovada: boolean },
): Promise<void> {
  if (!dados.coc.trim()) throw new Error('Informe o número da CoC.')

  const c = (await pb.collection('contratos').getOne(contratoId)) as unknown as Record<
    string,
    unknown
  >
  if (!String(c.rom ?? '').trim()) {
    throw new Error('Registre o ROM antes da CoC — a cadeia de custódia é da produção.')
  }

  const etapa = dados.aprovada ? 'coc_aprovada' : 'coc_em_elaboracao'
  await pb.collection('contratos').update(contratoId, {
    coc: dados.coc.trim(),
    data_coc_despachante: dados.dataDespachante ? `${dados.dataDespachante} 00:00:00.000Z` : null,
    autef: dados.autef.trim(),
    coc_aprovada: dados.aprovada,
    etapa_producao: etapa,
    status_codigo: dados.aprovada ? 11 : 5,
    setor_atual: dados.aprovada ? 'LPCO' : 'COC',
  })
}

/** Trilha de aprovação de um contrato. */
export interface TrilhaContrato {
  processo_etapa: string
  analisado_por: string
  analisado_em: string
  aprovado_por: string
  aprovado_em: string
  enviado_producao_em: string
  observacao_aprovacao: string
}

export async function carregarTrilha(contratoId: string): Promise<TrilhaContrato> {
  const c = (await pb.collection('contratos').getOne(contratoId)) as unknown as Record<
    string,
    unknown
  >
  return {
    processo_etapa: String(c.processo_etapa ?? ''),
    analisado_por: String(c.analisado_por ?? ''),
    analisado_em: String(c.analisado_em ?? ''),
    aprovado_por: String(c.aprovado_por ?? ''),
    aprovado_em: String(c.aprovado_em ?? ''),
    enviado_producao_em: String(c.enviado_producao_em ?? ''),
    observacao_aprovacao: String(c.observacao_aprovacao ?? ''),
  }
}

/** Move a etapa de aprovação, gravando quem e quando. */
export async function moverEtapa(
  contratoId: string,
  etapa: 'analisado' | 'aprovado' | 'enviado_producao',
  autor: string,
  observacao = '',
): Promise<void> {
  const agora = new Date().toISOString()
  const dados: Record<string, unknown> = { processo_etapa: etapa }

  if (etapa === 'analisado') {
    dados.analisado_por = autor
    dados.analisado_em = agora
    dados.aprovado_por = ''
    dados.aprovado_em = ''
    dados.enviado_producao_em = ''
  } else if (etapa === 'aprovado') {
    dados.aprovado_por = autor
    dados.aprovado_em = agora
  } else {
    dados.enviado_producao_em = agora
  }
  if (observacao) dados.observacao_aprovacao = observacao

  await pb.collection('contratos').update(contratoId, dados)
}

/** Reprova: volta para analisado com motivo registrado. */
export async function reprovarContrato(
  contratoId: string,
  autor: string,
  motivo: string,
): Promise<void> {
  if (!motivo || !motivo.trim()) throw new Error('A reprovação precisa de um motivo.')
  const agora = new Date().toISOString()
  await pb.collection('contratos').update(contratoId, {
    processo_etapa: 'analisado',
    analisado_por: autor,
    analisado_em: agora,
    aprovado_por: '',
    aprovado_em: '',
    enviado_producao_em: '',
    observacao_aprovacao: 'REPROVADO: ' + motivo.trim(),
  })
}

/** Atualiza os dados editáveis do contrato. */
export async function atualizarContrato(
  contratoId: string,
  dados: {
    m3_contrato?: number
    cliente?: string
    importador?: string
    especie?: string
    produto?: string
    local?: string
    representante?: string
    prazo_fim?: string
    observacao?: string
  },
): Promise<void> {
  const payload: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(dados)) {
    if (v === undefined) continue
    payload[k] = k === 'prazo_fim' && v ? `${v} 00:00:00.000Z` : v
  }
  if (Object.keys(payload).length === 0) return
  await pb.collection('contratos').update(contratoId, payload)
}

/** Gera o próximo código de contrato mãe, na sequência do ano. */
export async function sugerirCodigoContrato(prefixo = 'IK'): Promise<string> {
  const ano = String(new Date().getFullYear()).slice(2)
  const res = await pb.collection('contratos').getFullList({
    filter: pb.filter('codigo ~ {:p}', { p: `${prefixo}${ano}-` }),
  })
  let maior = 0
  for (const c of res as unknown as Record<string, unknown>[]) {
    const m = /-(\d+)$/.exec(String(c.codigo ?? ''))
    if (m) maior = Math.max(maior, Number(m[1]))
  }
  return `${prefixo}${ano}-${maior + 1}`
}

/** Cria um contrato MÃE a partir do formulário de cadastro. */
export async function criarContrato(entrada: {
  codigo: string
  cliente: string
  importador: string
  representante: string
  local: string
  especie: string
  produto: string
  mercado: string
  m3_contrato: number
  qtde_containers: number | null
  certificacao: string
  cites: string
  data_inicio: string
  prazo_fim: string
  observacao: string
  valores: ValorContrato[]
}): Promise<string> {
  const valoresValidos = entrada.valores.filter((v) => Number.isFinite(v.valor) && v.valor > 0)
  if (valoresValidos.length === 0) {
    throw new Error('Informe ao menos um valor em moeda.')
  }
  const principais = valoresValidos.filter((v) => v.principal)
  if (principais.length !== 1) {
    throw new Error('Marque exatamente uma moeda como principal.')
  }
  const repetidas = new Set<string>()
  for (const v of valoresValidos) {
    if (repetidas.has(v.moeda)) throw new Error(`A moeda ${v.moeda} aparece mais de uma vez.`)
    repetidas.add(v.moeda)
  }

  const principal = principais[0]
  const criado = await pb.collection('contratos').create({
    codigo: entrada.codigo.trim(),
    tipo_contrato: 'mae',
    sistema_origem: 'adapta',
    id_externo: entrada.codigo.trim(),
    revisao: 1,
    cliente: entrada.cliente,
    importador: entrada.importador,
    representante: entrada.representante,
    local: entrada.local,
    especie: entrada.especie,
    produto: entrada.produto,
    mercado: entrada.mercado,
    m3_contrato: entrada.m3_contrato,
    qtde_containers: entrada.qtde_containers,
    certificacao: entrada.certificacao,
    cites: entrada.cites,
    data_inicio: entrada.data_inicio || null,
    prazo_fim: entrada.prazo_fim || null,
    observacao: entrada.observacao,
    // a moeda principal fica no campo legado para relatórios antigos
    moeda: principal.moeda,
    preco_unitario: principal.preco_unitario ?? 0,
    estado_registro: 'vigente',
    status_codigo: 1,
    setor_atual: 'PRODUÇÃO',
    processo_etapa: 'cadastrado',
  })

  await salvarValores(String(criado.id), valoresValidos)
  return String(criado.id)
}

/** Cria um contrato filho com o código GERADO pelo sistema (governança). */
export async function criarFilho(entrada: {
  maeId: string
  codigoMae: string
  medida: string
  m3: number
  statusCodigo?: number
}): Promise<ContratoFilho> {
  const { filhos, saldo } = await carregarFilhos(entrada.maeId)

  // valida antes de gravar: estourar o saldo da mãe é erro de processo
  const m3Filho = Number(entrada.m3)
  if (!Number.isFinite(m3Filho) || m3Filho <= 0) {
    throw new Error('O filho precisa ter volume maior que zero.')
  }
  const tolerancia = Math.max(1, saldo.m3_mae * 0.02)
  if (saldo.m3_restante - m3Filho < -tolerancia) {
    throw new Error(
      `Passa do saldo a desdobrar: faltam ${saldo.m3_restante} m³ e você informou ${m3Filho} m³.`,
    )
  }

  const usado = filhos.map((f) => ({ codigo: f.codigo }))
  let maior = 0
  for (const f of usado) {
    const m = /C-(\d+)\s*$/.exec(f.codigo)
    if (m) maior = Math.max(maior, Number(m[1]))
  }
  const med = String(entrada.medida ?? '').trim()
  const codigo = med
    ? `${entrada.codigoMae} / ${med} C-${maior + 1}`
    : `${entrada.codigoMae} / C-${maior + 1}`

  const criado = await pb.collection('contratos').create({
    codigo,
    tipo_contrato: 'filho',
    contrato_mae_id: entrada.maeId,
    sistema_origem: 'adapta',
    id_externo: codigo,
    revisao: 1,
    cliente: '',
    mercado: 'internacional',
    estado_registro: 'vigente',
    m3_contrato: m3Filho,
    medida: med,
    status_codigo: entrada.statusCodigo ?? 1,
    setor_atual: 'PRODUÇÃO',
  })

  return {
    id: String(criado.id),
    codigo: String(criado.codigo),
    medida: med,
    m3: m3Filho,
    status_codigo: entrada.statusCodigo ?? 1,
    numero_nf: '',
    m3_nf: null,
    valor_nf: null,
    cancelado: false,
  }
}

export async function obterContrato(id: string): Promise<ContratoDetalhe | null> {
  let c: ContratoRaw
  try {
    c = (await pb.collection('contratos').getOne(id)) as unknown as ContratoRaw
  } catch {
    return null
  }
  const it = await itemDoContrato(id)
  const evs = it ? await eventosDoItem(String(it.id)) : []
  const base = montarLista(c, it, evs)
  const eventos: EventoContrato[] = evs.map((ev) => ({
    id: String(ev.id),
    evento_tipo: String(ev.evento_tipo),
    quantidade: (ev.quantidade as number | null) ?? null,
    unidade: (ev.unidade as string | null) ?? null,
    data_evento: String(ev.data_evento ?? ''),
    fonte: String(ev.fonte ?? ''),
    registro_origem: String(ev.registro_origem ?? ''),
    carregado_em: String(ev.updated ?? ''),
  }))
  const carregamentoId = it ? String(it.carregamento_id ?? '') : ''
  let carregamento: ContratoDetalhe['carregamento'] = null
  if (carregamentoId) {
    try {
      const car = (await pb
        .collection('proveniencia_carregamentos')
        .getOne(carregamentoId)) as unknown as Record<string, string>
      carregamento = {
        fonte: car.fonte,
        arquivo_lote: car.arquivo_lote,
        carregado_em: car.carregado_em,
      }
    } catch {
      /* proveniência opcional */
    }
  }
  return { ...base, eventos, carregamento }
}

/** Resumo do topo — só soma unidades compatíveis; nunca mistura; ausência nunca vira zero. */
export async function resumoContratos(): Promise<{
  ativos: number
  porUnidade: { unidade: string; contratado: number; entregue: number; saldo: number }[]
  incompletos: number
  divergentes: number
  totalRegistros: number
}> {
  const contratos = (await pb.collection('contratos').getFullList()) as unknown as ContratoRaw[]
  const itens = (await pb.collection('contratos_itens').getFullList()) as unknown as Record<
    string,
    unknown
  >[]
  const itemPorContrato = new Map<string, Record<string, unknown>>()
  for (const it of itens) {
    const cid = String(it.contrato_id ?? '')
    if (!itemPorContrato.has(cid)) itemPorContrato.set(cid, it)
  }

  const porUnidade = new Map<string, { contratado: number; entregue: number; saldo: number }>()
  let ativos = 0,
    incompletos = 0,
    divergentes = 0

  for (const c of contratos) {
    const it = itemPorContrato.get(c.id)
    if (!it) continue
    if (c.estado_registro === 'vigente' || c.estado_registro === 'suspenso') ativos++
    if (String(it.saldo_estado) === 'nao_calculavel') incompletos++
    if (String(it.saldo_estado) === 'em_divergencia') divergentes++
    const unidade = String(it.unidade ?? '')
    if (!unidade) continue
    const bucket = porUnidade.get(unidade) ?? { contratado: 0, entregue: 0, saldo: 0 }
    const qtd = quantidadeAusente(it) ? null : ((it.quantidade_vigente as number | null) ?? null)
    if (qtd !== null && qtd !== undefined) bucket.contratado += qtd
    if (String(it.saldo_estado) === 'calculado' && it.saldo_valor !== null)
      bucket.saldo += it.saldo_valor as number
    porUnidade.set(unidade, bucket)
  }

  // entregue por unidade: soma eventos dos itens com saldo calculado naquela unidade
  const eventos = (await pb.collection('contratos_eventos').getFullList()) as unknown as Record<
    string,
    unknown
  >[]
  const eventosPorItem = new Map<string, Record<string, unknown>[]>()
  for (const ev of eventos) {
    const iid = String(ev.item_id ?? '')
    if (!eventosPorItem.has(iid)) eventosPorItem.set(iid, [])
    eventosPorItem.get(iid)!.push(ev)
  }
  for (const it of itens) {
    if (String(it.saldo_estado) !== 'calculado') continue
    const unidade = String(it.unidade ?? '')
    const bucket = porUnidade.get(unidade)
    if (!bucket) continue
    const evs = eventosPorItem.get(String(it.id)) ?? []
    bucket.entregue += evs
      .filter((ev) => TIPOS_ENTREGA.includes(String(ev.evento_tipo)) && ev.quantidade !== null)
      .reduce((s, ev) => s + (ev.quantidade as number), 0)
  }

  return {
    ativos,
    porUnidade: [...porUnidade.entries()].map(([unidade, v]) => ({ unidade, ...v })),
    incompletos,
    divergentes,
    totalRegistros: contratos.length,
  }
}
