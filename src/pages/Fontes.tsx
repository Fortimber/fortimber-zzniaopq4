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
                    <TableHead>Último sucesso</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fontes.map((f) => (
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
                      <TableCell className="text-sm">
                        {f.ultimo_sucesso ? dataHora(f.ultimo_sucesso) : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                  {fontes.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-sm text-[#617169]">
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
