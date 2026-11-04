import React, { useEffect, useMemo, useState } from 'react'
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
  brl,
  m3,
  dataBR,
  calcularSugestoes,
  confirmarPedido,
  rejeitarSugestao,
  pedidosSemContrato,
  pedidosResolvidos,
  contratosParaEscolha,
  type RelatorioSugestao,
  type SugestaoFila,
} from '@/services/faturamento'

// F2 — Fila de faturamento.
//
// A tela responde uma pergunta por vez, na ordem em que o trabalho acontece:
//  1. o que está esperando decisão (e por que o sistema sugere o que sugere);
//  2. o que o sistema NÃO conseguiu sugerir (e o que faltou);
//  3. o que já foi resolvido (para não perder a trilha).
//
// A regra de honestidade que a tela materializa: sugestão NÃO é vínculo. O
// botão "Confirmar" é a única coisa que grava `contrato_id`, e ele registra
// quem confirmou. Um painel que soma receita por sugestão estaria mentindo com
// números — e o erro só apareceria no fechamento.

interface ContratoOpcao {
  id: string
  codigo: string
  cliente: string
  especie: string
  m3: number | null
}

type Aba = 'fila' | 'sem' | 'resolvidos'

const corConfianca = (score: number | undefined): string => {
  const s = score ?? 0
  if (s >= 0.95) return 'bg-green-100 text-green-800'
  if (s >= 0.85) return 'bg-emerald-100 text-emerald-800'
  if (s >= 0.8) return 'bg-amber-100 text-amber-800'
  return 'bg-gray-200 text-gray-700'
}

