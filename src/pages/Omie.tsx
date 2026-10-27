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
  resolverDivergencia,
  type PainelOmie,
  type Divergencia,
  type ExecucaoOmie,
} from '@/services/omie'

// F2 — Painel do conector Omie (SPEC-F2-01 v5).
// Mostra a margem por NF/contrato, a fila de divergências e a trilha de execuções.
// Regra de honestidade: despesa sem vínculo NUNCA entra na margem — aparece em
// bloco próprio, com o valor somado declarado como lacuna.

const brl = (v: number | null | undefined) =>
  v == null
    ? '—'
    : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 })

const pct = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString('pt-BR')}%`)

const dataBR = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')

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
      setExecucoes((ex as unknown as ExecucaoOmie[]).slice(0, 12))
    } catch (e) {
      setErro('Falha ao carregar: ' + (e as Error).message)
    }
  }

  useEffect(() => {
    if (logado) void carregar()
  }, [logado])

  const login = async () => {
    setErro('')
    // espaço sobrando no fim da senha é a causa nº 1 de "credencial inválida"
    // (copiar/colar do doc, teclado do celular) — o PocketBase não faz trim.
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
        setErro('Muitas tentativas seguidas. Aguarde ~30 segundos e tente de novo.')
      } else {
        setErro('Não foi possível conectar ao servidor: ' + (e as Error).message)
      }
    } finally {
      setOcupado(false)
    }
  }

  const resolver = async (d: Divergencia) => {
    const texto = (resolucao[d.id] ?? '').trim()
    if (!texto) {
      setErro('Escreva a resolução antes de confirmar (revisão humana registrada).')
      return
    }
    setOcupado(true)
    try {
      const quem = (pb.authStore.record?.name as string) || pb.authStore.record?.email || 'operador'
      await resolverDivergencia(d.id, texto, String(quem))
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">Omie</h1>
        <p className="text-sm text-[#617169] mt-1">
          Conector de leitura — margem por nota fiscal, fila de divergências e trilha de execuções
          (SPEC-F2-01 v5).
        </p>
      </div>

      {/* KPIs */}
      {painel && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Valor das NFs</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{brl(painel.totais.valor_nf)}</p>
              <p className="text-xs text-[#617169]">{painel.totais.nfs} nota(s) lida(s)</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Despesas vinculadas</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{brl(painel.totais.despesas_vinculadas)}</p>
              <p className="text-xs text-[#617169]">só vínculo por projeto ou integração</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Margem</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{brl(painel.totais.margem)}</p>
              <p className="text-xs text-[#617169]">
                {pct(painel.totais.margem_percentual)} do valor das NFs
              </p>
            </CardContent>
          </Card>
          <Card className={painel.despesasSemVinculo.length > 0 ? 'border-amber-300' : ''}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-[#617169]">Despesas sem vínculo</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{painel.despesasSemVinculo.length}</p>
              <p className="text-xs text-[#617169]">
                {brl(painel.valorSemVinculo)} fora da margem · {painel.divergenciasAbertas}{' '}
                divergência(s) aberta(s)
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Aviso de honestidade */}
      {painel && painel.valorSemVinculo > 0 && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-4 text-sm">
            <strong>{brl(painel.valorSemVinculo)}</strong> em despesas{' '}
            <strong>não entram na margem</strong> porque nenhuma tem vínculo comprovado com uma nota
            fiscal. Campo preenchido não basta: o projeto precisa apontar para uma NF que existe, e
            o código de integração precisa bater. Elas estão listadas abaixo com o motivo exato —
            somá-las por suposição seria inventar dado.
          </CardContent>
        </Card>
      )}

      {/* NFs e margem */}
      {painel && painel.nfs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Notas fiscais e margem</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>NF</TableHead>
                  <TableHead>OS</TableHead>
                  <TableHead>Contrato</TableHead>
                  <TableHead>Vínculo</TableHead>
                  <TableHead className="text-right">Valor NF</TableHead>
                  <TableHead className="text-right">Despesas</TableHead>
                  <TableHead className="text-right">Margem</TableHead>
                  <TableHead className="text-right">%</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {painel.nfs.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell className="font-mono text-xs">{n.numero_nf}</TableCell>
                    <TableCell className="text-xs">{n.numero_os || '—'}</TableCell>
                    <TableCell className="text-xs">{n.contrato_codigo || '—'}</TableCell>
                    <TableCell>
                      {n.vinculo_os === 'sem_vinculo' ? (
                        <Badge className="bg-amber-100 text-amber-800">sem vínculo</Badge>
                      ) : n.vinculo_os === 'associado' ? (
                        <Badge variant="secondary">associado</Badge>
                      ) : (
                        <Badge className="bg-green-100 text-green-800">convenção</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">{brl(n.valor_nf)}</TableCell>
                    <TableCell className="text-right">{brl(n.despesas_vinculadas)}</TableCell>
                    <TableCell className="text-right font-medium">{brl(n.margem)}</TableCell>
                    <TableCell className="text-right">{pct(n.margem_percentual)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Despesas sem vínculo */}
      {painel && painel.despesasSemVinculo.length > 0 && (
        <Card className="border-amber-300">
          <CardHeader>
            <CardTitle className="text-amber-800">Despesas sem vínculo (fora da margem)</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Título Omie</TableHead>
                  <TableHead>Valor</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead>Observação original</TableHead>
                  <TableHead>Por que está sem vínculo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {painel.despesasSemVinculo.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-mono text-xs">
                      {d.codigo_lancamento_integracao || d.codigo_lancamento_omie}
                    </TableCell>
                    <TableCell>{brl(d.valor)}</TableCell>
                    <TableCell className="text-xs">{dataBR(d.vencimento)}</TableCell>
                    <TableCell className="text-xs">{d.categoria_omie || '—'}</TableCell>
                    <TableCell
                      className="text-xs max-w-[280px] truncate"
                      title={d.observacao_original}
                    >
                      {d.observacao_original || '—'}
                    </TableCell>
                    <TableCell className="text-xs text-amber-800">
                      {/* Três motivos distintos, e a diferença importa na reunião:
                          projeto preenchido mas inválido NÃO é "texto solto" — é pior,
                          porque parece certo. Derivado do dado: projeto_omie > 0
                          significa que alguém escolheu um projeto. */}
                      {d.projeto_omie && d.projeto_omie > 0
                        ? `projeto ${d.projeto_omie} não corresponde a nenhuma NF`
                        : d.codigo_lancamento_integracao
                          ? 'código de integração não aponta para NF conhecida'
                          : 'sem projeto e sem integração — só texto na observação'}
                    </TableCell>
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
                      {d.origem === 'os_sem_contrato'
                        ? 'OS sem contrato'
                        : d.origem === 'despesa_sem_nf'
                          ? 'despesa sem NF'
                          : d.origem}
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
                <TableHead>Direção</TableHead>
                <TableHead>Resultado</TableHead>
                <TableHead className="text-right">Lidos</TableHead>
                <TableHead className="text-right">Aceitos</TableHead>
                <TableHead className="text-right">Rejeitados</TableHead>
                <TableHead>Quando</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {execucoes.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs font-mono">{e.metodo}</TableCell>
                  <TableCell className="text-xs">{e.direcao}</TableCell>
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
                  <TableCell className="text-right">{e.registros_rejeitados ?? 0}</TableCell>
                  <TableCell className="text-xs">{dataBR(e.created)}</TableCell>
                </TableRow>
              ))}
              {execucoes.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-sm text-[#617169]">
                    Nenhuma execução registrada ainda.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {painel?.ultimaExecucao && (
            <p className="text-xs text-[#617169] mt-3">
              Última execução: {painel.ultimaExecucao.metodo} ·{' '}
              {dataBR(painel.ultimaExecucao.created)}
            </p>
          )}
        </CardContent>
      </Card>

      {erro && <p className="text-sm text-red-600">{erro}</p>}
    </div>
  )
}

export default Omie
