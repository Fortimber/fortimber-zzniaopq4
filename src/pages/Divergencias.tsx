import React, { useEffect, useState } from 'react'
import pb from '@/lib/pocketbase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

// F2-T41 — fila de divergências com resolução justificada (SPEC-F2-12)
//
// A REGRA QUE A TELA MATERIALIZA: resolver exige justificativa escrita.
//
// Um botão "resolver" sem texto obrigatório produz uma fila que esvazia sem que
// nada seja explicado — e três meses depois ninguém sabe por que aquele pedido
// ficou sem contrato. A justificativa não é burocracia: é a única coisa que
// sobrevive ao tempo.
//
// Quem pode resolver: operador e admin. Leitor vê a fila e não resolve.
//
// O tipo `nota_sem_pedido` é informativo por natureza (a maioria das notas não
// tem nIdPedido na origem) e a tela diz isso, para ninguém gastar tempo
// tentando "consertar" o que não tem conserto na fonte.

interface Divergencia {
  id: string
  origem: string
  referencia: string
  descricao: string
  estado: string
  valor_envolvido: number | null
  resolucao: string
  resolvido_por: string
  resolvido_em: string
  created: string
}

const ROTULO: Record<string, { texto: string; cor: string; nota?: string }> = {
  pedido_sem_contrato: {
    texto: 'Pedido sem contrato',
    cor: 'bg-amber-100 text-amber-800',
    nota: 'Confirme o contrato na fila de faturamento ou arquive o pedido.',
  },
  contrato_ambiguo: {
    texto: 'Contrato ambíguo',
    cor: 'bg-amber-100 text-amber-800',
    nota: 'Mais de um contrato compatível: a escolha é humana.',
  },
  volume_excedido: {
    texto: 'Volume excedido',
    cor: 'bg-red-100 text-red-800',
    nota: 'As notas ligadas passam do volume contratado.',
  },
  fonte_ausente: {
    texto: 'Fonte ou dado ausente',
    cor: 'bg-gray-200 text-gray-700',
    nota: 'Contrato sem volume ou fonte sem sincronização recente.',
  },
  nota_sem_pedido: {
    texto: 'Nota sem pedido',
    cor: 'bg-blue-100 text-blue-800',
    nota: 'Informativo: a maioria não tem vínculo na origem e nunca vai ligar.',
  },
  cliente_divergente: { texto: 'Cliente divergente', cor: 'bg-amber-100 text-amber-800' },
  valor_divergente: { texto: 'Valor divergente', cor: 'bg-amber-100 text-amber-800' },
  despesa_sem_nf: { texto: 'Despesa sem NF', cor: 'bg-amber-100 text-amber-800' },
  outro: { texto: 'Outro', cor: 'bg-gray-200 text-gray-700' },
}

const dataHora = (iso: string) => {
  if (!iso) return '—'
  const d = String(iso).slice(0, 10).split('-').reverse().join('/')
  const h = String(iso).slice(11, 16)
  return h ? `${d} ${h}` : d
}

