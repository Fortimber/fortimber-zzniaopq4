import React, { useEffect, useState } from 'react'
import pb from '@/lib/pocketbase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

// F2-T21 + F2-T24 — tela Fontes (SPEC-F2-07, F2-08)
//
// O QUE ESTA TELA PROVA
//
// 1. QUAIS fontes alimentam o sistema e quais são lacuna. O cadastro vem da
//    collection `fontes`, não de lista fixa no código — assim a tela não
//    desatualiza quando uma fonte muda de situação.
//
// 2. QUE cada sincronização aconteceu. `execucoes_fonte` guarda início, fim,
//    contagem lida/aceita/rejeitada e checksum. Sem esse registro, "a carga
//    rodou" é afirmação sem prova — e é justamente a prova que o aceite pede.
//
// A DISTINÇÃO QUE A TELA FAZ E POR QUÊ
//
// Fonte "lacuna" significa que os dados dela NÃO entram nos números. Isso
// aparece na própria linha, para ninguém ler o total do painel como se fosse a
// empresa inteira quando três sistemas ainda estão de fora.

interface Fonte {
  id: string
  nome: string
  tipo: string
  situacao: string
  dono: string
  frequencia: string
  observacao: string
  ultimo_sucesso: string
  ordem: number
}

interface Execucao {
  id: string
  fonte: string
  tipo: string
  iniciado_em: string
  terminado_em: string
  resultado: string
  registros_lidos: number
  registros_aceitos: number
  registros_rejeitados: number
  checksum: string
  extraido_em: string
  erro: string
}

// F2-T43 — saúde da fonte (SPEC-F2-13).
//
// A REGRA: "atrasada" depende da FREQUÊNCIA acordada, não de um número fixo.
// A versão anterior usava 7 dias para tudo — o que é absurdo para uma fonte
// diária e generoso para uma mensal. Aqui a janela vem do campo `frequencia`:
//
//   • "diária"/"diario"    → atrasa em 2 dias
//   • "semanal"            → atrasa em 8 dias
//   • "mensal"             → atrasa em 35 dias
//   • "sob demanda"/"por carga" → não atrasa por tempo (só por falha)
//
// A distinção "nunca funcionou" × "funcionou e parou" importa: a primeira é
// configuração, a segunda é incidente.
type SaudeFonte =
  | 'ok'
  | 'atrasada'
  | 'com_falha'
  | 'nunca_sincronizou'
  | 'sem_frequencia'
  | 'lacuna'

const janelaDeAtraso = (frequencia: string): number | null => {
  const f = String(frequencia || '').toLowerCase()
  if (f.indexOf('di') === 0) return 2
  if (f.indexOf('semanal') === 0) return 8
  if (f.indexOf('mensal') === 0) return 35
  return null // sob demanda / por carga: não atrasa por tempo
}

const avaliarSaude = (
  fonte: Fonte,
  execsDaFonte: Execucao[],
): { saude: SaudeFonte; detalhe: string } => {
  if (fonte.situacao === 'lacuna') {
    return { saude: 'lacuna', detalhe: 'não integrada — não entra nos números' }
  }
  const falha = execsDaFonte.find((e) => e.resultado === 'erro')
  const ultima = execsDaFonte[0]
  if (!ultima) {
    return { saude: 'nunca_sincronizou', detalhe: 'nenhuma execução registrada' }
  }
  if (falha && ultima && falha.id === ultima.id) {
    return {
      saude: 'com_falha',
      detalhe: 'última execução falhou: ' + (ultima.erro || 'sem detalhe'),
    }
  }
  const janela = janelaDeAtraso(fonte.frequencia)
  if (janela == null) {
    return { saude: 'sem_frequencia', detalhe: 'frequência sob demanda — não atrasa por tempo' }
  }
  const quando = ultima.terminado_em || ultima.iniciado_em
  const t = Date.parse(String(quando).replace(' ', 'T'))
  if (!isFinite(t)) {
    return { saude: 'nunca_sincronizou', detalhe: 'data da última execução ilegível' }
  }
  const dias = Math.floor((Date.now() - t) / 86400000)
  if (dias > janela) {
    return { saude: 'atrasada', detalhe: `há ${dias} dias (limite ${janela})` }
  }
  return { saude: 'ok', detalhe: `há ${dias} dia(s)` }
}

