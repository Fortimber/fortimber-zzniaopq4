import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import pb from '@/lib/pocketbase/client'
import {
  obterContrato,
  carregarTrilha,
  moverEtapa,
  reprovarContrato,
  atualizarContrato,
  carregarFilhos,
  type ContratoDetalhe,
  type TrilhaContrato,
  type SaldoDesdobrar,
  carregarProducao,
  derivarEtapaProducao,
  registrarROM,
  registrarCoC,
  type DadosProducaoContrato,
} from '@/services/contratos'
import {
  carregarFinanceiroDoContrato,
  carregarValoresDoContrato,
  type FinanceiroDoContrato,
  type ValorDoContrato,
} from '@/services/financeiroContrato'
import PainelFinanceiro from '@/components/contrato/PainelFinanceiro'
import { Input } from '@/components/ui/input'
import { Check, Pencil, X } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Loader2 } from 'lucide-react'

// F1-T05 — detalhe do contrato (SPEC-F1-03 §4): quantidades lado a lado,
// timeline de eventos, proveniência e qualidade do dado visível.

const ROTULO_SALDO: Record<string, string> = {
  calculado: 'Calculado',
  nao_calculavel: 'Não calculável',
  em_divergencia: 'Em divergência',
  sem_eventos: 'Sem entregas',
  cancelado: 'Cancelado',
}

const ROTULO_EVENTO: Record<string, string> = {
  expedicao: 'Expedição',
  entrega_confirmada: 'Entrega confirmada',
  producao: 'Produção',
  devolucao: 'Devolução',
}

function fmtNum(v: number | null): string {
  if (v === null || v === undefined) return '—'
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}

function fmtData(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR')
}

function fmtDataHora(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR')
}

const QtdBox: React.FC<{
  rotulo: string
  valor: number | null
  unidade: string | null
  nota?: string
  alerta?: boolean
}> = ({ rotulo, valor, unidade, nota, alerta }) => (
  <Card className={alerta ? 'border-amber-300' : ''}>
    <CardContent className="pt-4">
      <p className="text-xs text-[#617169]">{rotulo}</p>
      <p className="text-xl font-bold text-[#1A2E28]">
        {valor !== null ? (
          `${fmtNum(valor)} ${unidade ?? ''}`
        ) : (
          <span className="text-base font-normal text-[#617169]">não disponível</span>
        )}
      </p>
      {nota && <p className="text-xs text-[#617169] mt-1">{nota}</p>}
    </CardContent>
  </Card>
)

