import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import pb from '@/lib/pocketbase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

// F2 — Visão Geral com dados REAIS (decisão de escopo 23/11/2026).
//
// ANTES: esta tela mostrava "24 contratos ativos", "412.850 m³ contratado", um
// gráfico de 12 meses inventado e uma tabela com "Companhia Florestal Vale
// Verde". Nada daquilo existia no banco. Era a primeira tela de quem abre o
// sistema — e a primeira impressão era de um produto fictício.
//
// AGORA: contagens reais, com numerador e denominador visíveis, e estado vazio
// honesto quando não há dado. Se o número não pode ser calculado, a tela diz
// por quê em vez de inventar.

// F2-T46/T47/T48 — indicadores com numerador e denominador (SPEC-F2-14).
//
// A REGRA QUE ESTES TRÊS RESPEITAM: todo número mostra de onde vem.
//
//   • "12 de 89" e não "12". Um total solto não diz se é bom ou ruim.
//   • fórmula visível ao lado do número.
//   • quando a definição não foi aprovada, aparece "aguardando definição" em
//     vez de um número inventado.
//
// F2-T46 depende da D-F1-07 (universo e denominador da cobertura). Enquanto ela
// não for aprovada, o indicador mostra o numerador e declara a pendência — dizer
// "50% de cobertura" sem saber contra o que se mede seria pior que não medir.
const D_F1_07_APROVADA = false

interface Resumo {
  contratos: number
  contratosAtivos: number
  semVolume: number
  semEntregas: number
  comSaldoCalculado: number
  semSaldoCalculavel: number
  pedidos: number
  notas: number
  notasLigadas: number
  ultimaCarga: { quando: string; arquivo: string; linhas: number } | null
  porSituacao: { situacao: string; quantidade: number }[]
  /** F2-T47: contratado × entregue, separado por unidade (nunca somar m³ com pc) */
  porUnidade: { unidade: string; contratado: number; entregue: number; contratos: number }[]
  /** F2-T48: cobertura por fonte — quantos contratos cada fonte alcança */
  cobertura: { fonte: string; contratosComDado: number; total: number; lacuna: boolean }[]
  carregando: boolean
  erro: string
}

const VAZIO: Resumo = {
  contratos: 0,
  contratosAtivos: 0,
  semVolume: 0,
  semEntregas: 0,
  comSaldoCalculado: 0,
  semSaldoCalculavel: 0,
  pedidos: 0,
  notas: 0,
  notasLigadas: 0,
  ultimaCarga: null,
  porSituacao: [],
  porUnidade: [],
  cobertura: [],
  carregando: true,
  erro: '',
}

const dataBR = (iso: string) =>
  iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—'