const ROTULO_SAUDE: Record<SaudeFonte, { texto: string; cor: string }> = {
  ok: { texto: 'ok', cor: 'bg-green-100 text-green-800' },
  atrasada: { texto: 'atrasada', cor: 'bg-amber-100 text-amber-800' },
  com_falha: { texto: 'com falha', cor: 'bg-red-100 text-red-800' },
  nunca_sincronizou: { texto: 'nunca sincronizou', cor: 'bg-gray-200 text-gray-700' },
  sem_frequencia: { texto: 'sob demanda', cor: 'bg-blue-100 text-blue-800' },
  lacuna: { texto: 'lacuna', cor: 'bg-gray-200 text-gray-700' },
}

const ROTULO_TIPO: Record<string, string> = {
  api: 'API',
  arquivo: 'Arquivo',
  banco: 'Banco',
  manual: 'Manual',
}

const corSituacao = (s: string): string => {
  if (s === 'integrada') return 'bg-green-100 text-green-800'
  if (s === 'lacuna') return 'bg-gray-200 text-gray-700'
  if (s === 'em_avaliacao') return 'bg-amber-100 text-amber-800'
  return 'bg-gray-200 text-gray-700'
}

const corResultado = (r: string): string => {
  if (r === 'ok') return 'bg-green-100 text-green-800'
  if (r === 'erro') return 'bg-red-100 text-red-800'
  return 'bg-amber-100 text-amber-800'
}

const dataHora = (iso: string) => {
  if (!iso) return '—'
  const d = String(iso).slice(0, 10).split('-').reverse().join('/')
  const h = String(iso).slice(11, 16)
  return h ? `${d} ${h}` : d
}

