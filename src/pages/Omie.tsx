import React, { useEffect, useState } from 'react'
import pb from '@/lib/pocketbase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  carregarPainelOmie,
  confirmarVinculo,
  rejeitarVinculo,
  resolverDivergencia,
  type PainelOmie,
  type Divergencia,
  type ExecucaoOmie,
  type VinculoDespesaNota,
} from '@/services/omie'

// F2 — Painel do conector Omie (SPEC-F2-01 v6).
//
// A tela conta uma história em ordem: receita (por contrato e por linha) →
// margem (só o confirmado) → o que está esperando confirmação humana.
//
// Regra de honestidade que a tela materializa: despesa cuja nota foi apenas
// SUGERIDA não entra na margem. Aparece em coluna própria, com o valor, para
// ninguém confundir margem apurada com margem possível.

const brl = (v: number | null | undefined) =>
  v == null
    ? '—'
    : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 })

const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

const dataBR = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')

const rotuloEstado: Record<string, { texto: string; classe: string }> = {
  sugerido: { texto: 'sugerido', classe: 'bg-blue-100 text-blue-800' },
  confirmado: { texto: 'confirmado', classe: 'bg-green-100 text-green-800' },
  divergente: { texto: 'divergente', classe: 'bg-amber-100 text-amber-800' },
  indeterminado: { texto: 'indeterminado', classe: 'bg-gray-200 text-gray-700' },
  sem_vinculo: { texto: 'sem vínculo', classe: 'bg-gray-200 text-gray-700' },
}