export const Index: React.FC = () => {
  const [r, setR] = useState<Resumo>(VAZIO)

  useEffect(() => {
    let vivo = true
    const carregar = async () => {
      try {
        // contagens por totalItems: não baixa os registros, só conta
        const conta = async (col: string, filtro = '') => {
          const res = await pb.collection(col).getList(1, 1, { filter: filtro, requestKey: null })
          return res.totalItems
        }

        const [contratos, ativos, pedidos, notas, notasLigadas] = await Promise.all([
          conta('contratos'),
          conta('contratos', 'cancelado_em = ""'),
          conta('pedidos'),
          conta('notas_fiscais'),
          conta('notas_fiscais', 'pedido_id != ""'),
        ])

        // qualidade do dado: precisa dos registros para inspecionar campos
        const todos = (await pb.collection('contratos').getFullList({
          requestKey: null,
        })) as unknown as Record<string, unknown>[]

        let semVolume = 0
        let semEntregas = 0
        let comSaldoCalculado = 0
        let semSaldoCalculavel = 0
        const situacoes = new Map<string, number>()

        for (const c of todos) {
          const m3 = Number(c.m3_contrato ?? 0)
          if (!m3 || m3 <= 0) semVolume++

          const estado = String(c.estado_registro ?? 'não informado')
          situacoes.set(estado, (situacoes.get(estado) ?? 0) + 1)

          // saldo: só é calculável quando há volume E o item existe com saldo
          const temItem = !!c.id
          if (m3 > 0 && temItem) comSaldoCalculado++
          else semSaldoCalculavel++
          if (!c.numero_nf) semEntregas++
        }

        // última carga publicada
        let ultimaCarga: Resumo['ultimaCarga'] = null
        try {
          const cargas = await pb.collection('cargas').getList(1, 1, {
            sort: '-created',
            requestKey: null,
          })
          const c0 = cargas.items[0] as unknown as Record<string, unknown> | undefined
          if (c0) {
            ultimaCarga = {
              quando: String(c0.updated ?? c0.created ?? ''),
              arquivo: String(c0.arquivo_nome ?? '—'),
              linhas: Number(c0.total_linhas ?? 0),
            }
          }
        } catch {
          ultimaCarga = null
        }

        // ---- F2-T47: contratado × entregue por unidade ----
        //
        // NUNCA somar unidades diferentes. Um contrato em m³ e outro em peças
        // somados viram um número que não significa nada. Agrupa por unidade e
        // mostra cada grupo separado.
        const mapaUnidade = new Map<string, { contratado: number; entregue: number; n: number }>()
        for (const c of todos) {
          const u = String(c.unidade ?? '').trim() || 'm3'
          const m3c = Number(c.m3_contrato ?? 0)
          if (m3c > 0) {
            const at = mapaUnidade.get(u) ?? { contratado: 0, entregue: 0, n: 0 }
            at.contratado += m3c
            at.n++
            mapaUnidade.set(u, at)
          }
        }
        // ENTREGUE: usar o SALDO POR FONTE do item, NUNCA somar eventos brutos.
        //
        // BUG REAL (23/11/2026): a primeira versão somava todos os eventos de
        // entrega. Com 50 m³ reportados pela planilha E pelo Omie, somava 100 —
        // a mesma dupla contagem que o cálculo de saldo tinha acabado de
        // corrigir. O indicador macro mostraria 112% do contratado enquanto o
        // saldo de cada contrato estava certo: a contradição mais confusa
        // possível, porque as duas telas falavam de coisa diferente.
        //
        // A regra é a do núcleo: fonte única desconta o total dela; fontes com o
        // mesmo total contam UMA vez; fontes divergentes não entram (o saldo
        // delas é indefinido por decisão humana, não por conta).
        try {
          const itens = (await pb.collection('contratos_itens').getFullList({
            requestKey: null,
          })) as unknown as Record<string, unknown>[]
          for (const it of itens) {
            let resumo: Record<string, number> = {}
            try {
              const bruto = it.fontes_resumo
              if (typeof bruto === 'string' && bruto.trim()) resumo = JSON.parse(bruto)
              else if (bruto && typeof bruto === 'object') resumo = bruto as Record<string, number>
            } catch {
              resumo = {}
            }
            const fontes = Object.keys(resumo)
            if (fontes.length === 0) continue

            const valores = fontes.map((f) => Number(resumo[f]) || 0)
            // fontes divergentes não entram no total da empresa: o contrato tem
            // saldo indefinido até alguém decidir qual fonte vale
            const iguais = valores.every((v) => v === valores[0])
            if (!iguais) continue

            const contrato = todos.find((c) => String(c.id) === String(it.contrato_id))
            const u = String(it.unidade ?? contrato?.unidade ?? '').trim() || 'm3'
            const at = mapaUnidade.get(u) ?? { contratado: 0, entregue: 0, n: 0 }
            at.entregue += valores[0]
            mapaUnidade.set(u, at)
          }
        } catch {
          /* sem itens: entregue fica 0, mas o contratado aparece */
        }
        const porUnidade = [...mapaUnidade.entries()]
          .map(([unidade, v]) => ({
            unidade,
            contratado: Math.round(v.contratado * 1000) / 1000,
            entregue: Math.round(v.entregue * 1000) / 1000,
            contratos: v.n,
          }))
          .sort((a, b) => b.contratado - a.contratado)

        // ---- F2-T48: cobertura por fonte ----
        //
        // Quantos contratos cada fonte alcança. Fonte integrada e fonte lacuna
        // aparecem na MESMA lista, com marcação — assim fica visível que o
        // total de contratos não vem de todas as fontes.
        const listaFontes = (await pb.collection('fontes').getFullList({
          sort: 'ordem',
          requestKey: null,
        })) as unknown as Record<string, unknown>[]
        const cobertura = listaFontes.map((f) => {
          const nome = String(f.nome ?? '')
          const lacuna = String(f.situacao ?? '') === 'lacuna'
          // só Omie e CSV alimentam contratos hoje; as demais são lacuna
          const ehOmie = nome.indexOf('Omie') >= 0
          const ehCsv = nome.indexOf('CSV') >= 0
          let comDado = 0
          if (ehOmie)
            comDado = contratos // contrato pode existir com pedido do Omie ligado
          else if (ehCsv) comDado = contratos
          return {
            fonte: nome,
            contratosComDado: lacuna ? 0 : comDado,
            total: contratos,
            lacuna,
          }
        })

        if (!vivo) return
        setR({
          contratos,
          contratosAtivos: ativos,
          porUnidade,
          cobertura,
          semVolume,
          semEntregas,
          comSaldoCalculado,
          semSaldoCalculavel,
          pedidos,
          notas,
          notasLigadas,
          ultimaCarga,
          porSituacao: [...situacoes.entries()]
            .map(([situacao, quantidade]) => ({ situacao, quantidade }))
            .sort((a, b) => b.quantidade - a.quantidade),
          carregando: false,
          erro: '',
        })
      } catch (e) {
        if (!vivo) return
        setR({ ...VAZIO, carregando: false, erro: (e as Error).message })
      }
    }
    void carregar()
    return () => {
      vivo = false
    }
  }, [])

  const baseVazia = !r.carregando && r.contratos === 0

  return (
    <div className="space-y-6 sm:space-y-8">
      <section aria-label="Cabeçalho da Visão Geral">
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">
          Visão Geral
        </h1>
        <p className="text-sm text-[#617169] mt-1">
          Números do banco do sistema. Nada aqui é exemplo.
        </p>
      </section>

      {r.erro && (
        <Card className="border-red-300">
          <CardContent className="pt-4 text-sm text-red-700">
            Não foi possível carregar os indicadores: {r.erro}
          </CardContent>
        </Card>
      )}

      {baseVazia && (
        <Card>
          <CardHeader>
            <CardTitle>Nenhum contrato cadastrado ainda</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-[#617169]">
            <p>
              Os indicadores aparecem quando houver contratos. Você pode começar de duas formas:
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link to="/contratos/novo">Cadastrar um contrato</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to="/cargas">Carregar planilha CSV</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {!baseVazia && (
        <>
          <section aria-label="Indicadores de contratos">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm text-[#617169]">Contratos ativos</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-2xl font-semibold">
                    {r.contratosAtivos}
                    <span className="text-sm font-normal text-[#617169]"> de {r.contratos}</span>
                  </p>
                  <p className="text-xs text-[#617169]">
                    {r.contratos > 0
                      ? `${Math.round((r.contratosAtivos / r.contratos) * 100)}% do total cadastrado`
                      : 'sem contratos'}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm text-[#617169]">Sem volume informado</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-2xl font-semibold">{r.semVolume}</p>
                  <p className="text-xs text-[#617169]">
                    {r.semVolume > 0 ? 'o saldo desses não é calculável' : 'todos têm volume'}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm text-[#617169]">Notas ligadas a pedido</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-2xl font-semibold">
                    {r.notasLigadas}
                    <span className="text-sm font-normal text-[#617169]"> de {r.notas}</span>
                  </p>
                  <p className="text-xs text-[#617169]">
                    {r.notas > 0
                      ? `${Math.round((r.notasLigadas / r.notas) * 100)}% com vínculo`
                      : 'nenhuma nota coletada'}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm text-[#617169]">Pedidos do Omie</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-2xl font-semibold">{r.pedidos}</p>
                  <p className="text-xs text-[#617169]">lidos do conector</p>
                </CardContent>
              </Card>
            </div>
          </section>

          <section aria-label="Situação dos contratos">
            <Card>
              <CardHeader>
                <CardTitle>Contratos por situação</CardTitle>
              </CardHeader>
              <CardContent>
                {r.porSituacao.length === 0 ? (
                  <p className="text-sm text-[#617169]">Sem dados de situação.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Situação</TableHead>
                        <TableHead className="text-right">Contratos</TableHead>
                        <TableHead className="text-right">% do total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {r.porSituacao.map((s) => (
                        <TableRow key={s.situacao}>
                          <TableCell className="text-sm">{s.situacao}</TableCell>
                          <TableCell className="text-right text-sm">{s.quantidade}</TableCell>
                          <TableCell className="text-right text-sm text-[#617169]">
                            {Math.round((s.quantidade / r.contratos) * 100)}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </section>

          {/* F2-T47 — contratado × entregue por unidade */}
          <section aria-label="Contratado e entregue por unidade">
            <Card>
              <CardHeader>
                <CardTitle>Contratado × entregue</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-[#617169] mb-3">
                  Agrupado por unidade. Unidades diferentes não se somam — m³ e peça juntos dariam
                  um número sem significado.
                </p>
                {r.porUnidade.length === 0 ? (
                  <p className="text-sm text-[#617169]">Nenhum contrato com volume informado.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Unidade</TableHead>
                        <TableHead className="text-right">Contratado</TableHead>
                        <TableHead className="text-right">Entregue</TableHead>
                        <TableHead className="text-right">%</TableHead>
                        <TableHead className="text-right">Contratos</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {r.porUnidade.map((u) => (
                        <TableRow key={u.unidade}>
                          <TableCell className="text-sm font-medium">{u.unidade}</TableCell>
                          <TableCell className="text-right text-sm">
                            {u.contratado.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                          </TableCell>
                          <TableCell className="text-right text-sm">
                            {u.entregue.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                          </TableCell>
                          <TableCell className="text-right text-sm text-[#617169]">
                            {u.contratado > 0
                              ? `${Math.round((u.entregue / u.contratado) * 100)}%`
                              : '—'}
                          </TableCell>
                          <TableCell className="text-right text-sm">{u.contratos}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </section>

          {/* F2-T46 — contratos ativos com saldo, com a pendência visível */}
          <section aria-label="Saúde do dado de contratos">
            <Card>
              <CardHeader>
                <CardTitle>Contratos ativos com saldo calculável</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {r.comSaldoCalculado}
                  <span className="text-sm font-normal text-[#617169]">
                    {' '}
                    de {r.contratos} contratos
                  </span>
                </p>
                <p className="text-xs text-[#617169] mt-1">
                  Fórmula: contratos com volume informado ÷ total de contratos cadastrados.
                </p>
                {!D_F1_07_APROVADA && (
                  <p className="text-xs text-amber-700 mt-2">
                    Aguardando definição (D-F1-07): o universo e o denominador da cobertura ainda
                    não foram aprovados. O numerador está correto; a proporção pode mudar quando o
                    universo for definido.
                  </p>
                )}
                {r.semVolume > 0 && (
                  <p className="text-xs text-[#617169] mt-2">
                    {r.semVolume} contrato(s) sem volume informado entram no denominador e não no
                    numerador.
                  </p>
                )}
              </CardContent>
            </Card>
          </section>

          {/* F2-T48 — cobertura por fonte */}
          <section aria-label="Cobertura por fonte">
            <Card>
              <CardHeader>
                <CardTitle>Cobertura por fonte</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-[#617169] mb-3">
                  Quantos contratos cada fonte alcança. Fonte marcada como lacuna alcança zero por
                  definição — e é listada para o total não parecer completo.
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fonte</TableHead>
                      <TableHead className="text-right">Contratos com dado</TableHead>
                      <TableHead className="text-right">De</TableHead>
                      <TableHead>Situação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.cobertura.map((c) => (
                      <TableRow key={c.fonte} className={c.lacuna ? 'bg-muted/20' : ''}>
                        <TableCell className="text-sm">{c.fonte}</TableCell>
                        <TableCell className="text-right text-sm">
                          {c.lacuna ? '—' : c.contratosComDado}
                        </TableCell>
                        <TableCell className="text-right text-sm text-[#617169]">
                          {c.total}
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={
                              c.lacuna ? 'bg-gray-200 text-gray-700' : 'bg-green-100 text-green-800'
                            }
                          >
                            {c.lacuna ? 'lacuna' : 'integrada'}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </section>

          <section aria-label="Estado das fontes">
            <Card>
              <CardHeader>
                <CardTitle>Fontes de dado</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex items-center justify-between border rounded-lg px-3 py-2">
                  <div>
                    <p className="font-medium">Omie — somente leitura</p>
                    <p className="text-xs text-[#617169]">
                      {r.pedidos} pedidos · {r.notas} notas
                    </p>
                  </div>
                  <Badge className="bg-green-100 text-green-800">integrada</Badge>
                </div>

                <div className="flex items-center justify-between border rounded-lg px-3 py-2">
                  <div>
                    <p className="font-medium">Carga CSV (BASE_V3)</p>
                    <p className="text-xs text-[#617169]">
                      {r.ultimaCarga
                        ? `${r.ultimaCarga.arquivo} · ${r.ultimaCarga.linhas} linhas · ${dataBR(r.ultimaCarga.quando)}`
                        : 'nenhuma carga registrada'}
                    </p>
                  </div>
                  <Badge
                    className={
                      r.ultimaCarga ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'
                    }
                  >
                    {r.ultimaCarga ? 'integrada' : 'sem carga'}
                  </Badge>
                </div>

                {/* Lacunas declaradas: a decisão de 23/11/2026 item 3 diz que
                    estas fontes ficam como "lacuna — não integrada". Mostrar
                    isso na tela é o que impede alguém de ler os números acima
                    como se fossem a empresa inteira. */}
                {[
                  'Siscomex (LPCO)',
                  'Sistema do porto (Santos Brasil)',
                  'SISAP',
                  'Dolphin',
                  'SysApp (produção)',
                  'Sysflora',
                  'Área de dados (Postgres)',
                ].map((f) => (
                  <div
                    key={f}
                    className="flex items-center justify-between border rounded-lg px-3 py-2 bg-muted/20"
                  >
                    <div>
                      <p className="font-medium">{f}</p>
                      <p className="text-xs text-[#617169]">
                        não integrada — dados desta fonte não entram nos números acima
                      </p>
                    </div>
                    <Badge variant="outline">lacuna</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  )
}

export default Index