export const Faturamento: React.FC = () => {
  const [logado, setLogado] = useState(pb.authStore.isValid)
  const [email, setEmail] = useState('uat@fortimber.local')
  const [senha, setSenha] = useState('')
  const [aba, setAba] = useState<Aba>('fila')
  const [relatorio, setRelatorio] = useState<RelatorioSugestao | null>(null)
  const [pendentes, setPendentes] = useState<Record<string, string>>({})
  const [resolvidos, setResolvidos] = useState<
    {
      id: string
      numero: string
      cliente: string
      contrato: string
      quem: string
      quando: string
      volume: number | null
    }[]
  >([])
  const [contratos, setContratos] = useState<ContratoOpcao[]>([])
  const [escolhaManual, setEscolhaManual] = useState<Record<string, string>>({})
  const [mostrarManual, setMostrarManual] = useState<Record<string, boolean>>({})
  // qual família está aberta por pedido (desempate em dois passos)
  const [familiaAberta, setFamiliaAberta] = useState<Record<string, string>>({})
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [carregando, setCarregando] = useState(false)

  const quemSouEu = () =>
    String(pb.authStore.record?.name || pb.authStore.record?.email || 'operador')

  const carregar = async (rodarSugestao = true) => {
    setErro('')
    setCarregando(true)
    try {
      const [rel, resol, conts] = await Promise.all([
        rodarSugestao ? calcularSugestoes() : Promise.resolve(null),
        pedidosResolvidos(),
        contratosParaEscolha(),
      ])
      if (rel) setRelatorio(rel)
      setContratos(conts)
      const mapa = new Map(conts.map((c) => [c.id, c.codigo]))
      setResolvidos(
        resol.map((p) => ({
          id: p.id,
          numero: p.numero_pedido || String(p.codigo_pedido ?? ''),
          cliente: p.cliente_nome,
          contrato: mapa.get(p.contrato_id) || p.contrato_id,
          quem: p.contrato_confirmado_por,
          quando: p.contrato_confirmado_em,
          volume: p.volume_pedido ?? p.volume_faturado,
        })),
      )
    } catch (e) {
      setErro('Falha ao carregar: ' + (e as Error).message)
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    if (logado) void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logado])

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
      setErro(
        status === 400
          ? 'E-mail ou senha não conferem.'
          : status === 429
            ? 'Muitas tentativas seguidas. Aguarde ~30 segundos.'
            : 'Não foi possível conectar: ' + (e as Error).message,
      )
    } finally {
      setOcupado(false)
    }
  }

  const confirmar = async (item: SugestaoFila) => {
    const contratoId = item.contratoId || escolhaManual[item.pedidoId]
    if (!contratoId) {
      setErro('Escolha o contrato antes de confirmar.')
      return
    }
    setErro('')
    setAviso('')
    setOcupado(true)
    try {
      await confirmarPedido(item.pedidoId, contratoId, quemSouEu())
      const codigo =
        contratos.find((c) => c.id === contratoId)?.codigo || item.contratoSugerido || contratoId
      setAviso(
        `Pedido ${item.numeroPedido} ligado ao contrato ${codigo}. ` +
          `A partir de agora ${m3(item.volume)} entram no saldo faturado desse contrato.`,
      )
      await carregar()
    } catch (e) {
      setErro('Falha ao confirmar: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const rejeitar = async (item: SugestaoFila | { pedidoId: string; numeroPedido: string }) => {
    setErro('')
    setAviso('')
    setOcupado(true)
    try {
      await rejeitarSugestao(item.pedidoId, quemSouEu())
      setAviso(`Sugestão do pedido ${item.numeroPedido} rejeitada — não volta na próxima rodada.`)
      await carregar()
    } catch (e) {
      setErro('Falha ao rejeitar: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const rel = relatorio?.relatorio
  const fila = rel?.fila ?? []
  const ambiguos = useMemo(() => fila.filter((f) => f.estado === 'ambiguo'), [fila])
  const sugestoes = useMemo(() => fila.filter((f) => f.estado !== 'ambiguo'), [fila])
  const semSugestao = rel?.semSugestao ?? []

  const contratosAgrupados = useMemo(() => {
    const porCliente = new Map<string, ContratoOpcao[]>()
    for (const c of contratos) {
      const k = c.cliente || '(sem cliente)'
      const lista = porCliente.get(k) ?? []
      lista.push(c)
      porCliente.set(k, lista)
    }
    return [...porCliente.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [contratos])

  if (!logado) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">
          Faturamento
        </h1>
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Acesso do operador</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email" />
            <Input
              type="password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              placeholder="senha"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void login()
              }}
            />
            <Button onClick={() => void login()} disabled={ocupado || !senha}>
              {ocupado ? 'Entrando…' : 'Entrar'}
            </Button>
            {erro && <p className="text-sm text-red-600">{erro}</p>}
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">
            Faturamento
          </h1>
          <p className="text-sm text-[#617169] mt-1">
            O pedido do Omie reencontra o contrato — por sugestão, nunca por chute.
          </p>
        </div>
        <Button variant="outline" onClick={() => void carregar()} disabled={carregando || ocupado}>
          {carregando ? 'Calculando…' : 'Recalcular sugestões'}
        </Button>
      </div>

      {/* Por que existe sugestão e não casamento automático */}
      <Card className="border-[#34785A]/30 bg-[#34785A]/5">
        <CardContent className="pt-4 text-sm text-[#1A2E28] space-y-1">
          <p className="font-medium">Por que sugestão e não casamento pela chave</p>
          <p className="text-[#617169]">
            O código do contrato não é registrado no Omie: em 100 pedidos reais, nenhum tinha código
            Fortimber, e o Omie não tem módulo de contrato. O elo é reconstruído por{' '}
            <strong>cliente + volume + espécie</strong> e confirmado por uma pessoa. Enquanto
            ninguém confirma, o pedido não soma receita em contrato nenhum.
          </p>
        </CardContent>
      </Card>

      {/* KPIs */}
      {rel && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Pedidos sem contrato</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{rel.analisados}</p>
              <p className="text-xs text-[#617169]">esperando decisão</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Com sugestão</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold text-green-700">{rel.comSugestao}</p>
              <p className="text-xs text-[#617169]">prontos para confirmar</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Empatados</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold text-amber-700">{rel.ambiguos}</p>
              <p className="text-xs text-[#617169]">precisa escolher qual</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Sem candidato</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold text-[#617169]">{rel.semCandidato}</p>
              <p className="text-xs text-[#617169]">falta dado ou contrato</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Abas */}
      <div className="flex gap-1 border-b">
        {(
          [
            ['fila', `Fila (${sugestoes.length + ambiguos.length})`],
            ['sem', `Sem sugestão (${semSugestao.length})`],
            ['resolvidos', `Resolvidos (${resolvidos.length})`],
          ] as [Aba, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setAba(id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              aba === id
                ? 'border-[#34785A] text-[#1A2E28]'
                : 'border-transparent text-[#617169] hover:text-[#1A2E28]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {aviso && (
        <div className="rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">
          {aviso}
        </div>
      )}

      {/* FILA */}
      {aba === 'fila' && (
        <div className="space-y-3">
          {sugestoes.length === 0 && ambiguos.length === 0 && (
            <Card>
              <CardContent className="pt-4 text-sm text-[#617169]">
                {carregando
                  ? 'Calculando sugestões…'
                  : 'Nenhum pedido na fila. Ou está tudo confirmado, ou a ingestão do Omie ainda não trouxe pedidos.'}
              </CardContent>
            </Card>
          )}

          {sugestoes.map((s) => (
            <Card key={s.pedidoId}>
              <CardContent className="pt-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#1A2E28]">
                      Pedido {s.numeroPedido}
                      <span className="text-[#617169] font-normal">
                        {' '}
                        · {s.cliente || '(sem cliente)'}
                      </span>
                    </p>
                    <p className="text-xs text-[#617169] mt-0.5">
                      {m3(s.volume)} · sugestão: <strong>{s.contratoSugerido}</strong>
                    </p>
                  </div>
                  <Badge className={corConfianca(s.score)}>{s.confianca ?? 0}% de confiança</Badge>
                </div>

                {/* O PORQUÊ — sem isso a pessoa confirma no escuro */}
                {(s.motivos?.length ?? 0) > 0 && (
                  <div className="text-xs space-y-0.5">
                    {s.motivos?.map((m, i) => (
                      <p key={i} className="text-green-800">
                        ✓ {m}
                      </p>
                    ))}
                    {s.ressalvas?.map((r, i) => (
                      <p key={`r${i}`} className="text-amber-700">
                        ! {r}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void confirmar(s)} disabled={ocupado}>
                    Confirmar {s.contratoSugerido}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setMostrarManual((m) => ({ ...m, [s.pedidoId]: !m[s.pedidoId] }))
                    }
                    disabled={ocupado}
                  >
                    Outro contrato
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void rejeitar(s)}
                    disabled={ocupado}
                  >
                    Rejeitar
                  </Button>
                </div>

                {mostrarManual[s.pedidoId] && (
                  <select
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={escolhaManual[s.pedidoId] ?? ''}
                    onChange={(e) =>
                      setEscolhaManual((m) => ({ ...m, [s.pedidoId]: e.target.value }))
                    }
                  >
                    <option value="">Escolha o contrato…</option>
                    {contratosAgrupados.map(([cliente, lista]) => (
                      <optgroup key={cliente} label={cliente}>
                        {lista.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.codigo} — {c.especie || 'sem espécie'} ({m3(c.m3)})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                )}
              </CardContent>
            </Card>
          ))}

          {ambiguos.map((a) => (
            <Card key={a.pedidoId} className="border-amber-300">
              <CardContent className="pt-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-[#1A2E28]">
                      Pedido {a.numeroPedido}
                      <span className="text-[#617169] font-normal"> · {a.cliente}</span>
                    </p>
                    <p className="text-xs text-[#617169] mt-0.5">{m3(a.volume)}</p>
                  </div>
                  <Badge className="bg-amber-100 text-amber-800">empatado</Badge>
                </div>
                <p className="text-xs text-amber-800">{a.motivo}</p>
                {a.orientacao && (
                  <p className="text-sm font-medium text-[#1A2E28]">{a.orientacao}</p>
                )}
                {a.familias && a.familias.length > 0 ? (
                  <div className="space-y-2">
                    {a.familias.map((f) => {
                      const aberta = familiaAberta[a.pedidoId] === f.familia
                      return (
                        <div key={f.familia} className="border rounded-lg">
                          <button
                            type="button"
                            onClick={() =>
                              setFamiliaAberta((m) => ({
                                ...m,
                                [a.pedidoId]: aberta ? '' : f.familia,
                              }))
                            }
                            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/40"
                          >
                            <span className="text-sm font-medium">
                              {/* espaço explícito: sem ele o código e a contagem
                                  colam ("187912 contrato(s)" em vez de
                                  "18791 · 2 contrato(s)") */}
                              {f.familia}{' '}
                              <span className="text-xs text-[#617169] font-normal">
                                · {f.candidatos.length} contrato(s)
                                {f.m3Total != null ? ` · ${m3(f.m3Total)}` : ''}
                              </span>
                            </span>
                            <Badge variant="outline">{Math.round(f.melhorScore * 100)}%</Badge>
                          </button>
                          {f.maeExcluida && (
                            <p className="px-3 pb-1 text-xs text-[#617169]">
                              O contrato mãe não aparece porque o faturamento é feito no filho.
                            </p>
                          )}
                          {aberta && (
                            <div className="px-3 pb-3 space-y-1">
                              {f.candidatos.map((c) => (
                                <div
                                  key={c.contratoId}
                                  className="flex items-center justify-between gap-2 border rounded px-2 py-1"
                                >
                                  <span className="text-sm">
                                    {c.codigo}{' '}
                                    <span className="text-xs text-[#617169]">
                                      {Math.round((c.score ?? 0) * 100)}%
                                    </span>
                                  </span>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={ocupado}
                                    onClick={() =>
                                      void confirmar({
                                        ...a,
                                        contratoId: c.contratoId,
                                        contratoSugerido: c.codigo,
                                      })
                                    }
                                  >
                                    É este
                                  </Button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {a.candidatos?.map((c) => (
                      <div
                        key={c.contratoId}
                        className="flex items-center justify-between gap-2 border rounded px-2 py-1"
                      >
                        <span className="text-sm">
                          {c.codigo}{' '}
                          <span className="text-xs text-[#617169]">
                            {Math.round((c.score ?? 0) * 100)}%
                          </span>
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={ocupado}
                          onClick={() =>
                            void confirmar({
                              ...a,
                              contratoId: c.contratoId,
                              contratoSugerido: c.codigo,
                            })
                          }
                        >
                          É este
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void rejeitar(a)}
                  disabled={ocupado}
                >
                  Nenhum destes
                </Button>
                {/* fecha o ternário familias / lista simples */}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* SEM SUGESTÃO */}
      {aba === 'sem' && (
        <Card>
          <CardHeader>
            <CardTitle>O sistema não conseguiu sugerir — e diz o que faltou</CardTitle>
          </CardHeader>
          <CardContent>
            {semSugestao.length === 0 ? (
              <p className="text-sm text-[#617169]">Todos os pedidos tiveram alguma sugestão.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pedido</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Por que não</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {semSugestao.map((s) => (
                    <TableRow key={s.pedidoId}>
                      <TableCell className="font-medium">{s.numeroPedido}</TableCell>
                      <TableCell className="text-sm">{s.cliente || '—'}</TableCell>
                      <TableCell className="text-xs text-[#617169] max-w-md">{s.motivo}</TableCell>
                      <TableCell>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={ocupado}
                          onClick={() =>
                            void rejeitar({ pedidoId: s.pedidoId, numeroPedido: s.numeroPedido })
                          }
                        >
                          Arquivar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* RESOLVIDOS */}
      {aba === 'resolvidos' && (
        <Card>
          <CardHeader>
            <CardTitle>Pedidos já ligados a um contrato</CardTitle>
          </CardHeader>
          <CardContent>
            {resolvidos.length === 0 ? (
              <p className="text-sm text-[#617169]">Nenhum pedido confirmado ainda.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pedido</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Contrato</TableHead>
                    <TableHead className="text-right">Volume</TableHead>
                    <TableHead>Quem</TableHead>
                    <TableHead>Quando</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resolvidos.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{r.numero}</TableCell>
                      <TableCell className="text-sm">{r.cliente || '—'}</TableCell>
                      <TableCell className="text-sm font-mono">{r.contrato}</TableCell>
                      <TableCell className="text-right text-sm">{m3(r.volume)}</TableCell>
                      <TableCell className="text-xs">{r.quem || '—'}</TableCell>
                      <TableCell className="text-xs">{dataBR(r.quando)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {erro && <p className="text-sm text-red-600">{erro}</p>}
      {rel?.erroGravacao && (
        <p className="text-xs text-amber-700">
          Aviso: a sugestão foi calculada mas não pôde ser gravada ({rel.erroGravacao}). A tela
          funciona; a próxima rodada tenta de novo.
        </p>
      )}
    </div>
  )
}

export default Faturamento