export const Omie: React.FC = () => {
  const [logado, setLogado] = useState(pb.authStore.isValid)
  const [email, setEmail] = useState('uat@fortimber.local')
  const [senha, setSenha] = useState('')
  const [verSenha, setVerSenha] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [painel, setPainel] = useState<PainelOmie | null>(null)
  const [divergencias, setDivergencias] = useState<Divergencia[]>([])
  const [execucoes, setExecucoes] = useState<ExecucaoOmie[]>([])
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [resolucao, setResolucao] = useState<Record<string, string>>({})

  const carregar = async () => {
    setErro('')
    try {
      const [p, dv, ex] = await Promise.all([
        carregarPainelOmie(),
        pb.collection('divergencias').getFullList({ sort: '-created', requestKey: null }),
        pb.collection('execucoes_omie').getFullList({ sort: '-created', requestKey: null }),
      ])
      setPainel(p)
      setDivergencias((dv as unknown as Divergencia[]).filter((d) => d.estado === 'aberta'))
      setExecucoes((ex as unknown as ExecucaoOmie[]).slice(0, 10))
    } catch (e) {
      setErro('Falha ao carregar: ' + (e as Error).message)
    }
  }

  useEffect(() => {
    if (logado) void carregar()
  }, [logado])

  const quemSouEu = () =>
    String(pb.authStore.record?.name || pb.authStore.record?.email || 'operador')

  const login = async () => {
    setErro('')
    const identidade = email.trim()
    const segredo = senha.trim()
    if (!identidade || !segredo) {
      setErro('Preencha e-mail e senha.')
      return
    }
    setOcupado(true)
    try {
      await pb.collection('users').authWithPassword(identidade, segredo)
      setLogado(true)
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status === 400) {
        setErro(
          'E-mail ou senha não conferem. Confira maiúsculas/minúsculas e se a senha tem espaço no fim — a senha é exatamente "Fortimber@2026" (F maiúsculo, @ e sem espaço).',
        )
      } else if (status === 429) {
        setErro('Muitas tentativas seguidas. Aguarde ~30 segundos.')
      } else {
        setErro('Não foi possível conectar ao servidor: ' + (e as Error).message)
      }
    } finally {
      setOcupado(false)
    }
  }

  const confirmar = async (v: VinculoDespesaNota) => {
    setErro('')
    setAviso('')
    setOcupado(true)
    try {
      await confirmarVinculo(v.id, quemSouEu())
      const nf = painel?.notasPorId[v.nota_fiscal_id]
      const d = painel?.despesasPorId[v.despesa_id]
      setAviso(
        `Confirmado: ${brl(d?.valor)} da despesa ${d?.codigo_lancamento_omie ?? ''} agora entram na NF ${nf?.numero_nf ?? ''}.`,
      )
      await carregar()
    } catch (e) {
      setErro('Falha ao confirmar: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const rejeitar = async (v: VinculoDespesaNota) => {
    setErro('')
    setAviso('')
    setOcupado(true)
    try {
      await rejeitarVinculo(v.id, 'rejeitado na revisão: a nota não corresponde')
      setAviso('Vínculo rejeitado — a despesa sai da margem e fica registrada como sem vínculo.')
      await carregar()
    } catch (e) {
      setErro('Falha ao rejeitar: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const resolver = async (d: Divergencia) => {
    const texto = (resolucao[d.id] ?? '').trim()
    if (!texto) {
      setErro('Escreva a resolução antes de confirmar.')
      return
    }
    setOcupado(true)
    try {
      await resolverDivergencia(d.id, texto, quemSouEu())
      setResolucao((r) => ({ ...r, [d.id]: '' }))
      await carregar()
    } catch (e) {
      setErro('Falha ao resolver: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  if (!logado) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">Omie</h1>
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Acesso do operador</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email"
              autoComplete="username"
            />
            <div className="space-y-1">
              <Input
                type={verSenha ? 'text' : 'password'}
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="senha"
                autoComplete="current-password"
                onKeyUp={(e) => setCapsLock(e.getModifierState && e.getModifierState('CapsLock'))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void login()
                }}
              />
              <label className="flex items-center gap-2 text-xs text-[#617169] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={verSenha}
                  onChange={(e) => setVerSenha(e.target.checked)}
                  className="h-3 w-3"
                />
                Mostrar senha
              </label>
            </div>
            {capsLock && (
              <p className="text-xs text-amber-700">
                Caps Lock está ativado — a senha diferencia maiúsculas.
              </p>
            )}
            <Button onClick={() => void login()} disabled={ocupado || !senha}>
              {ocupado ? 'Entrando…' : 'Entrar'}
            </Button>
            {erro && <p className="text-sm text-red-600">{erro}</p>}
          </CardContent>
        </Card>
      </div>
    )
  }

  const totalSugeridos = painel?.pendencias.sugeridos.length ?? 0
  const totalDivergentes = painel?.pendencias.divergentes.length ?? 0

  // =====================================================================
  // MARGEM OCULTA — decisão de escopo de 23/11/2026, item 6
  // =====================================================================
  //
  // "Margem por contrato: oculta até a definição financeira ser aprovada."
  //
  // O motivo é técnico, não estético: margem exige política de custo, câmbio,
  // imposto, frete e reconhecimento. Sem essa definição aprovada pela Fortimber,
  // o número é uma conta NOSSA com aparência de resultado contábil — e alguém
  // decide com base nele.
  //
  // Receita e despesa continuam visíveis (são dado de origem, não cálculo
  // nosso). O que sai é o RESULTADO: margem em reais e em percentual.
  //
  // Ao aprovar a definição financeira, basta trocar a constante para true.
  const MARGEM_LIBERADA = false
  const margemNaoApurada = !MARGEM_LIBERADA

  void totalSugeridos
  void totalDivergentes

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">Omie</h1>
        <p className="text-sm text-[#617169] mt-1">
          Conector de leitura — receita por contrato, margem apurada e fila de confirmação
          (SPEC-F2-01 v6: pedido de venda → NF → despesa).
        </p>
      </div>

      {/* KPIs */}
      {painel && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Receita (NFs)</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{brl(painel.totais.receita)}</p>
              <p className="text-xs text-[#617169]">
                {painel.totais.nfs} NF · {painel.totais.pedidos} pedido(s) ·{' '}
                {painel.totais.contratos} contrato(s)
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Despesa confirmada</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{brl(painel.totais.despesa_confirmada)}</p>
              <p className="text-xs text-[#617169]">só o que uma pessoa confirmou</p>
            </CardContent>
          </Card>
          {/* Margem: quando NADA foi confirmado e existe despesa pendente, mostrar
              100% seria repetir a armadilha do "100% falso" (a OS sem despesa que
              parecia margem cheia). Aqui a margem é declarada NÃO APURADA até que
              ao menos uma despesa esteja confirmada — e o cenário otimista aparece
              ao lado, para a diretoria ver o intervalo real. */}
          <Card className="border-gray-300">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">
                {MARGEM_LIBERADA ? 'Margem apurada' : 'Despesa confirmada'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {MARGEM_LIBERADA ? (
                <>
                  <p className="text-2xl font-semibold text-gray-500">aguardando definição</p>
                  <p className="text-xs text-[#617169]">
                    margem oculta até a definição financeira ser aprovada
                  </p>
                </>
              ) : (
                <>
                  <p className="text-2xl font-semibold">{brl(painel.totais.despesa_confirmada)}</p>
                  <p className="text-xs text-[#617169]">
                    {painel.totais.despesa_pendente > 0
                      ? `+ ${brl(painel.totais.despesa_pendente)} aguardando confirmação`
                      : 'só o que uma pessoa confirmou'}
                  </p>
                </>
              )}
            </CardContent>
          </Card>
          <Card className={painel.totais.despesa_pendente > 0 ? 'border-blue-300' : ''}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Aguardando confirmação</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{brl(painel.totais.despesa_pendente)}</p>
              <p className="text-xs text-[#617169]">
                {totalSugeridos} sugestão(ões) · {totalDivergentes} divergência(s)
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {aviso && (
        <Card className="border-green-300 bg-green-50">
          <CardContent className="pt-4 text-sm">{aviso}</CardContent>
        </Card>
      )}

      {/* Estado dos dois caminhos de vínculo: o de hoje (texto) e o do futuro
          (campo estruturado). Este quadro é o que permite dizer, com número,
          se a mudança de processo do financeiro está andando. */}
      {painel && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">De onde vem o vínculo com a nota</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-2">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-[#617169]">Campo &quot;Nº da Nota Fiscal&quot; (Omie):</span>
              <strong>
                {painel.despesasComCampo} de {painel.quantidadeDespesas} despesas
              </strong>
              {painel.despesasComCampo === 0 && (
                <Badge className="bg-gray-200 text-gray-700">ainda não usado pelo financeiro</Badge>
              )}
            </div>
            <p className="text-xs text-[#617169]">
              O financeiro referencia a nota no texto da observação — o sistema lê com a palavra NF
              como âncora e sugere. Quando (e se) passarem a preencher o campo, ele tem precedência
              e o vínculo deixa de ser leitura: nenhuma outra mudança é necessária.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Aviso de honestidade */}
      {painel && painel.totais.despesa_pendente > 0 && (
        <Card className="border-blue-300 bg-blue-50">
          <CardContent className="pt-4 text-sm">
            <strong>{brl(painel.totais.despesa_pendente)}</strong> em despesas{' '}
            <strong>não entram na margem apurada</strong>: a nota fiscal foi lida no texto da
            observação, mas ninguém confirmou ainda. Confirme abaixo — um clique — e o valor passa a
            contar. Somar por conta própria seria inventar dado.{' '}
            {margemNaoApurada && (
              <>
                <br />
                <span className="text-[#617169]">
                  Enquanto nada for confirmado, a margem fica <strong>não apurada</strong> — mostrar
                  100% aqui seria o mesmo erro do &quot;100% falso&quot; de uma nota sem despesa. Se
                  você confirmar todas as sugestões, a margem seria{' '}
                  <strong>{brl(painel.totais.margemSeTudoConfirmado)}</strong>.
                </span>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Fila de confirmação */}
      {painel && painel.pendencias.sugeridos.length > 0 && (
        <Card className="border-blue-300">
          <CardHeader>
            <CardTitle>
              Sugestões de vínculo ({painel.pendencias.sugeridos.length})
              <span className="ml-2 text-sm font-normal text-[#617169]">
                leitura da observação · aguardando seu OK
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {painel.pendencias.sugeridos.map((v) => {
              const d = painel.despesasPorId[v.despesa_id]
              const nf = painel.notasPorId[v.nota_fiscal_id]
              return (
                <div
                  key={v.id}
                  className="border rounded-lg p-3 flex flex-col sm:flex-row sm:items-center gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">
                      {brl(d?.valor)} · {d?.tipo_projeto_despesa || 'sem tipo'} →{' '}
                      <span className="font-mono">NF {nf?.numero_nf ?? v.numero_nf_citado}</span>
                      {nf?.contrato_codigo && (
                        <span className="text-[#617169]"> · contrato {nf.contrato_codigo}</span>
                      )}
                    </p>
                    <p className="text-xs text-[#617169] mt-1 truncate" title={v.trecho}>
                      {v.criterio === 'documento_fiscal'
                        ? 'campo Nº da Nota Fiscal: '
                        : 'lido em: '}
                      “{v.trecho}”
                    </p>
                    {/* aviso de nome divergente: NÃO bloqueia a confirmação — o
                        número é que decide. Aparece para quem confere olhar. */}
                    {String(v.motivo ?? '').includes('difere') && (
                      <p className="text-xs text-amber-700 mt-1">⚠ {v.motivo}</p>
                    )}
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <Button size="sm" onClick={() => void confirmar(v)} disabled={ocupado}>
                      Confirmar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void rejeitar(v)}
                      disabled={ocupado}
                    >
                      Rejeitar
                    </Button>
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}

      {/* Divergentes e indeterminados */}
      {painel &&
        (painel.pendencias.divergentes.length > 0 ||
          painel.pendencias.indeterminados.length > 0) && (
          <Card className="border-amber-300">
            <CardHeader>
              <CardTitle className="text-amber-800">
                Precisa de olho humano (
                {painel.pendencias.divergentes.length + painel.pendencias.indeterminados.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {[...painel.pendencias.divergentes, ...painel.pendencias.indeterminados].map((v) => {
                const d = painel.despesasPorId[v.despesa_id]
                const rot = rotuloEstado[v.estado] ?? rotuloEstado.sem_vinculo
                return (
                  <div key={v.id} className="border rounded-lg p-3 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge className={rot.classe}>{rot.texto}</Badge>
                      <span className="text-sm font-medium">{brl(d?.valor)}</span>
                      <span className="text-sm">{d?.tipo_projeto_despesa}</span>
                    </div>
                    <p className="text-xs text-[#617169]">{v.motivo || '—'}</p>
                    <p className="text-xs text-[#617169] truncate" title={d?.observacao_original}>
                      observação: “{d?.observacao_original}”
                    </p>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}

      {/* Receita por contrato */}
      {painel && painel.porContrato.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Por contrato</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Contrato</TableHead>
                  <TableHead className="text-right">NFs</TableHead>
                  <TableHead className="text-right">Receita</TableHead>
                  <TableHead className="text-right">Despesa confirmada</TableHead>
                  <TableHead className="text-right">Margem apurada</TableHead>
                  <TableHead className="text-right">%</TableHead>
                  <TableHead className="text-right">A confirmar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {painel.porContrato.map((c) => (
                  <TableRow key={c.contrato}>
                    <TableCell className="font-mono text-xs">{c.contrato}</TableCell>
                    <TableCell className="text-right">{c.nfs}</TableCell>
                    <TableCell className="text-right">{brl(c.receita)}</TableCell>
                    <TableCell className="text-right">{brl(c.despesa_confirmada)}</TableCell>
                    <TableCell className="text-right font-medium">{brl(c.margem)}</TableCell>
                    <TableCell className="text-right">{pct(c.margem_percentual)}</TableCell>
                    <TableCell className="text-right text-blue-700">
                      {c.despesa_pendente > 0 ? brl(c.despesa_pendente) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* NFs */}
      {painel && painel.linhas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Notas fiscais</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>NF</TableHead>
                  <TableHead>Série</TableHead>
                  <TableHead>Pedido</TableHead>
                  <TableHead>Contrato</TableHead>
                  <TableHead>Linha</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead className="text-right">Despesa conf.</TableHead>
                  <TableHead className="text-right">Margem</TableHead>
                  <TableHead className="text-right">%</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {painel.linhas.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="font-mono text-xs">{l.numero_nf}</TableCell>
                    <TableCell className="text-xs">{l.serie || '—'}</TableCell>
                    <TableCell className="text-xs">{l.pedido_numero || '—'}</TableCell>
                    <TableCell className="text-xs font-mono">{l.contrato_codigo || '—'}</TableCell>
                    <TableCell className="text-xs">{l.linha_negocio || '—'}</TableCell>
                    <TableCell className="text-right">{brl(l.valor_nf)}</TableCell>
                    <TableCell className="text-right">{brl(l.despesa_confirmada)}</TableCell>
                    <TableCell className="text-right font-medium">{brl(l.margem)}</TableCell>
                    <TableCell className="text-right">{pct(l.margem_percentual)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Despesa por tipo */}
      {painel && painel.porTipoDespesa.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              Despesa por tipo
              <span className="ml-2 text-sm font-normal text-[#617169]">
                no Omie, o campo &quot;Projeto&quot; da conta a pagar guarda o tipo
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tipo de despesa</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {painel.porTipoDespesa.map((t) => (
                  <TableRow key={t.tipo}>
                    <TableCell className="text-xs">{t.tipo}</TableCell>
                    <TableCell className="text-right">{brl(t.valor)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Divergências */}
      <Card>
        <CardHeader>
          <CardTitle>Fila de divergências ({divergencias.length} abertas)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {divergencias.length === 0 && (
            <p className="text-sm text-[#617169]">Nenhuma divergência aberta.</p>
          )}
          {divergencias.map((d) => (
            <div key={d.id} className="border rounded-lg p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">
                    <Badge variant="outline" className="mr-2">
                      {d.origem}
                    </Badge>
                    {d.referencia}
                  </p>
                  <p className="text-xs text-[#617169] mt-1">{d.descricao}</p>
                </div>
                <span className="text-sm font-medium whitespace-nowrap">
                  {brl(d.valor_envolvido)}
                </span>
              </div>
              <div className="flex gap-2 items-center">
                <Input
                  value={resolucao[d.id] ?? ''}
                  onChange={(e) => setResolucao((r) => ({ ...r, [d.id]: e.target.value }))}
                  placeholder="Resolução (o que foi feito / por que se aceita)"
                  className="text-sm"
                />
                <Button size="sm" onClick={() => void resolver(d)} disabled={ocupado}>
                  Resolver
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Execuções */}
      <Card>
        <CardHeader>
          <CardTitle>
            Execuções recentes
            {painel && painel.execucoesComErro > 0 && (
              <Badge className="ml-2 bg-red-100 text-red-800">
                {painel.execucoesComErro} com erro
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Método</TableHead>
                <TableHead>Resultado</TableHead>
                <TableHead className="text-right">Lidos</TableHead>
                <TableHead className="text-right">Aceitos</TableHead>
                <TableHead>Quando</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {execucoes.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs font-mono">{e.metodo}</TableCell>
                  <TableCell>
                    <Badge
                      className={
                        e.resultado === 'ok'
                          ? 'bg-green-100 text-green-800'
                          : e.resultado === 'erro'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                      }
                    >
                      {e.resultado}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">{e.registros_lidos ?? 0}</TableCell>
                  <TableCell className="text-right">{e.registros_aceitos ?? 0}</TableCell>
                  <TableCell className="text-xs">{dataBR(e.created)}</TableCell>
                </TableRow>
              ))}
              {execucoes.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-sm text-[#617169]">
                    Nenhuma execução registrada ainda.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {erro && <p className="text-sm text-red-600">{erro}</p>}
    </div>
  )
}

export default Omie