export const Fontes: React.FC = () => {
  const [fontes, setFontes] = useState<Fonte[]>([])
  const [execucoes, setExecucoes] = useState<Execucao[]>([])
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let vivo = true
    const carregar = async () => {
      try {
        const [fs, ex] = await Promise.all([
          pb.collection('fontes').getFullList({ sort: 'ordem', requestKey: null }),
          pb.collection('execucoes_fonte').getFullList({
            sort: '-created',
            requestKey: null,
          }),
        ])
        if (!vivo) return
        setFontes(fs as unknown as Fonte[])
        setExecucoes((ex as unknown as Execucao[]).slice(0, 30))
      } catch (e) {
        if (!vivo) return
        setErro((e as Error).message)
      } finally {
        if (vivo) setCarregando(false)
      }
    }
    void carregar()
    return () => {
      vivo = false
    }
  }, [])

  const integradas = fontes.filter((f) => f.situacao === 'integrada')
  const lacunas = fontes.filter((f) => f.situacao === 'lacuna')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">Fontes</h1>
        <p className="text-sm text-[#617169] mt-1">
          De onde vem cada dado, o que está integrado e o que ainda é lacuna.
        </p>
      </div>

      {erro && (
        <Card className="border-red-300">
          <CardContent className="pt-4 text-sm text-red-700">
            Não foi possível carregar as fontes: {erro}
          </CardContent>
        </Card>
      )}

      {carregando && (
        <Card>
          <CardContent className="pt-4 text-sm text-[#617169]">Carregando…</CardContent>
        </Card>
      )}

      {!carregando && !erro && (
        <>
          {/* resumo: quantas integram e quantas são lacuna */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-[#617169]">Fontes integradas</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold text-green-700">{integradas.length}</p>
                <p className="text-xs text-[#617169]">alimentam os números do sistema</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-[#617169]">Lacunas declaradas</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold text-[#617169]">{lacunas.length}</p>
                <p className="text-xs text-[#617169]">não entram em nenhum indicador</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-[#617169]">Execuções registradas</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">{execucoes.length}</p>
                <p className="text-xs text-[#617169]">últimas 30 sincronizações</p>
              </CardContent>
            </Card>
          </div>

          {/* catálogo */}
          <Card>
            <CardHeader>
              <CardTitle>Catálogo de fontes</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fonte</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Situação</TableHead>
                    <TableHead>Dono</TableHead>
                    <TableHead>Frequência</TableHead>
                    <TableHead>Saúde</TableHead>
                    <TableHead>Última execução</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fontes.map((f) => {
                    const execsDaFonte = execucoes.filter((e) => String(e.fonte) === String(f.nome))
                    const { saude, detalhe } = avaliarSaude(f, execsDaFonte)
                    const rot = ROTULO_SAUDE[saude]
                    return (
                      <TableRow key={f.id} className={f.situacao === 'lacuna' ? 'bg-muted/20' : ''}>
                        <TableCell>
                          <p className="font-medium text-sm">{f.nome}</p>
                          {f.observacao && (
                            <p className="text-xs text-[#617169] mt-0.5">{f.observacao}</p>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">{ROTULO_TIPO[f.tipo] || f.tipo}</TableCell>
                        <TableCell>
                          <Badge className={corSituacao(f.situacao)}>{f.situacao}</Badge>
                        </TableCell>
                        <TableCell className="text-sm">{f.dono || '—'}</TableCell>
                        <TableCell className="text-sm">{f.frequencia || '—'}</TableCell>
                        <TableCell>
                          <Badge className={rot.cor}>{rot.texto}</Badge>
                          <p className="text-[11px] text-[#617169] mt-0.5">{detalhe}</p>
                        </TableCell>
                        <TableCell className="text-xs">
                          {execsDaFonte[0]
                            ? dataHora(execsDaFonte[0].terminado_em || execsDaFonte[0].iniciado_em)
                            : '—'}
                          {execsDaFonte[0]?.extraido_em && (
                            <span className="block text-[11px] text-[#617169]">
                              {/* F2-T44: extraído da fonte ≠ carregado no sistema.
                                  Confundir os dois esconde o dado que envelheceu na
                                  fila: extraído ontem, carregado hoje parece fresco. */}
                              extraído {dataHora(execsDaFonte[0].extraido_em)}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                  {fontes.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-sm text-[#617169]">
                        Nenhuma fonte cadastrada.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* execuções: a prova de que rodou */}
          <Card>
            <CardHeader>
              <CardTitle>Últimas sincronizações</CardTitle>
            </CardHeader>
            <CardContent>
              {execucoes.length === 0 ? (
                <p className="text-sm text-[#617169]">
                  Nenhuma execução registrada ainda. Cada coleta do Omie e cada carga CSV registra
                  aqui: início, fim, quantos registros foram lidos, aceitos e rejeitados.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fonte</TableHead>
                      <TableHead>Início</TableHead>
                      <TableHead>Fim</TableHead>
                      <TableHead className="text-right">Lidos</TableHead>
                      <TableHead className="text-right">Aceitos</TableHead>
                      <TableHead className="text-right">Rejeitados</TableHead>
                      <TableHead>Resultado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {execucoes.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell className="text-sm font-medium">{e.fonte}</TableCell>
                        <TableCell className="text-xs">{dataHora(e.iniciado_em)}</TableCell>
                        <TableCell className="text-xs">{dataHora(e.terminado_em)}</TableCell>
                        <TableCell className="text-right text-sm">
                          {e.registros_lidos ?? 0}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {e.registros_aceitos ?? 0}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {e.registros_rejeitados ?? 0}
                        </TableCell>
                        <TableCell>
                          <Badge className={corResultado(e.resultado)}>{e.resultado}</Badge>
                          {e.erro && (
                            <p className="text-xs text-red-700 mt-0.5 max-w-xs truncate">
                              {e.erro}
                            </p>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

export default Fontes