export const Divergencias: React.FC = () => {
  const [itens, setItens] = useState<Divergencia[]>([])
  const [texto, setTexto] = useState<Record<string, string>>({})
  const [filtro, setFiltro] = useState('abertas')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const eu = () => String(pb.authStore.record?.email || pb.authStore.record?.id || 'operador')
  const papel = () => String(pb.authStore.record?.role || '')
  const podeResolver = () => papel() === 'operador' || papel() === 'admin'

  const carregar = async () => {
    setErro('')
    try {
      const f =
        filtro === 'abertas'
          ? 'estado = "aberta" || estado = "em_analise"'
          : filtro === 'resolvidas'
            ? 'estado = "resolvida" || estado = "ignorada"'
            : ''
      const lista = await pb.collection('divergencias').getFullList({
        filter: f,
        sort: '-created',
        requestKey: null,
      })
      setItens(lista as unknown as Divergencia[])
    } catch (e) {
      setErro('Falha ao carregar: ' + (e as Error).message)
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtro])

  const detectar = async () => {
    setOcupado(true)
    setErro('')
    setAviso('')
    try {
      const r = await pb.send('/backend/v1/divergencias/detectar', { method: 'POST' })
      const novas = (r && r.total_novas) || 0
      setAviso(
        novas === 0
          ? 'Detecção concluída: nenhuma divergência nova (as existentes continuam abertas).'
          : `Detecção concluída: ${novas} divergência(s) nova(s).`,
      )
      await carregar()
    } catch (e) {
      setErro('Falha na detecção: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const resolver = async (d: Divergencia, ignorar = false) => {
    const justificativa = (texto[d.id] ?? '').trim()
    if (justificativa.length < 10) {
      setErro(
        'A justificativa precisa de pelo menos 10 caracteres — é ela que explica a decisão depois.',
      )
      return
    }
    setOcupado(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('divergencias').update(d.id, {
        estado: ignorar ? 'ignorada' : 'resolvida',
        resolucao: justificativa,
        resolvido_por: eu(),
        resolvido_em: new Date().toISOString().replace('T', ' '),
      })
      setTexto((t) => ({ ...t, [d.id]: '' }))
      setAviso(ignorar ? 'Divergência marcada como ignorada.' : 'Divergência resolvida.')
      await carregar()
    } catch (e) {
      setErro('Falha ao resolver: ' + (e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const abertas = itens.filter((i) => i.estado === 'aberta' || i.estado === 'em_analise').length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">
            Divergências
          </h1>
          <p className="text-sm text-[#617169] mt-1">
            O que não fecha entre as fontes. Cada linha precisa de uma decisão com justificativa.
          </p>
        </div>
        <Button onClick={() => void detectar()} disabled={ocupado}>
          {ocupado ? 'Detectando…' : 'Rodar detecção'}
        </Button>
      </div>

      {erro && (
        <Card className="border-red-300">
          <CardContent className="pt-4 text-sm text-red-700">{erro}</CardContent>
        </Card>
      )}
      {aviso && (
        <Card className="border-green-300">
          <CardContent className="pt-4 text-sm text-green-800">{aviso}</CardContent>
        </Card>
      )}

      <div className="flex gap-2">
        {[
          ['abertas', 'Abertas'],
          ['resolvidas', 'Resolvidas'],
          ['todas', 'Todas'],
        ].map(([v, rotulo]) => (
          <Button
            key={v}
            size="sm"
            variant={filtro === v ? 'default' : 'outline'}
            onClick={() => setFiltro(v)}
          >
            {rotulo}
          </Button>
        ))}
        {filtro === 'abertas' && (
          <span className="text-sm text-[#617169] self-center ml-2">{abertas} aberta(s)</span>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Fila</CardTitle>
        </CardHeader>
        <CardContent>
          {carregando ? (
            <p className="text-sm text-[#617169]">Carregando…</p>
          ) : itens.length === 0 ? (
            <p className="text-sm text-[#617169]">
              Nenhuma divergência {filtro === 'abertas' ? 'aberta' : 'neste filtro'}. Rode a
              detecção para procurar de novo.
            </p>
          ) : (
            <div className="space-y-3">
              {itens.map((d) => {
                const r = ROTULO[d.origem] || { texto: d.origem, cor: 'bg-gray-200 text-gray-700' }
                const resolvida = d.estado === 'resolvida' || d.estado === 'ignorada'
                return (
                  <div
                    key={d.id}
                    className={`border rounded-lg p-3 ${resolvida ? 'bg-muted/20' : ''}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge className={r.cor}>{r.texto}</Badge>
                          <span className="text-xs text-[#617169]">{d.referencia}</span>
                          <span className="text-xs text-[#617169]">{dataHora(d.created)}</span>
                          {resolvida && (
                            <Badge variant="outline">
                              {d.estado === 'ignorada' ? 'ignorada' : 'resolvida'}
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm mt-1.5">{d.descricao}</p>
                        {r.nota && <p className="text-xs text-[#617169] mt-1">{r.nota}</p>}
                      </div>
                      {d.valor_envolvido != null && (
                        <div className="text-right">
                          <p className="text-xs text-[#617169]">envolvido</p>
                          <p className="text-sm font-medium">
                            {Number(d.valor_envolvido).toLocaleString('pt-BR', {
                              maximumFractionDigits: 3,
                            })}
                          </p>
                        </div>
                      )}
                    </div>

                    {resolvida ? (
                      <div className="mt-2 pt-2 border-t text-xs text-[#617169]">
                        <p>
                          <strong>{d.resolvido_por || '—'}</strong> · {dataHora(d.resolvido_em)}
                        </p>
                        <p className="mt-0.5">{d.resolucao}</p>
                      </div>
                    ) : podeResolver() ? (
                      <div className="mt-2 pt-2 border-t space-y-2">
                        <Input
                          value={texto[d.id] ?? ''}
                          onChange={(e) => setTexto((t) => ({ ...t, [d.id]: e.target.value }))}
                          placeholder="Justificativa (mínimo 10 caracteres) — o que foi decidido e por quê"
                        />
                        <div className="flex gap-2">
                          <Button size="sm" disabled={ocupado} onClick={() => void resolver(d)}>
                            Resolver
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={ocupado}
                            onClick={() => void resolver(d, true)}
                          >
                            Ignorar
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 pt-2 border-t text-xs text-[#617169]">
                        Apenas operador ou administrador pode resolver.
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default Divergencias