export const ContratoDetalhePage: React.FC = () => {
  const { id } = useParams<{ id: string }>()
  const [c, setC] = useState<ContratoDetalhe | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  // ---- aprovação ----
  const [trilha, setTrilha] = useState<TrilhaContrato | null>(null)
  const [motivoReprovacao, setMotivoReprovacao] = useState('')
  const [mostrarReprovar, setMostrarReprovar] = useState(false)
  const [agindo, setAtingindo] = useState(false)
  const [aviso, setAviso] = useState('')

  // ---- edição ----
  const [editando, setEditando] = useState(false)
  const [eVolume, setEVolume] = useState('')
  const [eCliente, setECliente] = useState('')
  const [eEspecie, setEEspecie] = useState('')
  const [eObservacao, setEObservacao] = useState('')
  const [saldo, setSaldo] = useState<SaldoDesdobrar | null>(null)
  const [problemasEdicao, setProblemasEdicao] = useState<string[]>([])
  const [avisosEdicao, setAvisosEdicao] = useState<string[]>([])

  // ---- produção / ROM / CoC ----
  const [producao, setProducao] = useState<DadosProducaoContrato | null>(null)
  // financeiro: notas do Omie, despesas e margem (F2)
  const [financeiro, setFinanceiro] = useState<FinanceiroDoContrato | null>(null)
  // valores por moeda, da tabela contratos_valores (o formulário grava aqui)
  const [valoresContrato, setValoresContrato] = useState<ValorDoContrato[]>([])
  const [rom, setRom] = useState('')
  const [volRom, setVolRom] = useState('')
  const [dataRom, setDataRom] = useState('')
  const [coc, setCoc] = useState('')
  const [autef, setAutef] = useState('')
  const [dataCoc, setDataCoc] = useState('')
  const [cocAprovada, setCocAprovada] = useState(false)

  const etapaProd = producao ? derivarEtapaProducao(producao) : 'aguardando_producao'

  const salvarROM = async () => {
    if (!id) return
    setAtingindo(true)
    setErro('')
    try {
      await registrarROM(id, {
        rom,
        volumeRom: Number(String(volRom).replace(',', '.')),
        dataRom,
      })
      setAviso('ROM registrado.')
      await carregarProducaoAgora()
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setAtingindo(false)
    }
  }

  const salvarCoC = async () => {
    if (!id) return
    setAtingindo(true)
    setErro('')
    try {
      await registrarCoC(id, {
        coc,
        dataDespachante: dataCoc,
        autef,
        aprovada: cocAprovada,
      })
      setAviso('CoC registrada.')
      await carregarProducaoAgora()
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setAtingindo(false)
    }
  }

  const carregarProducaoAgora = async () => {
    if (!id) return
    try {
      const p = await carregarProducao(id)
      setProducao(p)
      setRom(p.rom)
      setVolRom(p.volume_rom != null ? String(p.volume_rom) : '')
      setDataRom(p.data_rom ? p.data_rom.slice(0, 10) : '')
      setCoc(p.coc)
      setAutef(p.autef)
      setDataCoc(p.data_coc_despachante ? p.data_coc_despachante.slice(0, 10) : '')
      setCocAprovada(p.coc_aprovada === true)
    } catch {
      /* opcional */
    }
  }

  const eu = () => String(pb.authStore.record?.email || pb.authStore.record?.name || 'operador')
  const meuPapel = () => String(pb.authStore.record?.role || '')

  const carregarTudo = async () => {
    if (!id) return
    try {
      const t = await carregarTrilha(id)
      setTrilha(t)
      const { saldo: s } = await carregarFilhos(id)
      setSaldo(s)
      await carregarProducaoAgora()
      // o financeiro é independente do resto: se falhar, a tela continua
      try {
        const cAtual = await obterContrato(id)
        // O VOLUME DO CONTRATO É `m3_contrato`, não `quantidade_vigente`.
        //
        // `quantidade_vigente` é o volume do ITEM de contrato (collection
        // contratos_itens), não do contrato. Ler o campo errado fazia o painel
        // dizer "contrato sem volume" num contrato de 32,061 m³ — e a barra de
        // faturado/contratado sumia.
        //
        // Aceito os dois na ordem certa porque a série de telas anteriores usa
        // `quantidade_vigente` no detalhe: se alguém recarregar aquele campo, o
        // painel não quebra.
        // `obterContrato` monta o ContratoDetalhe a partir de `contratos_itens`,
        // e um contrato cadastrado pelo formulário novo NÃO tem item — o volume
        // dele está em `contratos.m3_contrato`. Por isso leio o registro cru
        // direto, e não o objeto já montado.
        const cru = (await pb.collection('contratos').getOne(id)) as unknown as {
          m3_contrato?: number | string | null
          quantidade_vigente?: number | string | null
        }
        const bruto = {
          m3_contrato: cru?.m3_contrato,
          quantidade_vigente:
            (cAtual as unknown as { quantidade_vigente?: number | null })?.quantidade_vigente ??
            cru?.quantidade_vigente,
        }
        const escolhido = bruto.m3_contrato ?? bruto.quantidade_vigente ?? null
        const m3c = escolhido == null || escolhido === '' ? null : Number(escolhido)
        // os valores por moeda são independentes das notas: se a carga do
        // financeiro falhar, o valor contratado ainda deve aparecer
        try {
          setValoresContrato(await carregarValoresDoContrato(id))
        } catch {
          setValoresContrato([])
        }
        setFinanceiro(
          await carregarFinanceiroDoContrato(id, Number.isFinite(m3c as number) ? m3c : null),
        )
      } catch {
        setFinanceiro(null)
      }
    } catch {
      /* opcional */
    }
  }

  const abrirEdicao = () => {
    if (!c) return
    setEVolume(String(c.quantidade_vigente ?? ''))
    setECliente(c.cliente ?? '')
    setEEspecie(c.especie ?? '')
    setEObservacao('')
    setProblemasEdicao([])
    setAvisosEdicao([])
    setEditando(true)
  }

  /**
   * Valida a edição ANTES de enviar. A regra que importa: o volume da mãe não
   * pode ficar abaixo do que já foi desdobrado em filhos ativos — senão nasce
   * filho sem lastro e ninguém descobre até tentar faturar.
   */
  const salvarEdicao = async () => {
    if (!c || !id) return
    const problemas: string[] = []
    const avisos: string[] = []

    const novoVolume = Number(String(eVolume).replace(',', '.'))
    const desdobrado = saldo?.m3_desdobrado ?? 0

    if (!isFinite(novoVolume) || novoVolume <= 0) {
      problemas.push('O volume contratado precisa ser maior que zero.')
    } else if (novoVolume < desdobrado) {
      problemas.push(
        `O contrato já tem ${desdobrado.toLocaleString('pt-BR')} m³ desdobrados em filhos. ` +
          `Reduzir para ${novoVolume} m³ deixaria ${(desdobrado - novoVolume).toLocaleString('pt-BR')} m³ sem lastro. ` +
          'Ajuste ou cancele os filhos antes.',
      )
    } else if (novoVolume > (c.quantidade_vigente ?? 0)) {
      avisos.push('O volume aumentou — o saldo a desdobrar cresce.')
    }

    if (!eCliente.trim()) problemas.push('O cliente não pode ficar vazio.')
    if (!eEspecie.trim()) problemas.push('A espécie não pode ficar vazia.')

    setProblemasEdicao(problemas)
    setAvisosEdicao(avisos)
    if (problemas.length > 0) return

    setAtingindo(true)
    try {
      await atualizarContrato(id, {
        m3_contrato: novoVolume,
        cliente: eCliente.trim(),
        especie: eEspecie.trim(),
        observacao: eObservacao || undefined,
      })
      setEditando(false)
      setAviso('Contrato atualizado.')
      await carregar()
      await carregarTudo()
    } catch (e) {
      setProblemasEdicao(['Não foi possível salvar: ' + (e as Error).message])
    } finally {
      setAtingindo(false)
    }
  }

  const mover = async (etapa: 'analisado' | 'aprovado' | 'enviado_producao') => {
    if (!id) return
    setAtingindo(true)
    setErro('')
    try {
      await moverEtapa(id, etapa, eu())
      setAviso('Etapa atualizada.')
      await carregarTudo()
    } catch (e) {
      setErro('Não foi possível mover a etapa: ' + (e as Error).message)
    } finally {
      setAtingindo(false)
    }
  }

  const reprovar = async () => {
    if (!id) return
    setAtingindo(true)
    setErro('')
    try {
      await reprovarContrato(id, eu(), motivoReprovacao)
      setMostrarReprovar(false)
      setMotivoReprovacao('')
      setAviso('Contrato reprovado — voltou para a fila de análise.')
      await carregarTudo()
    } catch (e) {
      setErro('Não foi possível reprovar: ' + (e as Error).message)
    } finally {
      setAtingindo(false)
    }
  }

  const carregar = async () => {
    if (!id) return
    setCarregando(true)
    setErro('')
    try {
      const d = await obterContrato(id)
      if (!d) {
        setErro('Contrato não encontrado ou sem permissão de acesso.')
        setC(null)
      } else setC(d)
    } catch {
      setErro('Falha na consulta. Tente novamente.')
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    void carregar() /* eslint-disable-line react-hooks/exhaustive-deps */
    void carregarTudo() /* eslint-disable-line react-hooks/exhaustive-deps */
  }, [id])

  if (carregando) {
    return (
      <div className="flex items-center gap-2 text-[#617169] py-10">
        <Loader2 className="h-4 w-4 animate-spin" /> Consultando…
      </div>
    )
  }
  if (erro || !c) {
    return (
      <div className="space-y-4">
        <Card className="border-red-300">
          <CardContent className="pt-4 text-sm text-red-700">
            {erro ?? 'Registro não disponível.'}
          </CardContent>
        </Card>
        <Button variant="outline" onClick={() => void carregar()}>
          Tentar novamente
        </Button>
        <div>
          <Link to="/contratos" className="text-sm text-[#34785A] hover:underline">
            ← Voltar à lista
          </Link>
        </div>
      </div>
    )
  }

  const desatualizado =
    c.atualizado_em && Date.now() - new Date(c.atualizado_em).getTime() > 7 * 24 * 3600 * 1000

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <Link to="/contratos" className="text-sm text-[#34785A] hover:underline">
            ← Contratos
          </Link>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight mt-1">
            {c.codigo}
          </h1>
          <p className="text-sm text-[#617169]">
            {c.cliente} · <Badge variant="outline">{c.mercado}</Badge>
          </p>
        </div>
        <div className="text-right text-xs text-[#617169]">
          <p>Consulta: {fmtDataHora(new Date().toISOString())}</p>
          <p>Dado de origem: {fmtDataHora(c.atualizado_em)}</p>
          {desatualizado && (
            <Badge className="bg-amber-100 text-amber-800 mt-1">
              fonte desatualizada (&gt; 7 dias)
            </Badge>
          )}
        </div>
      </div>

      {/* Status + origem */}
      <Card>
        <CardContent className="pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div>
            <p className="text-xs text-[#617169]">Situação</p>
            <Badge variant={c.estado_registro === 'vigente' ? 'default' : 'secondary'}>
              {c.estado_registro}
            </Badge>
          </div>
          <div>
            <p className="text-xs text-[#617169]">Origem</p>
            {c.sistema_origem || '—'}
          </div>
          <div>
            <p className="text-xs text-[#617169]">Nº contrato</p>
            {c.numero_contrato || '—'}
          </div>
          <div>
            <p className="text-xs text-[#617169]">Prazo</p>
            {fmtData(c.prazo_fim)}
          </div>
        </CardContent>
      </Card>

      {aviso && (
        <Card className="border-green-300 bg-green-50">
          <CardContent className="pt-4 text-sm">{aviso}</CardContent>
        </Card>
      )}
      {erro && (
        <Card className="border-red-300 bg-red-50">
          <CardContent className="pt-4 text-sm text-red-700">{erro}</CardContent>
        </Card>
      )}

      {/* ---------- Produção → ROM → CoC → Faturamento ---------- */}
      {producao && (
        <Card className={etapaProd === 'coc_aprovada' ? 'border-[#34785A]' : ''}>
          <CardHeader>
            <CardTitle className="text-base">
              Produção, ROM e CoC
              <span className="ml-2 text-sm font-normal text-[#617169]">
                {etapaProd === 'faturado'
                  ? 'faturado'
                  : etapaProd === 'coc_aprovada'
                    ? 'pronto para faturar'
                    : etapaProd === 'coc_em_elaboracao'
                      ? 'CoC em elaboração'
                      : etapaProd === 'rom_recebido'
                        ? 'ROM recebido — falta a CoC'
                        : 'aguardando produção (SysApp)'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* linha do tempo do trecho */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { k: 'aguardando_producao', t: 'enviado à produção', ok: true },
                { k: 'rom_recebido', t: 'ROM', ok: !!producao.rom },
                { k: 'coc_em_elaboracao', t: 'CoC', ok: !!producao.coc },
                { k: 'coc_aprovada', t: 'CoC aprovada', ok: producao.coc_aprovada === true },
                { k: 'faturado', t: 'faturado', ok: !!producao.numero_nf },
              ].map((e, i) => (
                <React.Fragment key={e.k}>
                  {i > 0 && <span className="text-[#617169]">→</span>}
                  <span
                    className={`px-2 py-0.5 rounded ${
                      e.ok ? 'bg-[#34785A] text-white' : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    {e.ok ? '✓ ' : ''}
                    {e.t}
                  </span>
                </React.Fragment>
              ))}
            </div>

            {/* dados registrados */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
              <div>
                <p className="text-xs text-[#617169]">ROM</p>
                {producao.rom || <Badge variant="outline">não informado</Badge>}
              </div>
              <div>
                <p className="text-xs text-[#617169]">Volume do ROM</p>
                {/* O PocketBase devolve 0 onde não há número. Mostrar "0 m³"
                    faz parecer que a produção informou zero — só exibe m³
                    quando o ROM existe E o volume é maior que zero. */}
                {producao.rom && producao.volume_rom != null && producao.volume_rom > 0 ? (
                  `${fmtNum(producao.volume_rom)} m³`
                ) : (
                  <Badge variant="outline">—</Badge>
                )}
              </div>
              <div>
                <p className="text-xs text-[#617169]">CoC</p>
                {producao.coc || <Badge variant="outline">não informada</Badge>}
              </div>
              <div>
                <p className="text-xs text-[#617169]">CoC aprovada</p>
                {/* Mesma armadilha do nulo: `false` no banco pode significar
                    "ainda não decidido". Sem CoC registrada, o estado é
                    PENDENTE — nunca "reprovada", que é uma decisão do cliente. */}
                {!producao.coc ? (
                  <Badge variant="outline">—</Badge>
                ) : producao.coc_aprovada === true ? (
                  <Badge className="bg-green-100 text-green-800">aprovada</Badge>
                ) : (
                  <Badge variant="outline">aguardando cliente</Badge>
                )}
              </div>
            </div>

            {/* ROM: o SysApp não tem API, então o registro é aqui */}
            <div className="border rounded-lg p-3 space-y-2">
              <p className="text-xs font-medium">
                Registrar ROM
                <span className="font-normal text-[#617169]">
                  {' '}
                  — a produção roda no SysApp; este é o registro do que ela devolveu
                </span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <Input
                  value={rom}
                  onChange={(e) => setRom(e.target.value)}
                  placeholder="Nº do ROM"
                  className="text-sm"
                />
                <Input
                  value={volRom}
                  onChange={(e) => setVolRom(e.target.value)}
                  placeholder="Volume (m³)"
                  className="text-sm"
                />
                <Input
                  type="date"
                  value={dataRom}
                  onChange={(e) => setDataRom(e.target.value)}
                  className="text-sm"
                />
                <Button size="sm" onClick={() => void salvarROM()} disabled={agindo}>
                  Salvar ROM
                </Button>
              </div>
            </div>

            {/* CoC: só depois do ROM */}
            <div className="border rounded-lg p-3 space-y-2">
              <p className="text-xs font-medium">
                Registrar CoC
                <span className="font-normal text-[#617169]">
                  {' '}
                  — o setor de CoC cria a cadeia de custódia e insere os dados do despachante
                </span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <Input
                  value={coc}
                  onChange={(e) => setCoc(e.target.value)}
                  placeholder="Nº da CoC"
                  className="text-sm"
                />
                <Input
                  value={autef}
                  onChange={(e) => setAutef(e.target.value)}
                  placeholder="AUTEF"
                  className="text-sm"
                />
                <Input
                  type="date"
                  value={dataCoc}
                  onChange={(e) => setDataCoc(e.target.value)}
                  className="text-sm"
                />
                <label className="flex items-center gap-2 text-xs text-[#617169]">
                  <input
                    type="checkbox"
                    checked={cocAprovada}
                    onChange={(e) => setCocAprovada(e.target.checked)}
                  />
                  cliente aprovou
                </label>
                <Button size="sm" onClick={() => void salvarCoC()} disabled={agindo}>
                  Salvar CoC
                </Button>
              </div>
            </div>

            {/* Pronto para faturar: o aviso que liga ao Omie */}
            {etapaProd === 'coc_aprovada' && (
              <div className="border border-[#34785A] bg-[#F7F9F8] rounded-lg p-3">
                <p className="text-xs font-medium text-[#1A2E28]">Pronto para faturar no Omie</p>
                <p className="text-xs text-[#617169] mt-1">
                  Ao criar o pedido no Omie, digite{' '}
                  <strong className="font-mono">{c?.codigo}</strong> no campo{' '}
                  <strong>&quot;Nº do Pedido do Cliente&quot;</strong>. É por esse código que o
                  pedido e a nota voltam a ser ligados a este contrato.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------- Aprovação: o começo do fluxo ---------- */}
      {trilha && (
        <Card className={trilha.aprovado_em ? 'border-[#34785A]' : 'border-amber-300'}>
          <CardHeader>
            <CardTitle className="text-base">
              Aprovação
              <span className="ml-2 text-sm font-normal text-[#617169]">
                {trilha.enviado_producao_em
                  ? 'enviado para produção'
                  : trilha.aprovado_em
                    ? 'aprovado — falta enviar para produção'
                    : trilha.analisado_em
                      ? 'analisado — aguardando aprovação'
                      : 'recebido — aguardando análise'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* linha do tempo */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { k: 'recebido', ok: true, quando: '', quem: '' },
                {
                  k: 'analisado',
                  ok: !!trilha.analisado_em,
                  quando: trilha.analisado_em,
                  quem: trilha.analisado_por,
                },
                {
                  k: 'aprovado',
                  ok: !!trilha.aprovado_em,
                  quando: trilha.aprovado_em,
                  quem: trilha.aprovado_por,
                },
                {
                  k: 'enviado_producao',
                  ok: !!trilha.enviado_producao_em,
                  quando: trilha.enviado_producao_em,
                  quem: '',
                },
              ].map((e, i) => (
                <React.Fragment key={e.k}>
                  {i > 0 && <span className="text-[#617169]">→</span>}
                  <span
                    className={`px-2 py-0.5 rounded ${
                      e.ok ? 'bg-[#34785A] text-white' : 'bg-gray-200 text-gray-600'
                    }`}
                    title={e.quem ? `${e.quem} em ${fmtDataHora(e.quando)}` : ''}
                  >
                    {e.ok ? '✓ ' : ''}
                    {e.k === 'enviado_producao' ? 'produção' : e.k}
                  </span>
                </React.Fragment>
              ))}
            </div>

            {trilha.observacao_aprovacao && (
              <p
                className={`text-xs ${
                  trilha.observacao_aprovacao.startsWith('REPROVADO')
                    ? 'text-red-700'
                    : 'text-[#617169]'
                }`}
              >
                {trilha.observacao_aprovacao}
              </p>
            )}

            {/* ações disponíveis para a etapa atual */}
            <div className="flex flex-wrap gap-2">
              {!trilha.analisado_em && (
                <Button size="sm" onClick={() => void mover('analisado')} disabled={agindo}>
                  <Check className="h-4 w-4 mr-1" /> Marcar como analisado
                </Button>
              )}
              {trilha.analisado_em && !trilha.aprovado_em && (
                <>
                  {meuPapel() === 'admin' ? (
                    <Button size="sm" onClick={() => void mover('aprovado')} disabled={agindo}>
                      <Check className="h-4 w-4 mr-1" /> Aprovar
                    </Button>
                  ) : (
                    <p className="text-xs text-[#617169] self-center">
                      A aprovação é feita por um administrador.
                    </p>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setMostrarReprovar(!mostrarReprovar)}
                    disabled={agindo}
                  >
                    <X className="h-4 w-4 mr-1" /> Reprovar
                  </Button>
                </>
              )}
              {trilha.aprovado_em && !trilha.enviado_producao_em && (
                <Button size="sm" onClick={() => void mover('enviado_producao')} disabled={agindo}>
                  <Check className="h-4 w-4 mr-1" /> Enviar para produção
                </Button>
              )}
            </div>

            {mostrarReprovar && (
              <div className="border rounded-lg p-3 space-y-2 bg-red-50">
                <p className="text-xs text-red-800">
                  Reprovar devolve o contrato para análise. O motivo é obrigatório — é o que orienta
                  a correção.
                </p>
                <Input
                  value={motivoReprovacao}
                  onChange={(e) => setMotivoReprovacao(e.target.value)}
                  placeholder="O que precisa ser corrigido?"
                  className="text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => void reprovar()}
                    disabled={agindo || !motivoReprovacao.trim()}
                  >
                    Confirmar reprovação
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setMostrarReprovar(false)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------- Edição ---------- */}
      {editando ? (
        <Card className="border-[#34785A]">
          <CardHeader>
            <CardTitle className="text-base">Editar contrato</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Volume contratado (m³)</label>
                <Input
                  value={eVolume}
                  onChange={(ev) => setEVolume(ev.target.value)}
                  className="text-sm"
                />
                {saldo && saldo.m3_desdobrado > 0 && (
                  <p className="text-[11px] text-[#617169]">
                    Já desdobrado: {saldo.m3_desdobrado.toLocaleString('pt-BR')} m³ em{' '}
                    {saldo.qtd_filhos} filho(s). O volume não pode ficar abaixo disso.
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Cliente</label>
                <Input
                  value={eCliente}
                  onChange={(ev) => setECliente(ev.target.value)}
                  className="text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Espécie</label>
                <Input
                  value={eEspecie}
                  onChange={(ev) => setEEspecie(ev.target.value)}
                  className="text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Motivo da alteração</label>
                <Input
                  value={eObservacao}
                  onChange={(ev) => setEObservacao(ev.target.value)}
                  placeholder="Ex.: volume corrigido conforme pedido"
                  className="text-sm"
                />
              </div>
            </div>

            {problemasEdicao.length > 0 && (
              <div className="border border-red-300 bg-red-50 rounded p-2 space-y-1">
                {problemasEdicao.map((p, i) => (
                  <p key={i} className="text-xs text-red-700">
                    {p}
                  </p>
                ))}
              </div>
            )}
            {avisosEdicao.map((a, i) => (
              <p key={i} className="text-xs text-amber-700">
                ⚠ {a}
              </p>
            ))}

            <div className="flex gap-2">
              <Button onClick={() => void salvarEdicao()} disabled={agindo}>
                {agindo ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                Salvar alterações
              </Button>
              <Button variant="outline" onClick={() => setEditando(false)}>
                Cancelar
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={abrirEdicao}>
            <Pencil className="h-4 w-4 mr-1" /> Editar contrato
          </Button>
        </div>
      )}

      {/* Quantidades lado a lado — produzido ≠ entregue (SPEC §6.4) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <QtdBox
          rotulo="Contratado (vigente)"
          valor={c.quantidade_vigente}
          unidade={c.unidade}
          nota={
            c.quantidade_vigente === null ? 'não informado — não convertido em zero' : undefined
          }
          alerta={c.quantidade_vigente === null}
        />
        <QtdBox
          rotulo="Entregue (reconhecido)"
          valor={c.entregue}
          unidade={c.entregue !== null ? c.unidade : null}
        />
        <QtdBox
          rotulo="Produzido (separado)"
          valor={c.produzido}
          unidade={c.produzido !== null ? c.unidade : null}
        />
        <QtdBox
          rotulo="Saldo"
          valor={c.saldo_estado === 'calculado' ? c.saldo_valor : null}
          unidade={c.saldo_estado === 'calculado' ? c.unidade : null}
          nota={
            c.saldo_estado !== 'calculado'
              ? ROTULO_SALDO[c.saldo_estado] + (c.saldo_motivo ? ' — ' + c.saldo_motivo : '')
              : c.saldo_valor !== null && c.saldo_valor < 0
                ? 'entrega excedente (exceção visível)'
                : undefined
          }
          alerta={c.saldo_estado !== 'calculado' || (c.saldo_valor !== null && c.saldo_valor < 0)}
        />
      </div>

      {/* Produto */}
      <Card>
        <CardHeader>
          <CardTitle>Produto</CardTitle>
        </CardHeader>
        <CardContent className="text-sm grid grid-cols-2 gap-3">
          <div>
            <p className="text-xs text-[#617169]">Produto</p>
            {c.produto || 'não informado'}
          </div>
          <div>
            <p className="text-xs text-[#617169]">Espécie</p>
            {c.especie || 'não informado'}
          </div>
        </CardContent>
      </Card>

      {/* Timeline de eventos */}
      <Card>
        <CardHeader>
          <CardTitle>Eventos ({c.eventos.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {c.eventos.length === 0 && (
            <p className="text-sm text-[#617169]">Nenhum evento registrado para este contrato.</p>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data do negócio</TableHead>
                <TableHead>Evento</TableHead>
                <TableHead>Quantidade</TableHead>
                <TableHead>Fonte</TableHead>
                <TableHead>Registro de origem</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {c.eventos.map((ev) => (
                <TableRow key={ev.id}>
                  <TableCell>
                    {ev.data_evento ? (
                      fmtData(ev.data_evento)
                    ) : (
                      <Badge variant="outline">
                        sem data de negócio — carregado {fmtData(ev.carregado_em)}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        ev.evento_tipo === 'producao'
                          ? 'secondary'
                          : ev.evento_tipo === 'devolucao'
                            ? 'destructive'
                            : 'default'
                      }
                    >
                      {ROTULO_EVENTO[ev.evento_tipo] ?? ev.evento_tipo}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {ev.quantidade !== null ? (
                      `${fmtNum(ev.quantidade)} ${ev.unidade ?? ''}`
                    ) : (
                      <Badge variant="outline">não informado</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{ev.fonte}</TableCell>
                  <TableCell className="text-xs">{ev.registro_origem}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Proveniência (champion) */}
      {c.carregamento && (
        <Card>
          <CardHeader>
            <CardTitle>Proveniência da carga</CardTitle>
          </CardHeader>
          <CardContent className="text-sm grid grid-cols-3 gap-3">
            <div>
              <p className="text-xs text-[#617169]">Fonte</p>
              {c.carregamento.fonte}
            </div>
            <div>
              <p className="text-xs text-[#617169]">Arquivo/lote</p>
              {c.carregamento.arquivo_lote || '—'}
            </div>
            <div>
              <p className="text-xs text-[#617169]">Carregado em</p>
              {fmtDataHora(c.carregamento.carregado_em)}
            </div>
          </CardContent>
        </Card>
      )}

      {/* F2-T02 — Entregue por fonte (SPEC-F2-01).
          Mostra o total de CADA fonte e se elas concordam. É o que explica por
          que o saldo é o que é: sem isso, um saldo em divergência parece erro de
          conta em vez de conflito entre fontes. */}
      <Card>
        <CardHeader>
          <CardTitle>Entregue por fonte</CardTitle>
        </CardHeader>
        <CardContent>
          {(() => {
            const cru = c as unknown as Record<string, unknown>
            let resumo: Record<string, number> = {}
            try {
              const bruto = cru.fontes_resumo
              if (typeof bruto === 'string' && bruto.trim()) resumo = JSON.parse(bruto)
              else if (bruto && typeof bruto === 'object') resumo = bruto as Record<string, number>
            } catch {
              resumo = {}
            }
            const fontes = Object.keys(resumo)
            const divergente = cru.divergencia_fontes === true

            if (fontes.length === 0) {
              return (
                <p className="text-sm text-[#617169]">
                  Nenhuma entrega registrada por fonte neste contrato.
                </p>
              )
            }

            const valores = fontes.map((f) => resumo[f])
            const iguais = valores.every((v) => v === valores[0])

            return (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-3">
                  {fontes.map((f) => (
                    <div key={f} className="border rounded-lg px-3 py-2">
                      <p className="text-xs text-[#617169]">{f}</p>
                      <p className="text-lg font-semibold">
                        {resumo[f].toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                      </p>
                    </div>
                  ))}
                </div>

                {divergente ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
                    <p className="text-sm font-medium text-amber-900">
                      As fontes discordam — saldo não calculado
                    </p>
                    <p className="text-xs text-amber-800 mt-1">
                      Cada fonte reporta um total diferente. O sistema não escolhe qual está certa:
                      isso é decisão de quem conhece a operação.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-green-300 bg-green-50 px-3 py-2">
                    <p className="text-sm font-medium text-green-900">
                      {fontes.length > 1 && iguais
                        ? 'As fontes concordam — a entrega foi contada uma vez'
                        : 'Entrega reportada por uma fonte'}
                    </p>
                    <p className="text-xs text-green-800 mt-1">
                      {fontes.length > 1 && iguais
                        ? `Mesmo valor em ${fontes.length} fontes: a mesma entrega não é descontada duas vezes.`
                        : 'Sem outra fonte para comparar; o valor foi descontado do saldo.'}
                    </p>
                  </div>
                )}
              </div>
            )
          })()}
        </CardContent>
      </Card>

      {/* F2 — notas fiscais e valores do contrato.
          Fica DEPOIS da produção porque a ordem conta a história: primeiro o
          contrato e o que ele prometeu, depois o que a fábrica fez, e por último
          o que foi faturado.
          Despesa e margem SAÍRAM por decisão de escopo de 23/11/2026, item 6. */}
      <PainelFinanceiro financeiro={financeiro} valores={valoresContrato} />
    </div>
  )
}

export default ContratoDetalhePage
